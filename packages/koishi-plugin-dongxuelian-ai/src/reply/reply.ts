/**
 * MODULE: 消息发送。
 * 职责: sendReply + sticker 发送 + 输出过滤（括号/敏感词）。
 * 边界: 不调 AI API，不存 conversation（saveSharedChannelTurn 等由调用方负责）。
 */
const fs = require('fs')
const path = require('path')
import { assertChatTurnActive, currentChatTurn, sendWithChatTurn, delayWithSignal } from '../lifecycle/chat-turn-budget'
import { traceEvent } from '../diagnostics/message-trace/context'
import { observeSend } from '../diagnostics/message-trace/send'
const { h } = require('koishi')
const { STICKER_DIR, THROTTLE_CONFIG_FILE } = require('../core/constants') as typeof import('../core/constants')
const { getChannelKey, getConversationKey, saveSharedChannelTurn } = require('../conversation') as typeof import('../conversation')
const { splitReplyForQQBubbles, getRandomDelayMs, sanitizeUserName } = require('../core/utils') as typeof import('../core/utils')
const { logDebug } = require('../core/logging-config') as typeof import('../core/logging-config')

const STICKER_GLOBAL_COOLDOWN_MS = 30000
const STICKER_FILE_COOLDOWN_MS = 120000
const MAX_STICKER_FILE_BYTES = 2 * 1024 * 1024
const MAX_STICKER_INDEX_FILES = 200
const MAX_STICKER_CACHE_FILES = 12
interface LoggerLike {
  info(message: string): void
  warn(message: string): void
  error(message: string): void
}

interface ReplyContext {
  logger(name: string): LoggerLike
}

interface InternalBotLike {
  sendPrivateMsg?: (userId: string, message: unknown) => Promise<SendResultLike> | SendResultLike
  sendGroupMsg?: (guildId: string, message: unknown) => Promise<SendResultLike> | SendResultLike
}

interface ReplySessionLike {
  guildId?: string
  channelId?: string
  isDirect?: boolean
  userId?: string
  username?: string
  messageId?: string
  selfId?: string
  author?: { nick?: string; name?: string; id?: string }
  bot?: { selfId?: string; internal?: InternalBotLike }
  send(message: string): Promise<SendResultLike> | SendResultLike
}

interface BasicSessionLike {
  userId?: string
  selfId?: string
  content?: string
  author?: { id?: string }
  event?: {
    user?: { id?: string }
    message?: unknown[] | { elements?: unknown[]; content?: unknown[] }
  }
  bot?: { selfId?: string }
}

interface StickerMeta {
  filePath: string
  mime: string
  size: number
}

interface StickerMapEntry {
  kw: string
  file: string
}

interface PendingSticker {
  file: string
  image: string
}

interface StickerSendResult {
  ok: boolean
  messageId?: string
}

interface SendResultLike {
  messageId?: string
  message_id?: string
  id?: string
  message_id_string?: string
  data?: { message_id?: string }
}

interface SendReplyOptions {
  traceKind?: 'reply' | 'notice' | 'command'
  noQuote?: boolean
  noReplyTo?: boolean
  forceQuote?: boolean
  quoteMessageId?: string | number
  personaName?: string
  now?: () => number
  time?: { now?: () => number }
}

interface ThrottleConfig {
  maxPerMinute?: string | number
}

interface ErrorWithMessage {
  message?: string
}

const lastStickerSentAt: Map<string, number> = new Map()
const throttleWindow: Map<string, number[]> = new Map()
let throttleWindowLastCleanup = 0
function getReplyErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String((error as ErrorWithMessage)?.message || error)
}

function asReplyBasicSession(session: ReplySessionLike): BasicSessionLike {
  return session as BasicSessionLike
}

function cleanupThrottleWindow(): void {
  const now = Date.now()
  if (now - throttleWindowLastCleanup < 60000) return
  throttleWindowLastCleanup = now
  for (const [k, entries] of throttleWindow) {
    const valid = entries.filter(e => now - e < 60000)
    if (valid.length === 0) throttleWindow.delete(k)
    else throttleWindow.set(k, valid)
  }
}
const lastStickerFileSentAt: Map<string, number> = new Map()

let throttleCfgCache: ThrottleConfig | null = null
let throttleCfgLastRead = 0

let stickerFileIndex: Map<string, StickerMeta> = new Map()
let stickerBase64Cache: Map<string, string> = new Map()

function stripInternalParenthetical(text: string = ''): string {
  return String(text || '').replace(/[（(]([^（）()]{0,80})[）)]/g, (match, inner) => {
    return /(?:内心|心理活动|小声|心想|思考|系统提示|工具|函数|人设|人格|语气|回复策略|上下文|用户(?:现在)?(?:在|是)|我(?:需要|应该|会|可以先))/.test(inner)
      ? ''
      : match
  })
}

function loadStickerCache(): void {
  try {
    stickerFileIndex = new Map()
    stickerBase64Cache = new Map()
    const files = fs.readdirSync(STICKER_DIR)
    for (const f of files.slice(0, MAX_STICKER_INDEX_FILES)) {
      const filePath = path.join(STICKER_DIR, f)
      const stat = fs.statSync(filePath)
      if (!stat.isFile() || stat.size > MAX_STICKER_FILE_BYTES) continue
      const ext = String(f.split('.').pop() || '').toLowerCase()
      const mime = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif' }[ext] || 'image/jpeg'
      stickerFileIndex.set(f, { filePath, mime, size: stat.size })
    }
  } catch { /* non-critical: sticker cache is optional */ }
}

function getStickerImage(file: string): string {
  if (!file) return ''
  if (stickerBase64Cache.has(file)) {
    const image = stickerBase64Cache.get(file) || ''
    stickerBase64Cache.delete(file)
    stickerBase64Cache.set(file, image)
    return image
  }
  const meta = stickerFileIndex.get(file)
  if (!meta) return ''
  try {
    const stat = fs.statSync(meta.filePath)
    if (!stat.isFile() || stat.size > MAX_STICKER_FILE_BYTES) return ''
    const image = `base64://${fs.readFileSync(meta.filePath).toString('base64')}`
    stickerBase64Cache.set(file, image)
    while (stickerBase64Cache.size > MAX_STICKER_CACHE_FILES) {
      const oldest = stickerBase64Cache.keys().next().value
      if (oldest !== undefined) stickerBase64Cache.delete(oldest)
    }
    return image
  } catch { /* non-critical: sticker cache file read falls back to text-only reply */
    return ''
  }
}

// 表情包映射（按关键词长度降序，最长优先）
const STICKER_MAP: StickerMapEntry[] = [
  { kw: '绷不住了', file: '憋笑.jpg' },
  { kw: '你又在狗叫什么', file: '你在狗叫什么.jpg' },
  { kw: '群友怎么这么坏', file: '群友怎么这么坏.jpg' },
  { kw: '可以先叫声爸爸', file: '可以，先叫声爸爸.jpg' },
  { kw: '不想活了', file: '不想活了.jpg' },
  { kw: '考试不及格', file: '考试不及格.jpg' },
  { kw: '假装思考', file: '假装思考.jpg' },
  { kw: '顺着网线打', file: '顺着网线打你.jpg' },
  { kw: '请你吃粑粑', file: '请你吃粑粑.jpg' },
  { kw: '多充钱少抱怨', file: '多充钱少抱怨.jpg' },
  { kw: '不准发屎', file: '不准发屎.jpg' },
  { kw: '这是大便', file: '这是大便.jpg' },
  { kw: '连续打你', file: '连续打你.jpg' },
  { kw: '欧皇真讨厌', file: '欧皇真讨厌.jpg' },
  { kw: '急哭了', file: '急哭了.jpg' },
  { kw: '厉害了', file: '厉害叉手.jpg' },
  { kw: '喜欢你', file: '喜欢你.jpg' },
  { kw: '小生气', file: '小生气.jpg' },
  { kw: '无语流汗', file: '无语流汗.jpg' },
  { kw: '无语', file: '无语.jpg' },
  { kw: '难过', file: '难过.jpg' },
  { kw: '惊讶', file: '惊讶.jpg' },
  { kw: '惊醒', file: '惊醒.jpg' },
  { kw: '偷看', file: '偷看.jpg' },
  { kw: '泪目', file: '泪目.jpg' },
  { kw: '懵逼', file: '懵逼.jpg' },
  { kw: '危险', file: '危险.jpg' },
  { kw: '红温', file: '红温.jpg' },
  { kw: '呵呵', file: '呵呵.jpg' },
  { kw: '开心', file: '开心.png' },
  { kw: '哭哭', file: '哭哭.png' },
  { kw: '寄了', file: '寄了.jpg' },
  { kw: '摸鱼', file: '摸鱼.jpg' },
  { kw: '摆烂', file: '摆烂.jpg' },
  { kw: '气炸', file: '气炸了.jpg' },
  { kw: '呆滞', file: '呆滞.jpg' },
  { kw: '群友欠揍', file: '群友欠揍.jpg' },
  { kw: '不支持', file: '不支持.jpg' },
  { kw: '搞笑了', file: '搞笑.jpg' },
  { kw: '搞笑', file: '搞笑.jpg' },
  { kw: '哈哈', file: '搞笑.jpg' },
  { kw: '乐', file: '搞笑.jpg' },
  { kw: '草', file: '搞笑.jpg' },
  { kw: '绷', file: '憋笑.jpg' },
  { kw: '打你', file: '连续打你.jpg' },
  { kw: '粑粑', file: '请你吃粑粑.jpg' },
  { kw: '粑', file: '请你吃粑粑.jpg' },
  { kw: '大便', file: '这是大便.jpg' },
  { kw: '屎', file: '不准发屎.jpg' },
  { kw: '厉害', file: '厉害叉手.jpg' },
  { kw: '生气', file: '小生气.jpg' },
  { kw: '哭', file: '哭哭.png' },
].sort((a, b) => b.kw.length - a.kw.length)

// 预编译否定语境正则（避免每次 sendReply 都 new RegExp）
const STICKER_NEG_RE_MAP = new Map(
  STICKER_MAP.map(s => [s.kw, new RegExp('不.{0,3}' + s.kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))])
)

// 直发与图片回退使用同一分段序号，保留各次协议提交的独立回执。
async function sendStickerImage(ctx: ReplyContext, session: ReplySessionLike, sticker: PendingSticker | string,
  kind: NonNullable<SendReplyOptions['traceKind']>, part: number): Promise<StickerSendResult> {
  const logger = ctx.logger('dongxuelian-ai')
  const image = typeof sticker === 'string' ? sticker : sticker?.image
  const file = typeof sticker === 'string' ? '' : sticker?.file
  if (!image) return { ok: false }

  let internalError: unknown = null
  const bot = session.bot
  const userId = session.userId
  const isDirect = !!session.isDirect

  if (bot?.internal && userId) {
    try {
      const segArr = [{ type: 'image', data: { file: image } }]
      let result = null
      // 适配器 Internal 的方法是原型方法，内部依赖 this._get；解构会丢 this，必须先 bind。
      if (isDirect) {
        const sendPrivateMsg = bot.internal.sendPrivateMsg
        if (typeof sendPrivateMsg !== 'function') throw new Error('missing sendPrivateMsg for private sticker send')
        result = await sendWithChatTurn(() => observeSend(() => sendPrivateMsg.call(bot.internal, userId, segArr), kind, part, true))
      } else {
        if (!session.guildId) throw new Error('missing guildId for group sticker send')
        const sendGroupMsg = bot.internal.sendGroupMsg
        if (typeof sendGroupMsg !== 'function') throw new Error('missing sendGroupMsg for group sticker send')
        result = await sendWithChatTurn(() => observeSend(() => sendGroupMsg.call(bot.internal, session.guildId!, segArr), kind, part, true))
      }
      const messageId = result && (result.message_id || result.messageId || result.id || result.data?.message_id)
      logger.info(`sticker sent via internal API${file ? `: ${file}` : ''}`)
      return { ok: true, messageId: messageId || '' }
    } catch (error) {
      assertChatTurnActive()
      internalError = error
      logger.warn(`sticker internal send failed${file ? ` (${file})` : ''}: ${getReplyErrorMessage(error)}`)
    }
  } else {
    logger.warn(`sticker internal API not available${file ? ` (${file})` : ''}, trying Koishi image fallback`)
  }

  try {
    const result = await sendWithChatTurn(() => observeSend(() => session.send(h.image(image)), kind, part))
    const messageId = result && (result.messageId || result.message_id || result.id)
    logger.info(`sticker sent via Koishi image fallback${file ? `: ${file}` : ''}`)
    return { ok: true, messageId: messageId || '' }
  } catch (error) {
    const internalMsg = internalError ? `; internal=${getReplyErrorMessage(internalError)}` : ''
    logger.error(`sticker fallback send failed${file ? ` (${file})` : ''}: ${getReplyErrorMessage(error)}${internalMsg}`)
    return { ok: false }
  }
}

function buildAssistantImageMessageId(session: ReplySessionLike, sticker: Partial<PendingSticker>): string {
  const source = [session.messageId || '', sticker?.file || '', Date.now(), Math.random().toString(36).slice(2, 8)].join(':')
  let hash = 0
  for (let i = 0; i < source.length; i += 1) hash = ((hash << 5) - hash + source.charCodeAt(i)) | 0
  return `assistant-image-${Date.now()}-${Math.abs(hash).toString(36)}`
}

function getAssistantSpeakerName(options: SendReplyOptions = {}): string {
  const personaName = sanitizeUserName(String(options.personaName || '')).slice(0, 40)
  return personaName || '东雪莲'
}

async function recordAssistantImageAnchor(session: ReplySessionLike, sticker: Partial<PendingSticker> = {}, sent: StickerSendResult = { ok: false }, options: SendReplyOptions = {}): Promise<void> {
  if (!sticker.file) return
  const channelKey = getChannelKey(asReplyBasicSession(session))
  if (!channelKey) return
  const messageId = String(sent.messageId || '') || buildAssistantImageMessageId(session, sticker)
  saveSharedChannelTurn(session, getAssistantSpeakerName(options), `[图片: bot发送的表情/图片 messageId:${messageId}]`, 'assistant', { messageId, personaName: options.personaName || '' })
  try {
    const { storeAssistantImageAnchor } = require('../media/image/image-store') as typeof import('../media/image/image-store')
    await storeAssistantImageAnchor(channelKey, messageId, {
      file: sticker.file,
      conversationKey: getConversationKey(asReplyBasicSession(session)),
      userId: session.selfId || session.bot?.selfId || 'bot',
      ts: Date.now(),
    })
  } catch { /* non-critical: assistant image anchor is best-effort metadata */ }
}

function resolveNow(options: SendReplyOptions): () => number {
  if (typeof options?.now === 'function') return options.now
  if (typeof options?.time?.now === 'function') return options.time.now
  return Date.now
}

// 逐段发送文本和可选表情，仅在通过预算检查并实际提交时记录发送事件。
async function sendReply(ctx: ReplyContext, session: ReplySessionLike, reply: string, isRandom: boolean = false, options: SendReplyOptions = {}): Promise<number> {
  assertChatTurnActive()
  const kind = options.traceKind || 'reply'
  const nowMs = resolveNow(options)
  // 全局发送节流：检查该频道是否超过每分钟上限
  try {
    const now = Date.now()
    if (!throttleCfgCache || now - throttleCfgLastRead > 30000) {
      try { throttleCfgCache = JSON.parse(String(fs.readFileSync(THROTTLE_CONFIG_FILE, 'utf8') || '').replace(/^\uFEFF/, '')) } catch { throttleCfgCache = null }
      throttleCfgLastRead = now
    }
    const cfg = throttleCfgCache
  const maxPerMin = parseInt(String(cfg?.maxPerMinute || ''), 10) || 0
    if (maxPerMin > 0) {
      cleanupThrottleWindow()
      const windowKey = String(session.guildId || session.channelId || 'default')
      let entries = throttleWindow.get(windowKey) || []
      entries = entries.filter(function(e) { return nowMs() - e < 60000 })
      if (entries.length >= maxPerMin) {
        traceEvent('send.throttled', { kind, reason: 'throttle' })
        ctx.logger('dongxuelian-ai').warn(`sendReply throttled: ${windowKey} (${entries.length}/${maxPerMin})`)
        return 0
      }
      entries.push(nowMs())
      throttleWindow.set(windowKey, entries)
    }
  } catch { /* non-critical: invalid throttle config should not block replies */ } // 配置文件不存在或不合法时直接放行
  // 图片文件转 base64 CQ 码（使用缓存）
  const stickerToCQ = (file: string): string => {
    return getStickerImage(file)
  }
  // 替换 AI 主动调用的 [图:xxx] 并收集图片 base64
  const pendingStickers: PendingSticker[] = []
  const addPendingSticker = (file: string): void => {
    const image = stickerToCQ(file)
    if (image && !pendingStickers.some(sticker => sticker.file === file)) {
      pendingStickers.push({ file, image })
    }
  }
  reply = String(reply || '').replace(/\[图:(.+?)\]/g, (m, name) => {
    const match = STICKER_MAP.find(s => s.kw === name)
    if (match) {
      addPendingSticker(match.file)
    }
    return ''
  }).trim()
  // 关键词自动匹配（最长优先，30% 概率，跳过否定语境）
  if (!reply.includes('[CQ:image')) {
    const autoSkip = new Set(['喜欢你'])
    const matched = STICKER_MAP.find(s =>
      !autoSkip.has(s.kw) && reply.includes(s.kw) &&
      !(STICKER_NEG_RE_MAP.get(s.kw)?.test(reply))
    )
    if (matched && Math.random() < 0.3) {
      addPendingSticker(matched.file)
    }
  }
  const parts = splitReplyForQQBubbles(reply)
  const msgId = session.messageId
  const quoteDisabled = !!(options.noQuote || options.noReplyTo)
  const forcedQuoteId = !quoteDisabled && options.forceQuote ? String(options.quoteMessageId || msgId || '') : ''
  const quotePrefix = forcedQuoteId
    ? `<quote id="${forcedQuoteId}"/>`
    : (!quoteDisabled && msgId && (!isRandom || Math.random() < 0.05) ? `<quote id="${msgId}"/>` : '')
  const userName = (session.author?.nick || session.author?.name || session.username || '').replace(/[\s\u200b-\u200f\ufeff]+/g, '').trim()
  let sentParts = 0
  for (let i = 0; i < parts.length; i++) {
    let part = parts[i].replace(/。$/, '').trim()
    if (!part) continue
    part = stripInternalParenthetical(part).trim()
    if (!part) continue
    // 引用回复时替换昵称为"你"
      // [暂禁用] 昵称替换：原意图是防止 AI 引用回复时重复昵称，
      // 但全局替换导致 AI 对用户的称呼被强制替换为"你"，效果诡异。
      // 后续优化思路：只替换引用消息中非 AI 主动提及的昵称，或不替换。
      // if (i === 0 && quotePrefix && userName && part.includes(userName)) {
      //   const esc = userName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      //   part = part
      //     .replace(new RegExp('^' + esc + '[，,、]?'), '')
      //     .replace(new RegExp('[，,]' + esc + '$'), '，你')
      //     .replace(new RegExp(esc, 'g'), '你')
      // }
    try {
      const sentResult = await sendWithChatTurn(() => observeSend(() => session.send(i === 0 ? quotePrefix + part : part), kind, sentParts + 1))
      assertChatTurnActive()
      const sentMessageId = sentResult && (sentResult.messageId || sentResult.message_id || sentResult.id)
      saveSharedChannelTurn(session, getAssistantSpeakerName(options), part, 'assistant', { messageId: sentMessageId || '', personaName: options.personaName || '' })
    } catch (sendError) {
      const enrichedError = sendError as Error & { sentParts?: number }
      enrichedError.sentParts = sentParts
      ctx.logger('dongxuelian-ai').warn(`sendReply failed: ${getReplyErrorMessage(sendError)}`)
      throw enrichedError
    }
    sentParts++
    if (i < parts.length - 1) {
      await delayWithSignal(getRandomDelayMs(), currentChatTurn()?.signal)
    }
  }
  // 发送收集到的表情包图片；fallback 只在 sticker 图片这里触发，不接管普通文本。
  const stickerChannelKey = getChannelKey(asReplyBasicSession(session))
  const stickerBatchStart = nowMs()
  const lastStickerAtBeforeBatch = lastStickerSentAt.get(stickerChannelKey) || 0
  let partNumber = sentParts
  for (const sticker of pendingStickers) {
    assertChatTurnActive()
    const now = nowMs()
    if (stickerBatchStart - lastStickerAtBeforeBatch < STICKER_GLOBAL_COOLDOWN_MS) {
      logDebug(ctx, 'reply', `sticker global cooldown ${Math.ceil((STICKER_GLOBAL_COOLDOWN_MS - (stickerBatchStart - lastStickerAtBeforeBatch)) / 1000)}s skip=${sticker.file}`)
      continue
    }

    const stickerFileKey = `${stickerChannelKey}:${sticker.file}`
    const lastFileAt = lastStickerFileSentAt.get(stickerFileKey) || 0
    if (now - lastFileAt < STICKER_FILE_COOLDOWN_MS) {
      logDebug(ctx, 'reply', `sticker file cooldown ${Math.ceil((STICKER_FILE_COOLDOWN_MS - (now - lastFileAt)) / 1000)}s skip=${sticker.file}`)
      continue
    }

    const sent = await sendStickerImage(ctx, session, sticker, kind, ++partNumber)
    if (sent && sent.ok) {
      const sentAt = nowMs()
      lastStickerSentAt.set(stickerChannelKey, sentAt)
      lastStickerFileSentAt.set(stickerFileKey, sentAt)
      await recordAssistantImageAnchor(session, sticker, sent, options)
    }
  }
  logDebug(ctx, 'reply', `sent random=${isRandom} parts=${sentParts}`)
  return sentParts
}

export = {
  loadStickerCache,
  sendReply,
}
