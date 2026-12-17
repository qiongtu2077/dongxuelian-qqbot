/**
 * MODULE: 复读检测。
 * 状态: channelRepeatState（按 channelKey 索引）。
 * 边界: 不调 AI API，不改 conversation，只存当前复读组指纹。
 */
const fs = require('fs')
const { REPEAT_ENABLED_FILE } = require('../core/constants') as typeof import('../core/constants')
const { normalizeText, getSegmentData, getSessionMessageSegments, writeJsonFileSync } = require('../core/utils') as typeof import('../core/utils')
const {
  extractAttrValue,
  extractCqAttrValue,
} = require('../message/message-segment') as typeof import('../message/message-segment')

const REPEAT_MATCH_WINDOW_MS = 120000
const MAX_REPEAT_CONFIG_BYTES = 128 * 1024
const MAX_REPEAT_STATE_SIZE = 5000
interface SegmentLike {
  type?: string
  data?: Record<string, unknown>
  attrs?: Record<string, unknown>
  attributes?: Record<string, unknown>
}

interface RepeatSession {
  isDirect?: boolean
  content?: string
  elements?: unknown[]
  event?: {
    message?: unknown[] | { elements?: unknown[]; content?: unknown[] }
  }
}

interface RepeatMfaceData {
  emoji_id: string
  emoji_package_id?: string
  key?: string
  summary?: string
}

interface RepeatMessageSegment {
  type: 'mface'
  data: RepeatMfaceData
}

interface RepeatCandidate {
  key: string
  reply: string
  kind: string
  supported: boolean
  reason?: string
  payload?: {
    type: 'mface'
    message: readonly RepeatMessageSegment[]
  }
}

interface RepeatAnalysis {
  hasFile?: boolean
  hasEmbed?: boolean
  hasMessageRecordCue?: boolean
  hasVisual?: boolean
}

interface RepeatState {
  key: string
  reply: string
  kind: string
  userId: string
  ts: number
  fired: boolean
}

const channelRepeatState: Map<string, RepeatState> = new Map()
let repeatEnabledCache: Record<string, boolean> = {}
let repeatConfigFingerprint = ''

// --- 复读开关与群状态 --- //

// 按文件指纹读取复读开关，使 Web 首次启用群的默认值无需重启即可生效。
function loadRepeatConfig(): void {
  try {
    const stat = fs.statSync(REPEAT_ENABLED_FILE)
    if (!stat.isFile() || stat.size > MAX_REPEAT_CONFIG_BYTES) throw new Error('repeat config too large')
    const fingerprint = `${stat.mtimeMs}:${stat.size}:${stat.ino}`
    if (fingerprint === repeatConfigFingerprint) return
    repeatEnabledCache = JSON.parse(fs.readFileSync(REPEAT_ENABLED_FILE, 'utf8'))
    repeatConfigFingerprint = fingerprint
  } catch { /* non-critical: missing repeat config disables repeat until configured */
    repeatEnabledCache = {}
    repeatConfigFingerprint = ''
  }
}

// 返回已经同步最新磁盘配置的复读状态。
function getRepeatEnabledCache(): Record<string, boolean> {
  loadRepeatConfig()
  return repeatEnabledCache
}

function clearRepeatState(channelKey: string): void {
  const key = String(channelKey)
  channelRepeatState.delete(key)
}

function pruneRepeatState(now: number = Date.now()): void {
  for (const [key, state] of channelRepeatState) {
    if (!state || now - (state.ts || 0) > REPEAT_MATCH_WINDOW_MS) channelRepeatState.delete(key)
  }
  if (channelRepeatState.size <= MAX_REPEAT_STATE_SIZE) return
  const ordered = Array.from(channelRepeatState.entries())
    .sort((a, b) => (a[1].ts || 0) - (b[1].ts || 0))
  const overflow = channelRepeatState.size - MAX_REPEAT_STATE_SIZE
  for (let i = 0; i < overflow; i++) channelRepeatState.delete(ordered[i][0])
}

function getRepeatStateSize(): number {
  return channelRepeatState.size
}

// 更新单群复读状态，先合并其他群已经通过 Web 保存的配置。
function setRepeatEnabled(channelKey: string, enabled: boolean): void {
  loadRepeatConfig()
  const key = String(channelKey)
  repeatEnabledCache[key] = enabled
  clearRepeatState(key)
  writeJsonFileSync(REPEAT_ENABLED_FILE, repeatEnabledCache)
}

// --- 表情消息识别 --- //

// 提取纯 QQ 表情序列，混有正文时交给文本分支处理。
function extractStructuredFaceIds(session: RepeatSession): string[] | null {
  const segments = getSessionMessageSegments(session) as SegmentLike[]
  if (!segments.length) return null

  const ids: string[] = []
  for (const segment of segments) {
    const type = String(segment?.type || '').toLowerCase()
    const data = getSegmentData(segment)

    if (type === 'text') {
      const dataRecord = data as Record<string, unknown>
      const text = dataRecord.text ?? dataRecord.content ?? ''
      if (!normalizeText(String(text))) continue
      return null
    }

    // @ 段不属于复读内容。主流程已过滤 @bot 和提及他人的消息。
    if (type === 'at') continue

    if (type === 'face') {
      const dataRecord = data as Record<string, unknown>
      const id = String(dataRecord.id ?? dataRecord.qq ?? dataRecord.face_id ?? dataRecord.faceId ?? '').trim()
      if (!/^\d+$/.test(id)) return null
      ids.push(id)
      continue
    }

    return null
  }

  return ids.length ? ids : null
}

function extractContentFaceIds(content: string = ''): string[] | null {
  const value = String(content || '')
  if (!value.trim()) return null

  const ids: string[] = []
  const tokenRe = /(\[CQ:face,[^\]]*?\bid=(\d+)[^\]]*\])|(<face\b[^>]*?\bid="(\d+)"[^>]*\/?>)/gi
  const remainder = value.replace(tokenRe, (_token, cqToken, cqId, htmlToken, htmlId) => {
    ids.push(cqId || htmlId)
    return ''
  })

  return ids.length && !remainder.trim() ? ids : null
}

function normalizeMfaceData(data: Record<string, unknown>): RepeatMfaceData | null {
  const emojiId = String(data.emoji_id ?? data.emojiId ?? data.id ?? '').trim()
  if (!/^\d+$/.test(emojiId)) return null

  const emojiPackageId = String(data.emoji_package_id ?? data.emojiPackageId ?? data.package_id ?? data.packageId ?? '').trim()
  const key = String(data.key ?? data.file ?? '').trim()
  const summary = String(data.summary ?? data.text ?? data.name ?? '').trim()

  const normalized: RepeatMfaceData = { emoji_id: emojiId }
  if (/^\d+$/.test(emojiPackageId)) normalized.emoji_package_id = emojiPackageId
  if (key) normalized.key = key
  if (summary) normalized.summary = summary
  return normalized
}

interface MfaceInspection {
  segments: RepeatMessageSegment[] | null
  invalidPure: boolean
}

function inspectStructuredMfaceSegments(session: RepeatSession): MfaceInspection {
  const segments = getSessionMessageSegments(session) as SegmentLike[]
  if (!segments.length) return { segments: null, invalidPure: false }

  const mfaces: RepeatMessageSegment[] = []
  for (const segment of segments) {
    const type = String(segment?.type || '').toLowerCase()
    const data = getSegmentData(segment) as Record<string, unknown>

    if (type === 'text') {
      const text = data.text ?? data.content ?? ''
      if (!normalizeText(String(text))) continue
      return { segments: null, invalidPure: false }
    }

    if (type === 'at') continue

    if (type === 'mface') {
      const normalized = normalizeMfaceData(data)
      if (!normalized) return { segments: null, invalidPure: true }
      mfaces.push({ type: 'mface', data: normalized })
      continue
    }

    return { segments: null, invalidPure: false }
  }

  return { segments: mfaces.length ? mfaces : null, invalidPure: false }
}

function inspectContentMfaceSegments(content: string = ''): MfaceInspection {
  const value = String(content || '')
  if (!value.trim()) return { segments: null, invalidPure: false }

  const segments: RepeatMessageSegment[] = []
  let invalidPure = false
  const tokenRe = /\[CQ:mface,([^\]]+)\]|(<mface\b[^>]*\/?>)/gi
  const remainder = value.replace(tokenRe, (_token, cqBody: string | undefined, htmlToken: string | undefined) => {
    const normalized = normalizeMfaceData({
      emoji_package_id: cqBody ? extractCqAttrValue(cqBody, 'emoji_package_id') : extractAttrValue(htmlToken, 'emoji_package_id'),
      emoji_id: cqBody ? extractCqAttrValue(cqBody, 'emoji_id') : extractAttrValue(htmlToken, 'emoji_id'),
      key: cqBody ? extractCqAttrValue(cqBody, 'key') : extractAttrValue(htmlToken, 'key'),
      summary: cqBody ? extractCqAttrValue(cqBody, 'summary') : extractAttrValue(htmlToken, 'summary'),
    })
    if (!normalized) invalidPure = true
    else segments.push({ type: 'mface', data: normalized })
    return ''
  })

  if (remainder.trim()) return { segments: null, invalidPure: false }
  if (segments.length) return invalidPure ? { segments: null, invalidPure: true } : { segments, invalidPure: false }
  return { segments: null, invalidPure, }
}

// --- 复读候选与匹配 --- //

// 拼回原始文本，保留各段自己的空白，不引入模型输入用的段间分隔符。
function getRepeatText(session: RepeatSession, plain: string): string {
  const message = getSessionMessageSegments(session)
  const segments = (message.length ? message : session.elements || []) as SegmentLike[]
  if (!segments.length) {
    // 忽略空白后正文须与解析结果一致，避免将引用、CQ 码等协议内容发回群里。
    const content = session.content ?? ''
    return normalizeText(content) === normalizeText(plain) ? content : plain
  }

  let text = ''
  for (const segment of segments) {
    if (segment?.type === 'br') {
      text += '\n'
      continue
    }
    if (segment?.type !== 'text') return plain
    const data = getSegmentData(segment) as Record<string, unknown>
    const part = data.text ?? data.content
    if (typeof part !== 'string') return plain
    text += part
  }
  return text
}

// 用表情 ID 构造复读指纹与 Koishi 表情消息。
function buildFaceRepeatCandidate(faceIds: string[]): RepeatCandidate {
  const ids = faceIds.map(id => String(id))
  return {
    key: ids.map(id => `face:${id}`).join('|'),
    reply: ids.map(id => `<face id="${id}"/>`).join(''),
    kind: 'face',
    supported: true,
  }
}

function buildMfaceRepeatCandidate(message: RepeatMessageSegment[]): RepeatCandidate {
  return {
    key: message.map(item => `mface:${item.data.emoji_id}`).join('|'),
    reply: '【QQ表情包】',
    kind: 'mface',
    supported: true,
    payload: {
      type: 'mface',
      message,
    },
  }
}

function buildUnsupportedRepeatCandidate(reason: string): RepeatCandidate {
  return {
    key: '',
    reply: '',
    kind: 'unsupported',
    supported: false,
    reason,
  }
}

// 按消息类型生成复读候选，文本只在比较指纹时压缩空白。
function buildRepeatCandidate(session: RepeatSession, plain: string, analyzed: RepeatAnalysis = {}): RepeatCandidate {
  const structuredFaceIds = extractStructuredFaceIds(session)
  if (structuredFaceIds) return buildFaceRepeatCandidate(structuredFaceIds)

  const contentFaceIds = extractContentFaceIds(session?.content || '')
  if (contentFaceIds) return buildFaceRepeatCandidate(contentFaceIds)

  const structuredMface = inspectStructuredMfaceSegments(session)
  if (structuredMface.segments) return buildMfaceRepeatCandidate(structuredMface.segments)
  if (structuredMface.invalidPure) return buildUnsupportedRepeatCandidate('mface')

  const contentMface = inspectContentMfaceSegments(session?.content || '')
  if (contentMface.segments) return buildMfaceRepeatCandidate(contentMface.segments)
  if (contentMface.invalidPure) return buildUnsupportedRepeatCandidate('mface')

  if (analyzed.hasFile) return buildUnsupportedRepeatCandidate('file')
  if (analyzed.hasEmbed || analyzed.hasMessageRecordCue) return buildUnsupportedRepeatCandidate('embed')
  if (analyzed.hasVisual) return buildUnsupportedRepeatCandidate('visual')

  const reply = getRepeatText(session, plain)
  const fingerprint = normalizeText(reply)
  if (!fingerprint) return buildUnsupportedRepeatCandidate('empty')

  return {
    key: `text:${fingerprint}`,
    reply,
    kind: 'text',
    supported: true,
  }
}

// 同一群中不同用户连续命中同一指纹时，仅跟读一次最新消息。
function checkGroupRepeat(session: RepeatSession, candidate: RepeatCandidate | null | undefined, channelKey: string, currentUserId: string, now: number = Date.now()): RepeatCandidate | null {
  if (session.isDirect) return null
  if (!getRepeatEnabledCache()[channelKey]) return null
  pruneRepeatState(now)
  if (!candidate || !candidate.supported || !candidate.key || !candidate.reply) {
    channelRepeatState.delete(channelKey)
    return null
  }

  const last = channelRepeatState.get(channelKey)
  const startsNewGroup = !last || last.key !== candidate.key || now - last.ts > REPEAT_MATCH_WINDOW_MS

  if (startsNewGroup) {
    channelRepeatState.set(channelKey, {
      key: candidate.key,
      reply: candidate.reply,
      kind: candidate.kind,
      userId: currentUserId,
      ts: now,
      fired: false,
    })
    return null
  }

  const nextState = {
    key: candidate.key,
    reply: candidate.reply,
    kind: candidate.kind,
    userId: currentUserId,
    ts: now,
    fired: !!last.fired,
  }

  if (
    !last.fired &&
    last.userId !== currentUserId &&
    now - last.ts <= REPEAT_MATCH_WINDOW_MS
  ) {
    nextState.fired = true
    channelRepeatState.set(channelKey, nextState)
    return candidate
  }

  channelRepeatState.set(channelKey, nextState)
  return null
}

export = {
  loadRepeatConfig,
  setRepeatEnabled,
  getRepeatEnabledCache,
  clearRepeatState,
  pruneRepeatState,
  getRepeatStateSize,
  buildRepeatCandidate,
  checkGroupRepeat,
}
