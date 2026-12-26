/**
 * MODULE: 能力优先级故障通知。
 * 职责: 按能力、供应商和模型冷却 30 分钟，向全部超级管理员发送脱敏故障详情。
 * 边界: 通知失败只记录脱敏警告，不影响模型回退或用户请求。
 */
const { getAdminUserIds } = require('./runtime-config') as typeof import('./runtime-config')
const { AI_CAPABILITIES, getProviderCatalogEntry } = require('./ai-capability-config') as typeof import('./ai-capability-config')
const { sanitizeDiagnosticText, formatModelHttpStatus } = require('./request-diagnostics') as typeof import('./request-diagnostics')
type AiCapability = (typeof AI_CAPABILITIES)[number]

interface NotificationBot {
  sendPrivateMessage?: (id: string, message: string) => Promise<unknown> | unknown
  internal?: { sendPrivateMsg?: (id: string, message: unknown) => Promise<unknown> | unknown }
}

interface NotificationContext {
  bots?: NotificationBot[]
  bot?: NotificationBot
}

type FailureSender = (adminId: string, message: string) => Promise<unknown>

const FAILURE_NOTIFICATION_COOLDOWN_MS = 30 * 60 * 1000
const CAPABILITY_LABELS: Record<AiCapability, string> = { text: '文字', vision: '识图', 'voice-asr': '语音识别', 'voice-tts': '语音合成' }
const failureCooldowns = new Map<string, number>()
let failureSender: FailureSender | null = null
interface FailureTransport {
  phase: 'request' | 'response_body'
  errors: Array<{ code: string; syscall?: string }>
}

interface FailureNotice {
  purpose?: string; reason?: string; status?: number; code?: string; summary?: string
  upstreamCode?: string; upstreamRequestId?: string; requestId?: string
  transport?: FailureTransport
}

const SAFE_TRANSPORT_CODE_RE = /^(?:E[A-Z0-9_]{2,47}|UND_ERR_[A-Z0-9_]{1,39}|CERT_[A-Z0-9_]{1,43}|DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_[A-Z0-9_]{2,38})$/
const SAFE_SYSCALL_RE = /^[a-z_]{1,24}$/

// 仅输出白名单连接错误码与系统调用名，过滤重复地址尝试并拒绝原始异常文本或地址进入通知。
function formatFailureTransportNotice(transport?: FailureTransport): string {
  if (!transport || !Array.isArray(transport.errors) || !transport.errors.length) return ''
  const labels: string[] = []
  for (const item of transport.errors.slice(0, 8)) {
    if (!item || typeof item.code !== 'string' || !SAFE_TRANSPORT_CODE_RE.test(item.code)) continue
    const label = typeof item.syscall === 'string' && SAFE_SYSCALL_RE.test(item.syscall) ? `${item.syscall} ${item.code}` : item.code
    if (!labels.includes(label)) labels.push(label)
  }
  if (!labels.length) return ''
  return `${transport.phase === 'response_body' ? '响应读取' : '请求连接'}（${labels.join('、')}）`
}

// --- 发送器注册 ---

// 注册可测试的私聊发送器；传 null 可在插件卸载时清理上下文引用。
function setCapabilityFailureSender(sender: FailureSender | null): void {
  failureSender = sender
}

// 从 Koishi 上下文选择可用 Bot 并注册私聊发送器。
function registerCapabilityFailureContext(ctx: NotificationContext): void {
  setCapabilityFailureSender(async (adminId, message) => {
    const bot = (Array.isArray(ctx.bots) ? ctx.bots.find(item => !!item) : null) || ctx.bot
    if (!bot) throw new Error('没有可用 Bot')
    if (typeof bot.sendPrivateMessage === 'function') return bot.sendPrivateMessage(adminId, message)
    if (bot.internal && typeof bot.internal.sendPrivateMsg === 'function') {
      return bot.internal.sendPrivateMsg(adminId, [{ type: 'text', data: { text: message } }])
    }
    throw new Error('Bot 不支持私聊发送')
  })
}

// --- 冷却与通知 ---

// 同一能力下的同一供应商和模型只在冷却期首次失败时通知，发送超时后继续备用链。
async function notifyCapabilityStepFailure(providerId: string, model: string, capability: AiCapability, details: FailureNotice = {}): Promise<boolean> {
  const sender = failureSender
  if (!sender) return false
  const now = Date.now()
  const modelName = String(model || 'unknown')
  const cooldownKey = `${capability}\u0000${providerId}\u0000${modelName}`
  if ((failureCooldowns.get(cooldownKey) ?? 0) > now) return false

  const admins = [...getAdminUserIds(true)]
  if (!admins.length) return false
  const provider = getProviderCatalogEntry(providerId)
  const providerName = provider?.name || String(providerId || 'unknown')
  const purposes: Record<string, string> = { chat: '聊天', vision: '识图', topic_switch: '话题判断', identity_judge: '身份判断', retaliation_score: '敌意评分', 'voice-asr': '语音识别', 'voice-tts': '语音合成' }
  const transportNotice = formatFailureTransportNotice(details.transport)
  const message = [
    details.purpose === 'retaliation_score' ? '敌意评分节点调用失败' : `${CAPABILITY_LABELS[capability]}模型调用失败`,
    `用途：${purposes[details.purpose || ''] || details.purpose || CAPABILITY_LABELS[capability]}`,
    `供应商：${sanitizeDiagnosticText(providerName)}`, `模型：${sanitizeDiagnosticText(modelName)}`,
    `时间：${new Date(now).toISOString()}`, `原因：${sanitizeDiagnosticText(details.reason || '原因未明')}`,
    `状态：${formatModelHttpStatus(details.status || 0)}${details.code ? `｜${details.code}` : ''}`,
    ...(transportNotice ? [`传输诊断：${transportNotice}`] : []),
    ...(details.upstreamCode ? [`上游错误码：${sanitizeDiagnosticText(details.upstreamCode)}`] : []),
    `上游说明：${sanitizeDiagnosticText(details.summary || '未提供')}`,
    `请求编号：${details.requestId || '未提供'}`, `上游请求编号：${sanitizeDiagnosticText(details.upstreamRequestId || '未提供')}`,
  ].join('\n')
  // 只在新一轮通知时清理过期记录，并在异步发送前登记，避免并发失败重复私聊。
  for (const [key, expiresAt] of failureCooldowns) {
    if (expiresAt <= now) failureCooldowns.delete(key)
  }
  failureCooldowns.set(cooldownKey, now + FAILURE_NOTIFICATION_COOLDOWN_MS)
  await Promise.all(admins.map(async adminId => {
    let timer: NodeJS.Timeout | undefined
    try {
      await Promise.race([sender(adminId, message), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('通知发送超时')), 1500) })])
    } catch {
      console.warn(`[ai-capability] failure_notification_failed capability=${capability}`)
    } finally { if (timer) clearTimeout(timer) }
  }))
  return true
}

// 测试结束或插件卸载时清空冷却记录并释放发送器。
function resetCapabilityFailureNotifier(): void {
  failureCooldowns.clear()
  failureSender = null
}

export = {
  FAILURE_NOTIFICATION_COOLDOWN_MS,
  setCapabilityFailureSender,
  registerCapabilityFailureContext,
  notifyCapabilityStepFailure,
  resetCapabilityFailureNotifier,
}
