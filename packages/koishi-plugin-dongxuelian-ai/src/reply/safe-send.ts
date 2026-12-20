/**
 * MODULE: 发送安全层。
 * 职责: 统一安全发送、发送失败限流/禁言处理、复读发送、罕见固定语音发送。
 * 边界: 不决定随机触发，不写 conversation，由调用方负责随机/历史上下文。
 * 状态: sendFailState 为进程内风控状态，重启后重建。
 */
const { h } = require('koishi') as typeof import('koishi')
const { sendReply } = require('./reply') as typeof import('./reply')
import { assertChatTurnActive, sendWithChatTurn } from '../lifecycle/chat-turn-budget'
import { traceEvent } from '../diagnostics/message-trace/context'
import { observeSend } from '../diagnostics/message-trace/send'
const { readRareVoiceAudioBuffer } = require('../behavior/rare-voice') as typeof import('../behavior/rare-voice')
const { logRareVoiceEvent } = require('../diagnostics/rare-voice-diagnostics') as typeof import('../diagnostics/rare-voice-diagnostics')
const {
  classifySendError,
  sanitizeForRateLimit,
  sleepForRateLimitRetry,
  getCachedPlatformMuteStatus,
  markPlatformMute,
  clearPlatformMute,
  checkPlatformMuteStatus,
} = require('./send-guard') as typeof import('./send-guard')
const { getAdminUserIds } = require('../core/runtime-config') as typeof import('../core/runtime-config')
const { createBotResolver } = require('../lifecycle/bot-resolver') as typeof import('../lifecycle/bot-resolver')
const { hasAdminPermission, isDirectAtBot } = require('../core/utils') as typeof import('../core/utils')

interface LoggerLike {
  info(message: string): void
  warn(message: string): void
  error(message: string): void
}

interface SafeSendContext {
  logger(name: string): LoggerLike
  bots?: BotLike[]
  bot?: BotLike
  setTimeout?: typeof setTimeout
}

interface BotLike {
  selfId?: string
  sendPrivateMessage?: (id: string, message: string) => Promise<unknown> | unknown
  internal?: {
    sendPrivateMsg?: (id: string, message: unknown) => Promise<unknown> | unknown
  }
}

interface SafeSendSessionLike {
  guildId?: string
  channelId?: string
  isDirect?: boolean
  userId?: string
  username?: string
  messageId?: string
  content?: string
  selfId?: string
  author?: { id?: string; nick?: string; name?: string }
  event?: { user?: { id?: string }; selfId?: string }
  bot?: BotLike
  send(message: unknown): Promise<unknown> | unknown
}

interface SendOptions {
  traceKind?: 'reply' | 'notice' | 'command'
  noQuote?: boolean
  noReplyTo?: boolean
  forceQuote?: boolean
  quoteMessageId?: string | number
  personaName?: string
  allowRestrictedFallback?: boolean
  randomFreshness?: {
    channelKey: string
    triggerMessageVersion: number
    explicitVersion: number
    triggerAt: number
  }
  now?: () => number
  time?: { now?: () => number }
  [key: string]: unknown
}

interface SafeSendRareVoiceOptions {
  traceKind?: 'reply' | 'notice'
  allowRestrictedFallback?: boolean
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

interface ReplySessionLike extends SafeSendSessionLike {
  bot?: BotLike & { internal?: { sendGroupMsg?: (guildId: string, message: unknown) => Promise<unknown> | unknown } }
}

interface RepeatMfaceMessageSegment {
  type: 'mface'
  data: {
    emoji_id: string
    emoji_package_id?: string
    key?: string
    summary?: string
  }
}

interface RepeatPayload {
  type?: string
  message?: readonly RepeatMfaceMessageSegment[]
}

interface RepeatCandidateLike {
  reply?: string
  kind?: string
  payload?: RepeatPayload
}

type ResolveBot = (() => BotLike | null | undefined) | null
type FreshnessChecker = ((isRandom: boolean, sendOptions: SendOptions) => boolean) | null

interface SendFailState {
  streak: number
  lastFailAt: number
  lastNotifyAt: number
  restrictedUntil: number
  maxStreak: number
  cooldownMs: number
  restrictDurationMs: number
  notifyIntervalMs: number
  notifyScheduled: boolean
}

interface ErrorWithSentParts extends Error {
  sentParts?: number
}

const sendFailState: SendFailState = {
  streak: 0,
  lastFailAt: 0,
  lastNotifyAt: 0,
  restrictedUntil: 0,
  maxStreak: 2,
  cooldownMs: 5 * 60 * 1000,
  restrictDurationMs: 60 * 60 * 1000,
  notifyIntervalMs: 30 * 1000,
  notifyScheduled: false,
}

function getSafeSendErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function asSafeSendBasicSession(session: SafeSendSessionLike): BasicSessionLike {
  return session as BasicSessionLike
}

function asReplySession(session: SafeSendSessionLike): ReplySessionLike {
  return session as ReplySessionLike
}

// 过期随机回复未提交，单独记录跳过原因。
function logStaleRandomSkip(ctx: SafeSendContext, stage: string, options: SendOptions = {}): void {
  traceEvent('send.blocked', { kind: options.traceKind || 'reply', reason: 'stale_random' })
  try {
    ctx.logger('dongxuelian-ai').info(`random reply stale skipped at ${stage}: channel=${options.randomFreshness?.channelKey || ''}`)
  } catch { /* non-critical: diagnostic logging only */ }
}

async function notifyAdminsSendFailure(ctx: SafeSendContext, bot: BotLike | null | undefined): Promise<void> {
  const admins = getAdminUserIds(true)
  const msg = '⚠️ 连续发送失败，已进入消息受限状态'
  await Promise.allSettled(
    [...admins].map(async (id) => {
      try {
        if (typeof bot?.sendPrivateMessage === 'function') {
          await bot.sendPrivateMessage(id, msg)
        } else if (bot?.internal?.sendPrivateMsg) {
          await bot.internal.sendPrivateMsg(id, msg)
        }
      } catch (error) {
        ctx.logger('dongxuelian-ai').warn('notify admin send failure: ' + getSafeSendErrorMessage(error))
      }
    })
  )
}

function resetSendFailState(): void {
  sendFailState.streak = 0
  sendFailState.lastFailAt = 0
  sendFailState.lastNotifyAt = 0
  sendFailState.restrictedUntil = 0
  sendFailState.notifyScheduled = false
}

function logPlatformMute(ctx: SafeSendContext, status: { until?: number; reason?: string }, prefix: string = 'safeSendReply'): void {
  const until = status?.until ? new Date(status.until).toISOString() : 'unknown'
  ctx.logger('dongxuelian-ai').warn(`${prefix}: platform muted, skipping reply (${status?.reason || '平台禁言'}, until=${until})`)
}

/** 更新发送失败窗口，并在冻结未结束时阻止非管理员群聊发送。 */
function refreshSafeSendRestrictionWindow(now: number = Date.now()): void {
  if (now >= sendFailState.restrictedUntil && sendFailState.notifyScheduled) {
    sendFailState.notifyScheduled = false
  }
  if (sendFailState.streak > 0 && now - sendFailState.lastFailAt > sendFailState.cooldownMs) {
    sendFailState.streak = 0
  }
}

/** 更新发送失败窗口，并在冻结未结束时阻止非管理员普通群聊回复。 */
function isSafeSendRestricted(ctx: SafeSendContext, session: SafeSendSessionLike, prefix: string = 'safeSendReply', now: number = Date.now(), allowRestrictedFallback: boolean = false): boolean {
  refreshSafeSendRestrictionWindow(now)
  if (now < sendFailState.restrictedUntil && !hasAdminPermission(asSafeSendBasicSession(session)) && !isDirectAtBot(asSafeSendBasicSession(session)) && !allowRestrictedFallback) {
    ctx.logger('dongxuelian-ai').warn(`${prefix}: restricted, skipping reply`)
    return true
  }
  return false
}

/** 发送语音等非文本内容前复用同一套冻结保护。 */
function canSendDuringSafeSendWindow(ctx: SafeSendContext, session: SafeSendSessionLike, prefix: string): boolean {
  const now = Date.now()
  refreshSafeSendRestrictionWindow(now)
  if (now < sendFailState.restrictedUntil && !hasAdminPermission(asSafeSendBasicSession(session))) {
    ctx.logger('dongxuelian-ai').warn(`${prefix}: restricted, skipping non-text send`)
    return false
  }
  return true
}

async function handleRateLimitedSendFailure(ctx: SafeSendContext, session: SafeSendSessionLike, error: unknown, now: number, resolveBot: ResolveBot = null): Promise<void> {
  const getBot = typeof resolveBot === 'function' ? resolveBot : createBotResolver(ctx, session)
  sendFailState.streak++
  sendFailState.lastFailAt = now
  ctx.logger('dongxuelian-ai').error(`safeSendReply: rate limited (streak=${sendFailState.streak}): ${getSafeSendErrorMessage(error)}`)
  if (sendFailState.streak <= 2) {
    sendFailState.lastNotifyAt = now
    notifyAdminsSendFailure(ctx, getBot()).catch((notifyError) => {
      ctx.logger('dongxuelian-ai').warn(`notify admin send failure task failed: ${getSafeSendErrorMessage(notifyError)}`)
    })
  } else if (now - sendFailState.lastNotifyAt > sendFailState.notifyIntervalMs) {
    sendFailState.lastNotifyAt = now
    notifyAdminsSendFailure(ctx, getBot()).catch((notifyError) => {
      ctx.logger('dongxuelian-ai').warn(`notify admin send failure task failed: ${getSafeSendErrorMessage(notifyError)}`)
    })
  }
  if (sendFailState.streak >= sendFailState.maxStreak) {
    if (now >= sendFailState.restrictedUntil) {
      sendFailState.restrictedUntil = now + sendFailState.restrictDurationMs
      ctx.logger('dongxuelian-ai').warn(`safeSendReply: restricted for 1 hour due to ${sendFailState.streak} consecutive rate-limit failures`)
    }
    if (!sendFailState.notifyScheduled) {
      sendFailState.notifyScheduled = true
      setTimeout(function() {
        const bot = getBot()
        const admins = getAdminUserIds(true)
        const unlockMsg = '🔓 30 分钟已过，风控可能已解除。BOT 冻结期还剩约 30 分钟，届时自动恢复。急需使用可重启 BOT。'
        Promise.allSettled([...admins].map(function(id) {
          try {
            if (typeof bot?.sendPrivateMessage === 'function') {
              return bot.sendPrivateMessage(id, unlockMsg)
            }
          } catch (error) {
            ctx.logger('dongxuelian-ai').warn(`notify admin unlock failed: ${getSafeSendErrorMessage(error)}`)
          }
        }))
      }, 30 * 60 * 1000)
    }
  }
}

// --- 群复读发送 --- //

// 通过 OneBot 原生消息段复读 QQ 表情包。
async function sendRepeatMface(ctx: SafeSendContext, session: SafeSendSessionLike, payload: RepeatPayload): Promise<boolean> {
  const message = Array.isArray(payload?.message) ? payload.message : []
  if (!message.length) return false
  const replySession = asReplySession(session)
  try {
    // 适配器 Internal 的方法是原型方法，内部依赖 this._get；解构会丢 this，必须先 bind。
    if (replySession.isDirect) {
      const internal = replySession.bot?.internal
      const sendPrivateMsg = internal?.sendPrivateMsg
      if (typeof sendPrivateMsg !== 'function' || !replySession.userId) throw new Error('missing private onebot internal send for mface repeat')
      await observeSend(() => sendPrivateMsg.call(internal, replySession.userId!, message), 'reply', 1, true)
    } else {
      const internal = replySession.bot?.internal
      const sendGroupMsg = internal?.sendGroupMsg
      const targetGroupId = replySession.guildId || replySession.channelId
      if (typeof sendGroupMsg !== 'function' || !targetGroupId) throw new Error('missing group onebot internal send for mface repeat')
      await observeSend(() => sendGroupMsg.call(internal, targetGroupId, message), 'reply', 1, true)
    }
    return true
  } catch (error) {
    const classified = classifySendError(error)
    if (classified.type === 'muted') {
      markPlatformMute(session, { reason: classified.reason })
      ctx.logger('dongxuelian-ai').warn(`repeat mface send muted: ${classified.message.slice(0, 120)}`)
      return false
    }
    if (classified.type === 'rate-limit') {
      ctx.logger('dongxuelian-ai').warn(`repeat mface send rate-limited: ${classified.message.slice(0, 120)}`)
      return false
    }
    ctx.logger('dongxuelian-ai').warn(`repeat mface send failed: ${classified.message.slice(0, 120)}`)
    return false
  }
}

// 按原消息类型发送复读内容，保留文本排版并统一处理发送失败。
async function safeSendRepeat(ctx: SafeSendContext, session: SafeSendSessionLike, candidate: RepeatCandidateLike | string): Promise<boolean> {
  const repeatCandidate = typeof candidate === 'string' ? { reply: candidate, kind: 'text' } : (candidate || {})
  if (repeatCandidate.kind === 'mface') {
    return sendRepeatMface(ctx, session, repeatCandidate.payload || {})
  }
  const reply = String(repeatCandidate.reply || '')
  try {
    const internal = asReplySession(session).bot?.internal
    const sendGroupMsg = internal?.sendGroupMsg
    const groupId = session.guildId || session.channelId
    // OneBot 编码器会裁剪首尾空白，仅在需要保留它们时直接发送文本段。
    if (repeatCandidate.kind === 'text' && reply !== reply.trim() && !session.isDirect && groupId && sendGroupMsg) {
      const message = [{ type: 'text', data: { text: reply } }]
      await observeSend(() => sendGroupMsg.call(internal, groupId, message), 'reply', 1, true)
    } else {
      // 原文可能包含尖括号，显式文本段可避免 Koishi 将它解析为标签。
      const message = repeatCandidate.kind === 'text' ? h.text(reply) : reply
      await observeSend(() => session.send(message), 'reply')
    }
    return true
  } catch (error) {
    const classified = classifySendError(error)
    if (classified.type === 'muted') {
      markPlatformMute(session, { reason: classified.reason })
      ctx.logger('dongxuelian-ai').warn(`repeat send muted: ${classified.message.slice(0, 120)}`)
      return false
    }
    if (classified.type === 'rate-limit') {
      ctx.logger('dongxuelian-ai').warn(`repeat send rate-limited: ${classified.message.slice(0, 120)}`)
      return false
    }
    ctx.logger('dongxuelian-ai').warn(`repeat send failed: ${classified.message.slice(0, 120)}`)
    return false
  }
}

// --- 常规回复与语音发送 --- //

// 校验回复时效和发送限制后执行常规回复。
async function safeSendReply(ctx: SafeSendContext, session: SafeSendSessionLike, reply: string, isRandom: boolean = false, resolveBot: ResolveBot = null, sendOptions: SendOptions = {}, freshnessChecker: FreshnessChecker = null): Promise<void> {
  assertChatTurnActive()
  if (typeof freshnessChecker === 'function' && !freshnessChecker(isRandom, sendOptions)) {
    logStaleRandomSkip(ctx, isRandom ? 'text' : 'stale-text', sendOptions)
    return
  }
  const now = Date.now()
  const allowRestrictedFallback = sendOptions.allowRestrictedFallback === true
  const kind = sendOptions.traceKind || 'reply'
  if (isSafeSendRestricted(ctx, session, 'safeSendReply', now, allowRestrictedFallback)) {
    traceEvent('send.blocked', { kind, reason: 'restricted' })
    return
  }
  if (now < sendFailState.restrictedUntil && (allowRestrictedFallback || isDirectAtBot(asSafeSendBasicSession(session))) && !hasAdminPermission(asSafeSendBasicSession(session))) {
    try {
      traceEvent('send.blocked', { kind, reason: 'restricted' })
      await sendWithChatTurn(() => observeSend(() => session.send('我被盯上了，有内鬼终止交易'), 'notice'))
      return
    } catch (error) {
      ctx.logger('dongxuelian-ai').error(`safeSendReply: restricted notice failed: ${getSafeSendErrorMessage(error)}`)
      return
    }
  }
  const cachedMute = getCachedPlatformMuteStatus(session, now)
  if (cachedMute.muted) {
    traceEvent('send.blocked', { kind, reason: 'muted' })
    logPlatformMute(ctx, cachedMute)
    return
  }
  const activeMute = await checkPlatformMuteStatus(session)
  if (activeMute.muted) {
    traceEvent('send.blocked', { kind, reason: 'muted' })
    const marked = markPlatformMute(session, activeMute)
    logPlatformMute(ctx, marked)
    return
  }

  let currentReply = reply
  for (let attempt = 0; attempt < 2; attempt += 1) {
    assertChatTurnActive()
    try {
      const sentCount = await sendReply(ctx, asReplySession(session) as Parameters<typeof sendReply>[1], currentReply, isRandom, sendOptions)
      if (sentCount > 0) {
        resetSendFailState()
        clearPlatformMute(session)
      }
      return
    } catch (error) {
      const classified = classifySendError(error)
      if (classified.type === 'muted') {
        const marked = markPlatformMute(session, { reason: classified.reason })
        logPlatformMute(ctx, marked, 'safeSendReply: send error')
        return
      }
      if (classified.type !== 'rate-limit') {
        ctx.logger('dongxuelian-ai').warn(`safeSendReply: non-rate-limit error skipped: ${classified.message.slice(0, 120)}`)
        throw error
      }
      if (attempt === 0 && Number((error as ErrorWithSentParts)?.sentParts || 0) === 0) {
        const cleaned = sanitizeForRateLimit(currentReply)
        currentReply = cleaned || currentReply
        ctx.logger('dongxuelian-ai').warn('safeSendReply: rate limited, retrying once with sanitized content')
        await sleepForRateLimitRetry(ctx, attempt)
        continue
      }
      await handleRateLimitedSendFailure(ctx, session, error, Date.now(), resolveBot)
      throw error
    }
  }
}

/** 生成资源门控使用的频道 key，保持和聊天入口的粒度一致。 */
function getSafeSendChannelKey(session: SafeSendSessionLike): string {
  if (session.guildId || session.channelId) return String(session.guildId || session.channelId || '')
  if (session.isDirect || session.userId) return `private:${session.userId || ''}`
  return ''
}

/** 尝试发送罕见固定语音；失败时返回 false 交给文字回复回退。 */
async function safeSendRareVoice(ctx: SafeSendContext, session: SafeSendSessionLike, options: SafeSendRareVoiceOptions = {}): Promise<boolean> {
  assertChatTurnActive()
  const startedAt = Date.now()
  logRareVoiceEvent(ctx, session, { stage: 'send_start', reason: 'selected' })
  try {
    if (!canSendDuringSafeSendWindow(ctx, session, 'safeSendRareVoice')) {
      const allowRestrictedFallback = options.allowRestrictedFallback ?? isDirectAtBot(asSafeSendBasicSession(session))
      if (!allowRestrictedFallback) traceEvent('send.blocked', { kind: options.traceKind || 'reply', reason: 'restricted' })
      logRareVoiceEvent(ctx, session, { stage: 'send_result', reason: 'send_restricted', sent: false,
        handled: !allowRestrictedFallback, elapsedMs: Date.now() - startedAt })
      return !allowRestrictedFallback
    }
    const { sendVoiceMessage } = require('../media/voice/tts') as typeof import('../media/voice/tts')
    const { runVoiceTtsWithResourceGate } = require('../media/voice/tts-resource') as typeof import('../media/voice/tts-resource')
    const gated = await runVoiceTtsWithResourceGate({
      source: 'koishi-rare-voice',
      owner: 'koishi-rare-voice',
      channelKey: getSafeSendChannelKey(session),
      userId: String(session.userId || session.author?.id || session.event?.user?.id || ''),
      context: 'rare-voice',
      logger: ctx.logger('dongxuelian-ai'),
      run: () => readRareVoiceAudioBuffer(),
    })
    if (!gated.ok) {
      logRareVoiceEvent(ctx, session, { stage: 'send_result', reason: 'resource_gate_rejected', sent: false,
        gateDecision: gated.decision, gateReason: gated.reason, elapsedMs: Date.now() - startedAt })
      try { ctx.logger('dongxuelian-ai').warn(`safeSendRareVoice skipped by resource gate: ${gated.reason}`) } catch { /* non-critical: logging only */ }
      return false
    }
    const audioBuf = gated.value
    assertChatTurnActive()
    if (!audioBuf) {
      logRareVoiceEvent(ctx, session, { stage: 'send_result', reason: 'audio_unavailable', sent: false, elapsedMs: Date.now() - startedAt })
      try { ctx.logger('dongxuelian-ai').warn('safeSendRareVoice skipped: rare voice audio unavailable') } catch { /* non-critical: logging only */ }
      return false
    }
    const diagnostics: NonNullable<Parameters<typeof sendVoiceMessage>[2]>['diagnostics'] = {}
    const sent = await sendVoiceMessage(session, audioBuf, { diagnostics, traceKind: options.traceKind || 'reply' })
    logRareVoiceEvent(ctx, session, { stage: 'send_result', reason: sent ? 'send_resolved' : 'send_failed', sent,
      bytes: audioBuf.length, elapsedMs: Date.now() - startedAt,
      messageIds: Array.isArray(diagnostics.lastSend?.messageIds) ? diagnostics.lastSend.messageIds : [],
      errorCode: diagnostics.lastError?.code, error: diagnostics.lastError?.message })
    if (!sent) {
      try { ctx.logger('dongxuelian-ai').warn('safeSendRareVoice skipped: sendVoiceMessage returned false') } catch { /* non-critical: logging only */ }
    } else {
      try { ctx.logger('dongxuelian-ai').info(`safeSendRareVoice sent: bytes=${audioBuf.length}`) } catch { /* non-critical: logging only */ }
    }
    return sent
  } catch (error) {
    logRareVoiceEvent(ctx, session, { stage: 'send_result', reason: 'exception', sent: false,
      error: getSafeSendErrorMessage(error), elapsedMs: Date.now() - startedAt })
    try {
      ctx.logger('dongxuelian-ai').warn(`safeSendRareVoice failed: ${getSafeSendErrorMessage(error)}`)
    } catch { /* non-critical: logging only */ }
    return false
  }
}

export = {
  logStaleRandomSkip,
  safeSendRepeat,
  safeSendReply,
  safeSendRareVoice,
  canSendDuringSafeSendWindow,
  resetSendFailState,
}
