/**
 * MODULE: 语音合成命令。
 * 边界: 只处理命令匹配、文本长度校验和语音发送调用；不写对话历史，不改 conversation，不调聊天模型。
 * 状态: 无自有 Map/Cache；TTS 冷却和临时文件状态由 tts.js 自己管理。
 */

const { resolvePersona } = require('../persona/persona') as typeof import('../persona/persona')
const { sanitizeUserInput } = require('../core/utils') as typeof import('../core/utils')
const { handled, notHandled } = require('./command-result') as typeof import('./command-result')

interface VoiceLogger {
  warn: (message: string) => void
}

interface VoiceRuntime {
  ctx?: {
    logger?: (name: string) => VoiceLogger
  }
}

interface VoiceSessionLike {
  send: (content: unknown) => unknown | Promise<unknown>
  quote?: {
    content?: unknown
  }
}

interface VoiceCommandState {
  plain: string
  channelKey: string
  currentUserId: string
}

function getVoiceLogger(runtime: VoiceRuntime = {}): VoiceLogger | null {
  try {
    return runtime.ctx?.logger ? runtime.ctx.logger('dongxuelian-ai') : null
  } catch {
    /* non-critical: logger lookup failure only disables TTS diagnostics */
    return null
  }
}

// 将语音命令与正常聊天的发送统计分开。
function buildTtsDiagnostics(runtime: VoiceRuntime, context: string) {
  return {
    traceKind: 'command' as const,
    diagnostics: {},
    logger: getVoiceLogger(runtime) || undefined,
    context,
  }
}

// 生成 TTS 被资源门控拦截时的低成本提示。
function buildVoiceTtsBusyReply(): string {
  return '当前资源正忙，语音合成稍后再试。'
}

// 在 S1/S0 保护下执行命令 TTS，避免日报或 Agent 运行期间抢资源。
async function synthesizeCommandSpeech(text: string, options: Record<string, unknown>, state: VoiceCommandState, runtime: VoiceRuntime, context: string) {
  const { synthesizeSpeech } = require('../media/voice/tts') as typeof import('../media/voice/tts')
  const { runVoiceTtsWithResourceGate } = require('../media/voice/tts-resource') as typeof import('../media/voice/tts-resource')
  return runVoiceTtsWithResourceGate({
    source: 'koishi-voice-command',
    owner: 'koishi-voice-command',
    channelKey: state.channelKey,
    userId: state.currentUserId,
    context,
    logger: getVoiceLogger(runtime),
    run: () => synthesizeSpeech(text, options),
  })
}

// 处理语音命令，将完整多行朗读正文交给语音合成。
async function handleVoiceCommand(session: VoiceSessionLike, state: VoiceCommandState, runtime: VoiceRuntime = {}) {
  const { plain, channelKey, currentUserId } = state

  if (plain === '东雪莲说句话') {
    const { sendVoiceMessage, resolvePersonaVoice } = require('../media/voice/tts') as typeof import('../media/voice/tts')
    const resolved = resolvePersona(channelKey, currentUserId)
    const voiceOpts = resolvePersonaVoice(resolved.name)
    const phrases = ['我在，先说重点吧。', '嗯，我听着。', '有什么事，慢慢说。', '今天也还算安静。', '别急，我会听完。']
    const text = phrases[Math.floor(Math.random() * phrases.length)]
    const ttsDiagnostics = buildTtsDiagnostics(runtime, 'command:东雪莲说句话')
    const ttsResult = await synthesizeCommandSpeech(text, { ...voiceOpts, ...ttsDiagnostics }, state, runtime, 'command-say')
    if (!ttsResult.ok) return handled(buildVoiceTtsBusyReply())
    const buf = ttsResult.value
    if (buf) {
      const sent = await sendVoiceMessage(session, buf, ttsDiagnostics)
      if (sent) return handled()
    }
    return handled('语音合成失败了，可能是服务暂时不可用。')
  }

  const readAloudMatch = plain.match(/^东雪莲朗读\s*(.+)/s)
  if (readAloudMatch) {
    const text = readAloudMatch[1].trim()
    if (!text) return handled('请告诉我要朗读什么内容。')
    const { sendVoiceMessage, resolvePersonaVoice, MAX_TTS_TEXT_LENGTH } = require('../media/voice/tts') as typeof import('../media/voice/tts')
    if (text.length > MAX_TTS_TEXT_LENGTH) return handled(`文本太长了，最多支持 ${MAX_TTS_TEXT_LENGTH} 字。`)
    const resolved = resolvePersona(channelKey, currentUserId)
    const voiceOpts = resolvePersonaVoice(resolved.name)
    const ttsDiagnostics = buildTtsDiagnostics(runtime, 'command:东雪莲朗读')
    const ttsResult = await synthesizeCommandSpeech(text, { ...voiceOpts, ...ttsDiagnostics }, state, runtime, 'command-read-aloud')
    if (!ttsResult.ok) return handled(buildVoiceTtsBusyReply())
    const buf = ttsResult.value
    if (buf) {
      const sent = await sendVoiceMessage(session, buf, ttsDiagnostics)
      if (sent) return handled()
    }
    return handled('语音合成失败了，可能是服务暂时不可用。')
  }

  if (/^朗读$/.test(plain) && session.quote?.content) {
    const rawQuote = String(session.quote.content || '')
      .replace(/\[CQ:[^\]]+\]/gi, '')
      .replace(/<[^>]+\/?>/gi, '')
      .replace(/\s+/g, ' ')
      .trim()
    const quoteText = sanitizeUserInput(rawQuote).slice(0, 300)
    if (!quoteText) return handled('引用的消息没有可朗读的文本。')
    const { sendVoiceMessage, resolvePersonaVoice } = require('../media/voice/tts') as typeof import('../media/voice/tts')
    const resolved = resolvePersona(channelKey, currentUserId)
    const voiceOpts = resolvePersonaVoice(resolved.name)
    const ttsDiagnostics = buildTtsDiagnostics(runtime, 'command:朗读引用')
    const ttsResult = await synthesizeCommandSpeech(quoteText, { ...voiceOpts, ...ttsDiagnostics }, state, runtime, 'command-read-quote')
    if (!ttsResult.ok) return handled(buildVoiceTtsBusyReply())
    const buf = ttsResult.value
    if (buf) {
      const sent = await sendVoiceMessage(session, buf, ttsDiagnostics)
      if (sent) return handled()
    }
    return handled('语音合成失败了，可能是服务暂时不可用。')
  }

  if (plain === '东雪莲语音列表') {
    const { getBuiltinVoices } = require('../media/voice/tts') as typeof import('../media/voice/tts')
    return handled(`可用语音：${getBuiltinVoices().join('、')}\n人格 SKILL 文件可通过 voice_id 字段指定默认语音。`)
  }

  return notHandled()
}

export = {
  handleVoiceCommand,
}
