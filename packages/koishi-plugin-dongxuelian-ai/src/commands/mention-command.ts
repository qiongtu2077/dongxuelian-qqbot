/**
 * MODULE: 谁艾特我。
 * 职责：按群和用户筛选近五天的提及，补全原消息并生成与定位编号一致的合并转发。
 * 边界：只读群缓存，不调用模型。编号由 locate-snapshot 管理，无本地状态。
 */
import type { OneBot } from 'koishi-plugin-adapter-onebot'
import { h } from 'koishi'
import { observeSend } from '../diagnostics/message-trace/send'
import { captureMentionContent, mentionPlainText, MentionContent, MentionSegment } from '../message/mention-content'
const { sendForwardMsg } = require('../core/api') as typeof import('../core/api')
const { extractAtIds, formatShanghaiTime24h, todayCst, withTimeout } = require('../core/utils') as typeof import('../core/utils')
const { saveLocateSnapshot } = require('../lifecycle/locate-snapshot') as typeof import('../lifecycle/locate-snapshot')
const { handled } = require('./command-result') as typeof import('./command-result')

const MENTION_LIMIT = 30
const READ_CONCURRENCY = 5
const READ_TIMEOUT_MS = 3000

type CachedMessage = NonNullable<ReturnType<typeof import('../conversation').loadTodayCacheFromDisk>>['messages'][number]

interface MentionInternal {
  getMsg?: (messageId: string | number) => unknown
  sendGroupForwardMsg?: (groupId: string | number, messages: unknown) => unknown
}

interface MentionSession {
  selfId?: string
  bot?: { selfId?: string; internal?: MentionInternal }
}

// --- 原消息回读 --- //

// 旧记录只有摘要，图片链接也可能过期。只回读这两类记录，并共用一次查询的等待时限。
async function resolveMentionBodies(rows: CachedMessage[], groupId: string, userId: string, internal?: MentionInternal): Promise<Array<MentionContent | undefined>> {
  const bodies = rows.map(row => row.mention)
  const getMsg = internal?.getMsg?.bind(internal)
  if (!getMsg) return bodies
  const deadline = Date.now() + READ_TIMEOUT_MS
  let next = 0

  // 按原索引回填，避免回包先后改变编号。短 ID 失效或映射到别的消息时保留本群缓存。
  const readNext = async (): Promise<void> => {
    while (next < rows.length && Date.now() < deadline) {
      const index = next++
      const row = rows[index]
      if (!row.messageId || (row.mention && !row.mention.segments.some(segment => segment.type === 'image'))) continue
      try {
        const raw = await withTimeout(() => getMsg(row.messageId), deadline - Date.now()) as OneBot.Message
        if (String(raw?.group_id) !== groupId || String(raw.message_id) !== row.messageId) continue
        if (row.userId && raw.sender?.user_id != null && String(raw.sender.user_id) !== row.userId) continue
        const body = captureMentionContent(raw, '', raw.sender?.card || raw.sender?.nickname)
        if (!body?.segments.some(segment => segment.type === 'at' && segment.data.qq === userId)) continue
        if (!row.mention) {
          bodies[index] = body
          continue
        }
        // 新记录保留收录时的完整正文，只用位置相同的有效图片更新可能过期的链接。
        const segments = row.mention.segments.map((original, position) => {
          const fresh = body.segments[position]
          return original.type === 'image' && fresh?.type === 'image' && fresh.data.file ? fresh : original
        })
        bodies[index] = { ...row.mention, segments }
      } catch { /* 单条原消息不可读时仍展示其缓存内容。 */ }
    }
  }
  await Promise.all(Array.from({ length: Math.min(READ_CONCURRENCY, rows.length) }, readNext))
  return bodies
}

// --- 列表与定位 --- //

// 同一份有序消息段同时用于合并转发和纯文本降级，避免两条路径的编号或内容不一致。
export async function handleMentionCommand(session: MentionSession, groupId: string, userId: string, messages: CachedMessage[]): Promise<ReturnType<typeof handled>> {
  if (!userId) return handled('无法获取用户信息。')
  const cutoff = Date.now() - 5 * 24 * 60 * 60 * 1000
  const matches = messages.filter(row => (row.mention?.sentAt ?? row.ts) >= cutoff
    && (row.mentionUserIds?.includes(userId) || extractAtIds(row.content).includes(userId)))
  if (!matches.length) return handled('近5天没有人 @你。')
  // QQ 的发送时间只精确到秒，同秒按缓存中后到的排在前面。
  const rows = matches.reverse().sort((a, b) => (b.mention?.sentAt ?? b.ts) - (a.mention?.sentAt ?? a.ts)).slice(0, MENTION_LIMIT)
  const internal = session.bot?.internal
  const bodies = await resolveMentionBodies(rows, groupId, userId, internal)
  const entries = rows.map((row, index) => {
    const body = bodies[index]
    const ts = body?.sentAt ?? row.ts
    const name = body?.nickname || row.user || '群友'
    // OneBot 的节点时间用 Unix 秒。只将展示时间取整到分钟，排序和定位继续用原始时间戳。
    const time = Math.floor(ts / 60000) * 60
    // QQ 可能用真实昵称覆盖节点名称。编号独占气泡首行，原消息各段从下一行开始。
    const content: MentionSegment[] = [{ type: 'text', data: { text: `${index + 1}.\n` } }]
    if (body) {
      for (const segment of body.segments) {
        content.push(segment.type === 'image' && !segment.data.file ? { type: 'text', data: { text: '[图片]' } } : segment)
      }
    } else {
      content.push({ type: 'text', data: { text: row.content || '@' + userId } })
    }
    return { type: 'node', data: { name, uin: String(row.userId || '10000'), time, content } }
  })
  const bot = { name: '东雪莲pro', uin: String(session.selfId || session.bot?.selfId || '10000') }
  const summary = `近5天有 ${matches.length} 条消息 @了你，显示最近 ${rows.length} 条，1 为最新。`
  const footer = '发送「定位消息 1」可跳转到第 1 条，其他消息请替换编号。'
  // 首尾提示沿用相邻消息的时间，避免在历史记录中插入本次查询时间。
  const nodes = [
    { type: 'node', data: { ...bot, time: entries[0].data.time, content: summary } },
    ...entries,
    { type: 'node', data: { ...bot, time: entries[entries.length - 1].data.time, content: footer } },
  ]
  saveLocateSnapshot(groupId, userId, rows)

  // 优先复用适配器连接，独立转发通道也失败时返回安全的纯文本。
  if (internal?.sendGroupForwardMsg) {
    try {
      if (await observeSend(() => internal.sendGroupForwardMsg!(groupId, nodes), 'command', 1, true)) return handled()
    } catch { /* 继续尝试独立通道。 */ }
  }
  try {
    if (await observeSend(() => sendForwardMsg(groupId, nodes), 'command', 1, true)) return handled()
  } catch { /* 两个转发通道均不可用。 */ }
  // 纯文本没有原生时间栏，按北京时间补上日期和时分。
  const lines = entries.map(({ data }) => {
    const ts = data.time * 1000
    return `${data.name} ${todayCst(new Date(ts))} ${formatShanghaiTime24h(ts).slice(0, 5)}\n${mentionPlainText(data.content)}`
  })
  return handled(h.text([summary, ...lines, footer].join('\n\n')))
}
