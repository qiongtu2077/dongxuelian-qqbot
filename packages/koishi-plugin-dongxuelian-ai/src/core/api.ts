/**
 * MODULE: AI API 调用。
 * 职责: requestChatCompletions + fallback 链 + 图片/转发拉取。
 * 边界: 不存 conversation，不做业务判断。结果返回给调用方（chat.js）处理。
 */
import type { ModelTraceFields } from './model-request-context'
const { REQUEST_TIMEOUT, DATA_DIR, MAX_IMAGE_BYTES } = require('./constants') as typeof import('./constants')
const { validateImageContent } = require('./image-content') as typeof import('./image-content')
const { isDashScopeConfig, todayCst, validatePublicHttpUrl, resolveAndValidateHostname, errorMessage } = require('./utils') as typeof import('./utils')
const {
  AI_CAPABILITIES,
  isAiCapability,
  getProviderCatalogEntry,
  getVerifiedModelCapabilities,
  loadCapabilityConfigSync,
  resolveCapabilityRuntimeSteps,
} = require('./ai-capability-config') as typeof import('./ai-capability-config')
const { notifyCapabilityStepFailure } = require('./capability-failure-notifier') as typeof import('./capability-failure-notifier')
const { ModelRequestError: CapabilityUpstreamError, readModelTransportFailure, resolveModelQueueFailure, assertModelResponseOk, getModelFailureReason, createDiagnosticRequestId, recordModelDiagnostic, readImageRequestDiagnostic } = require('./request-diagnostics') as typeof import('./request-diagnostics')
const { resolveOneBotWsUrl } = require('./onebot-endpoint') as typeof import('./onebot-endpoint')
const { resolveModelThinkingFields, supportsModelReasoningEffort } = require('./model-thinking') as typeof import('./model-thinking')
// 公开纯参数构造器的稳定结构类型，避免导出内部模块的私有声明。
const buildModelThinkingArgs: (config: { model?: string; chatProtocol?: string }, enabled?: boolean) => {
  enable_thinking?: boolean; thinking?: { type: 'enabled' | 'disabled' }; reasoning_effort?: 'low' | 'high' | 'max'
} = require('./model-thinking').buildModelThinkingArgs
const WebSocket = require('ws') as typeof import('ws')
const path = require('path')
const fs = require('fs')
const http = require('http') as typeof import('http')
const https = require('https') as typeof import('https')
const net = require('net') as typeof import('net')

// 主进程与资源 worker 不加载 model-discovery；统一为每个候选 IP 留出两秒建连时间，避免默认 250ms 提前掐断双栈跨境连接。
net.setDefaultAutoSelectFamilyAttemptTimeout(2000)
const { createHash } = require('crypto') as typeof import('crypto')

const MAX_REMOTE_IMAGE_BYTES = MAX_IMAGE_BYTES
const REQUEST_TIMEOUT_CAP = parseApiPositiveInt(process.env.AI_REQUEST_TIMEOUT_CAP_MS, 300000, 5000, 600000)

// 辅助判断按节点预留输出额度；恢复与首轮共用本节点期限。
const JUDGMENT_BUDGET = { initial: 256, recovery: 512, total: 1024, timeoutMs: 8000 } as const
const RETALIATION_BUDGET = { initial: 1024, recovery: 2048, total: 3072, timeoutMs: 8000 } as const

interface ChatMessage {
  role?: string
  content?: unknown
  tool_call_id?: string
  tool_calls?: unknown[]
}

interface ApiConfig {
  apiKey: string
  model: string
  baseURL: string
  provider?: string
  capability?: string
  chatProtocol?: string
  priorityIndex?: number
  searchEnabled?: boolean
}

interface RequestExtraBody {
  _timeBudget?: import('./model-request-context').ModelTimeBudget
  _extendTextFallback?: boolean
  _isProtocolOnlyReply?: (text: string, finishReason?: string) => boolean
  _purpose?: 'chat' | 'topic_switch' | 'identity_judge' | 'retaliation_score'
  _imageRequest?: { source: 'explicit-image' | 'random-image' | 'history-tool'; target: string; demandId: string }
  reasoning_effort?: 'low' | 'high' | 'max'
  _timeoutMs?: number | string
  _thinkingEnabled?: boolean
  _thinkingManaged?: boolean
  _explicitThinkingKeys?: string[]
  signal?: AbortSignal
  _frozenRoute?: FrozenChatRoute
  _frozenRouteStartStepIndex?: number
  _onRequestAttempt?: (step: ChatExecutionStep) => void
  _onRequestExecution?: (execution: ChatExecutionMetadata) => void
  _onRequestUsage?: (usage: { readable: boolean; promptTokens: number; completionTokens: number; totalTokens: number }) => void
  _structuredOutput?: StructuredOutputOptions
  [key: string]: unknown
}

type StructuredOutputOptions = { version: 1 } & (
  { format: 'schema'; schema: Record<string, unknown>; thinkingBudget: 0 | 1024 }
  | { format: 'object'; schema?: never; thinkingBudget?: 0 | 1024 }
)

interface FrozenChatRoute {
  version: 1
  capability: string
  identity: string
  routeRevision: string
  steps: ReadonlyArray<Readonly<ApiConfig>>
}

interface ChatExecutionStep {
  routeIdentity: string | null
  routeRevision: string | null
  stepIndex: number
  priorityIndex: number
  provider: string
  model: string
  protocol: string
  configurationIdentity: string
}

interface ChatExecutionMetadata extends ChatExecutionStep {
  modelVersion: null
  modelVersionReadable: false
  finishReason: string | null
  finishReasonReadable: boolean
  usage: { readable: boolean; promptTokens: number; completionTokens: number; totalTokens: number }
}

interface ToolDefinition {
  [key: string]: unknown
}

type ChatCompletionResult =
  | { type: 'tool_calls'; tool_calls: unknown[]; message: Record<string, unknown>; reasoning: string }
  | { type: 'text'; content: string; reasoning: string }

interface UsageDetails {
  [key: string]: unknown
  total_tokens?: number
  totalTokens?: number
  prompt_tokens?: number
  input_tokens?: number
  inputTokens?: number
  completion_tokens?: number
  output_tokens?: number
  completionTokens?: number
  outputTokens?: number
  cache_read_tokens?: number
  cache_read_input_tokens?: number
  cached_tokens?: number
  cache_creation_tokens?: number
  cache_creation_input_tokens?: number
  prompt_tokens_details?: { cached_tokens?: number; cache_creation_tokens?: number }
  input_tokens_details?: { cached_tokens?: number; cache_creation_tokens?: number }
}

interface TokenUsageDay {
  purposes: Record<string, TokenUsageStat>
  providers: Record<string, TokenUsageStat>
  models: Record<string, TokenUsageStat & { provider?: string }>
  total: number
  requests: number
  input: number
  output: number
  cacheCreation: number
  cacheRead: number
  readableRequests: number
  unreadableRequests: number
}

interface TokenUsageStat {
  total: number
  requests: number
  input: number
  output: number
  cacheCreation: number
  cacheRead: number
  readableRequests: number
  unreadableRequests: number
}

interface FallbackStep {
  model: string
  provider: string
  capability?: string
  chatProtocol?: string
  priorityIndex?: number
}

interface OneBotMessage {
  echo?: string
  status?: string
  retcode?: number
  data?: Record<string, unknown> | unknown[] | null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

interface SessionLike {
  content?: string
  event?: {
    message?: Array<{ type?: string; data?: { file?: string } }>
  }
}

function parseApiPositiveInt(value: string | number | undefined, fallback: number, min: number, max: number): number {
  const parsed = parseInt(String(value), 10)
  if (!Number.isFinite(parsed)) return fallback
  return Math.max(min, Math.min(max, parsed))
}

const TOKEN_USAGE_FILE = path.join(DATA_DIR, 'token-usage.json')
const TOKEN_USAGE_EXIT_HOOK = Symbol.for('dongxuelian.ai.tokenUsageExitHook')
const TOKEN_USAGE_EXIT_FLUSH = Symbol.for('dongxuelian.ai.tokenUsageExitFlush')
const TOKEN_USAGE_STATE_REGISTRY = Symbol.for('dongxuelian.ai.tokenUsageStateRegistry')
interface TokenUsageState {
  cache: Record<string, Record<string, unknown>> | null
  flushTimer: ReturnType<typeof setTimeout> | null
}
type TokenUsageGlobal = typeof globalThis & {
  [TOKEN_USAGE_EXIT_HOOK]?: boolean
  [TOKEN_USAGE_EXIT_FLUSH]?: () => void
  [TOKEN_USAGE_STATE_REGISTRY]?: Map<string, TokenUsageState>
}
const tokenUsageGlobal = globalThis as TokenUsageGlobal
const tokenUsageStates = tokenUsageGlobal[TOKEN_USAGE_STATE_REGISTRY]
  || (tokenUsageGlobal[TOKEN_USAGE_STATE_REGISTRY] = new Map<string, TokenUsageState>())

// 记录不会阻断请求、但会导致 token 用量磁盘状态滞后的写入失败。
function warnTokenUsagePersistence(stage: string, error: unknown): void {
  console.warn(`[ai-api] token_usage_persistence_failed stage=${stage} detail=${errorMessage(error)}`)
}

// 获取当前数据目录的共享写缓冲，保证模块热重载后仍由同一次 dispose 统一冲盘。
function getTokenUsageState(): TokenUsageState {
  let state = tokenUsageStates.get(TOKEN_USAGE_FILE)
  if (!state) {
    state = { cache: null, flushTimer: null }
    tokenUsageStates.set(TOKEN_USAGE_FILE, state)
  }
  return state
}

function usageNumber(value: unknown): number {
  const n = Number(value || 0)
  return Number.isFinite(n) && n > 0 ? n : 0
}

// 把一个能力在一天内的持久化统计规范为可安全累计的结构。
function normalizeTokenUsageDay(day: unknown): TokenUsageDay {
  if (!day || typeof day !== 'object' || Array.isArray(day)) return { providers: {}, models: {}, purposes: {}, total: 0, requests: 0, input: 0, output: 0, cacheCreation: 0, cacheRead: 0, readableRequests: 0, unreadableRequests: 0 }
  const source = day as Record<string, unknown>
  return {
    providers: isRecord(source.providers) ? source.providers as Record<string, TokenUsageStat> : {},
    models: isRecord(source.models) ? source.models as Record<string, TokenUsageStat & { provider?: string }> : {},
    purposes: isRecord(source.purposes) ? source.purposes as Record<string, TokenUsageStat> : {},
    total: usageNumber(source.total),
    requests: usageNumber(source.requests),
    input: usageNumber(source.input),
    output: usageNumber(source.output),
    cacheCreation: usageNumber(source.cacheCreation),
    cacheRead: usageNumber(source.cacheRead),
    readableRequests: usageNumber(source.readableRequests),
    unreadableRequests: usageNumber(source.unreadableRequests),
  }
}

function readUsageDetails(usage: UsageDetails = {}): Pick<TokenUsageStat, 'input' | 'output' | 'cacheCreation' | 'cacheRead'> {
  const input = usageNumber(usage.prompt_tokens || usage.input_tokens || usage.inputTokens)
  const output = usageNumber(usage.completion_tokens || usage.output_tokens || usage.completionTokens || usage.outputTokens)
  const cacheRead = usageNumber(
    usage.cache_read_tokens
    || usage.cache_read_input_tokens
    || usage.cached_tokens
    || usage.prompt_tokens_details?.cached_tokens
    || usage.input_tokens_details?.cached_tokens
  )
  const cacheCreation = usageNumber(
    usage.cache_creation_tokens
    || usage.cache_creation_input_tokens
    || usage.prompt_tokens_details?.cache_creation_tokens
    || usage.input_tokens_details?.cache_creation_tokens
  )
  return { input, output, cacheCreation, cacheRead }
}

// 判断上游是否真实返回过 Token 字段；字段值为零也属于“可读取”。
function hasReadableTokenUsage(usage: unknown): boolean {
  if (!isRecord(usage)) return false
  return [
    'total_tokens', 'totalTokens', 'prompt_tokens', 'input_tokens', 'inputTokens',
    'completion_tokens', 'output_tokens', 'completionTokens', 'outputTokens',
  ].some(key => typeof usage[key] === 'number' && Number.isFinite(usage[key]))
}

// 累计一次成功调用，并同时记录上游 Token 字段是否可读。
function bumpUsageStat(target: TokenUsageStat, delta: Omit<TokenUsageStat, 'requests' | 'readableRequests' | 'unreadableRequests'>, readable: boolean): void {
  target.total = usageNumber(target.total) + usageNumber(delta.total)
  target.requests = usageNumber(target.requests) + 1
  target.input = usageNumber(target.input) + usageNumber(delta.input)
  target.output = usageNumber(target.output) + usageNumber(delta.output)
  target.cacheCreation = usageNumber(target.cacheCreation) + usageNumber(delta.cacheCreation)
  target.cacheRead = usageNumber(target.cacheRead) + usageNumber(delta.cacheRead)
  target.readableRequests = usageNumber(target.readableRequests) + (readable ? 1 : 0)
  target.unreadableRequests = usageNumber(target.unreadableRequests) + (readable ? 0 : 1)
}

// 只把带统一能力标识的新调用写入 capabilities 节点；旧记录保持原样且不会被推断迁移。
function recordTokenUsage(provider: string, tokens: number, details: { capability?: unknown; model?: string; purpose?: string; usage?: UsageDetails; readable?: boolean } = {}): void {
  if (!provider || !isAiCapability(details.capability)) return
  const date = todayCst()
  const state = getTokenUsageState()
  if (!state.cache) {
    try {
      const raw = fs.readFileSync(TOKEN_USAGE_FILE, 'utf8')
      const parsed = JSON.parse(raw) as unknown
      state.cache = isRecord(parsed) ? parsed as Record<string, Record<string, unknown>> : {}
    } catch { state.cache = {} }
  }
  const usageCache = state.cache
  const dateEntry = isRecord(usageCache[date]) ? usageCache[date] : {}
  usageCache[date] = dateEntry
  const capabilities = isRecord(dateEntry.capabilities) ? dateEntry.capabilities : {}
  dateEntry.capabilities = capabilities
  const day = normalizeTokenUsageDay(capabilities[details.capability])
  capabilities[details.capability] = day
  const usage = readUsageDetails(details.usage || {})
  const readable = details.readable !== undefined ? !!details.readable : hasReadableTokenUsage(details.usage)
  const delta = {
    total: usageNumber(tokens),
    input: usage.input,
    output: usage.output,
    cacheCreation: usage.cacheCreation,
    cacheRead: usage.cacheRead,
  }
  const providerKey = String(provider || 'unknown')
  if (!day.providers[providerKey] || typeof day.providers[providerKey] !== 'object') {
    day.providers[providerKey] = { total: usageNumber(day.providers[providerKey]), requests: 0, input: 0, output: 0, cacheCreation: 0, cacheRead: 0, readableRequests: 0, unreadableRequests: 0 }
  }
  bumpUsageStat(day.providers[providerKey], delta, readable)
  const modelKey = String(details.model || '').trim()
  if (modelKey) {
    if (!day.models[modelKey] || typeof day.models[modelKey] !== 'object') day.models[modelKey] = { provider: providerKey, total: 0, requests: 0, input: 0, output: 0, cacheCreation: 0, cacheRead: 0, readableRequests: 0, unreadableRequests: 0 }
    day.models[modelKey].provider = providerKey
    bumpUsageStat(day.models[modelKey], delta, readable)
  }
  // 仅按调用方明确提供的用途归档，不通过模型名反推历史业务。
  if (details.purpose && ['chat','vision','topic_switch','identity_judge','retaliation_score'].includes(details.purpose)) {
    if (!day.purposes[details.purpose]) day.purposes[details.purpose] = { total: 0, requests: 0, input: 0, output: 0, cacheCreation: 0, cacheRead: 0, readableRequests: 0, unreadableRequests: 0 }
    bumpUsageStat(day.purposes[details.purpose], delta, readable)
  }
  bumpUsageStat(day, delta, readable)
  if (!state.flushTimer) {
    state.flushTimer = setTimeout(() => {
      state.flushTimer = null
      try { fs.writeFileSync(TOKEN_USAGE_FILE, JSON.stringify(state.cache, null, 2)) } catch (error) { warnTokenUsagePersistence('delayed_flush', error) }
      if (tokenUsageStates.get(TOKEN_USAGE_FILE) === state) tokenUsageStates.delete(TOKEN_USAGE_FILE)
    }, 5000)
  }
}

// 冲盘所有模块实例和数据目录的待写统计，避免热重载闭包遗留延迟定时器。
function flushTokenUsage(): void {
  for (const [usageFile, state] of [...tokenUsageStates]) {
    if (state.cache && state.flushTimer) {
      clearTimeout(state.flushTimer)
      state.flushTimer = null
      try { fs.writeFileSync(usageFile, JSON.stringify(state.cache, null, 2)) } catch (error) { warnTokenUsagePersistence('exit_flush', error) }
    }
    if (tokenUsageStates.get(usageFile) === state) tokenUsageStates.delete(usageFile)
  }
}

tokenUsageGlobal[TOKEN_USAGE_EXIT_FLUSH] = flushTokenUsage
if (!tokenUsageGlobal[TOKEN_USAGE_EXIT_HOOK]) {
  tokenUsageGlobal[TOKEN_USAGE_EXIT_HOOK] = true
  process.on('exit', () => {
    const handler = tokenUsageGlobal[TOKEN_USAGE_EXIT_FLUSH]
    if (typeof handler === 'function') handler()
  })
}

function mimeFromImagePath(filePath: string = ''): string {
  const ext = String(filePath || '').split('.').pop() || ''
  return { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp' }[ext] || 'image/jpeg'
}

function buildResponsesInput(messages: ChatMessage[] = []): Array<{ role: string; content: Array<{ type: string; text: string }> }> {
  return messages.filter(item => item && item.content).map(item => ({
    role: item.role === 'assistant' ? 'assistant' : item.role === 'system' ? 'system' : 'user',
    content: [{ type: 'input_text', text: String(item.content) }],
  }))
}

function extractResponsesText(data: { output_text?: string; output?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }> } = {}): string {
  if (typeof data.output_text === 'string' && data.output_text.trim()) return data.output_text.trim()
  const parts: string[] = []
  for (const item of Array.isArray(data.output) ? data.output : []) {
    if (item?.type !== 'message') continue
    for (const content of Array.isArray(item.content) ? item.content : []) {
      if ((content?.type === 'output_text' || content?.type === 'text') && content.text) parts.push(String(content.text))
    }
  }
  const joined = String(parts.join(' ')).replace(/\s+/g, ' ').trim()
  if (!joined) throw new Error('Empty model response.')
  return joined
}

// 将多个系统消息合并为 DashScope 支持的单个系统消息。
function normalizeMessagesForProvider(messages: ChatMessage[] = [], config: Partial<ApiConfig> = {}): ChatMessage[] {
  if (!isDashScopeConfig(config)) return messages
  const result = []
  let firstSystem = null
  for (const message of Array.isArray(messages) ? messages : []) {
    if (!message || !message.content) continue
    if (message.role === 'system') {
      if (!firstSystem) {
        firstSystem = { ...message, content: String(message.content) }
        result.push(firstSystem)
      } else {
        firstSystem.content += '\n\n' + String(message.content)
      }
    } else {
      result.push(message)
    }
  }
  return result
}

interface ProtocolAttemptResult {
  result: ChatCompletionResult
  usage?: UsageDetails
  usageReadable: boolean
  finishReason?: string
}

// 仅透传程序已分类的上游错误元数据；不读取正文、认证内容或猜测额度含义。
function getChatFailureMetadata(error: unknown): { code: string; status: number; retryable: boolean } | null {
  return error instanceof CapabilityUpstreamError ? { code: error.code, status: error.status, retryable: error.retryable } : null
}

// 仅复制允许进入上游请求体的参数，并对温度做数值边界校验。
function buildFilteredExtraBody(extraBody: RequestExtraBody): Record<string, unknown> {
  const filtered: Record<string, unknown> = {}
  for (const key of ['max_tokens', 'temperature', 'enable_search', 'web_search_options', 'search_options', 'enable_thinking', 'thinking']) {
    if (extraBody[key] === undefined) continue
    if (key === 'temperature') {
      const temperature = Number(extraBody[key])
      if (Number.isFinite(temperature)) filtered.temperature = Math.max(0, Math.min(2, temperature))
      continue
    }
    filtered[key] = extraBody[key]
  }
  return filtered
}

// 从请求中收集只用于移除上游回显的内容；不写入诊断记录。
function requestDiagnosticSecrets(config: ApiConfig, messages: ChatMessage[]): string[] {
  return [config.apiKey, ...messages.flatMap(message => typeof message.content === 'string' ? [message.content, ...message.content.split('\n').filter(Boolean)] : Array.isArray(message.content) ? message.content.flatMap(item => isRecord(item) && typeof item.text === 'string' ? [item.text] : []) : [])]
}

// 保留已收到的 HTTP 状态，区分读正文超时、断流和 JSON 格式异常。
async function readUpstreamJson(response: Response, signal: AbortSignal): Promise<Record<string, unknown>> {
  try {
    const value: unknown = await response.json()
    if (!isRecord(value)) throw new Error('not_object')
    return value
  } catch (error) {
    const transport = readModelTransportFailure(error, 'response_body')
    if (signal.aborted) throw new CapabilityUpstreamError('AI 上游响应读取超时', 'TIMEOUT', true, response.status,
      { transport: transport || { phase: 'response_body', errors: [] } })
    if (transport) throw new CapabilityUpstreamError('AI 上游响应读取失败', 'NETWORK_ERROR', true, response.status, { transport })
    throw new CapabilityUpstreamError('AI 上游返回了无法解析的结果', 'INVALID_RESPONSE', true, response.status)
  }
}

// 从字符串或 OpenAI 内容块中提取可见文本。
function extractMessageText(content: unknown): string {
  if (typeof content === 'string') return content.trim()
  if (!Array.isArray(content)) return ''
  return content.map(item => {
    if (!isRecord(item)) return ''
    return typeof item.text === 'string' ? item.text : ''
  }).filter(Boolean).join(' ').trim()
}

// 把 data URI 拆成官方多模态协议需要的 MIME 与 base64 数据。
function parseDataUri(value: unknown): { mediaType: string; data: string } | null {
  const match = String(value || '').match(/^data:([^;,]+);base64,([A-Za-z0-9+/=_-]+)$/i)
  return match ? { mediaType: match[1].toLowerCase(), data: match[2] } : null
}

// 把 OpenAI 风格工具定义转换为 Anthropic/Gemini 可复用的函数声明。
function readToolFunction(tool: unknown): { name: string; description?: string; parameters: Record<string, unknown> } | null {
  if (!isRecord(tool) || !isRecord(tool.function)) return null
  const name = String(tool.function.name || '').trim()
  if (!name) return null
  return {
    name,
    ...(typeof tool.function.description === 'string' ? { description: tool.function.description } : {}),
    parameters: isRecord(tool.function.parameters) ? tool.function.parameters : { type: 'object', properties: {} },
  }
}

// 把 OpenAI 内容块转换为 Anthropic Messages 内容块，保留文字和已验证图片来源。
function buildAnthropicContent(content: unknown): unknown[] {
  if (typeof content === 'string') return content ? [{ type: 'text', text: content }] : []
  if (!Array.isArray(content)) return []
  const result: unknown[] = []
  for (const item of content) {
    if (!isRecord(item)) continue
    if ((item.type === 'text' || item.type === 'input_text') && typeof item.text === 'string') {
      result.push({ type: 'text', text: item.text })
      continue
    }
    if (item.type !== 'image_url') continue
    const url = isRecord(item.image_url) ? item.image_url.url : item.image_url
    const dataUri = parseDataUri(url)
    if (dataUri) result.push({ type: 'image', source: { type: 'base64', media_type: dataUri.mediaType, data: dataUri.data } })
    else if (/^https:\/\//i.test(String(url || ''))) result.push({ type: 'image', source: { type: 'url', url: String(url) } })
  }
  return result
}

// 将统一消息转换为 Anthropic 的 system + messages 结构，并保持工具调用轮次。
function buildAnthropicMessages(messages: ChatMessage[]): { system: string; messages: Array<Record<string, unknown>> } {
  const system: string[] = []
  const result: Array<Record<string, unknown>> = []
  for (const message of messages) {
    if (message.role === 'system') {
      const text = extractMessageText(message.content)
      if (text) system.push(text)
      continue
    }
    if (message.role === 'tool') {
      result.push({ role: 'user', content: [{ type: 'tool_result', tool_use_id: String(message.tool_call_id || ''), content: extractMessageText(message.content) }] })
      continue
    }
    const content = buildAnthropicContent(message.content)
    if (message.role === 'assistant' && Array.isArray(message.tool_calls)) {
      for (const call of message.tool_calls) {
        if (!isRecord(call) || !isRecord(call.function)) continue
        let input: unknown = {}
        try { input = JSON.parse(String(call.function.arguments || '{}')) } catch { input = {} }
        content.push({ type: 'tool_use', id: String(call.id || ''), name: String(call.function.name || ''), input })
      }
    }
    if (content.length) result.push({ role: message.role === 'assistant' ? 'assistant' : 'user', content })
  }
  return { system: system.join('\n\n'), messages: result }
}

// 把统一内容块转换为 Gemini parts；图片仅接受内联 data URI，避免猜测远程文件协议。
function buildGeminiParts(content: unknown): Array<Record<string, unknown>> {
  if (typeof content === 'string') return content ? [{ text: content }] : []
  if (!Array.isArray(content)) return []
  const result: Array<Record<string, unknown>> = []
  for (const item of content) {
    if (!isRecord(item)) continue
    if ((item.type === 'text' || item.type === 'input_text') && typeof item.text === 'string') result.push({ text: item.text })
    if (item.type === 'image_url') {
      const url = isRecord(item.image_url) ? item.image_url.url : item.image_url
      const dataUri = parseDataUri(url)
      if (dataUri) result.push({ inlineData: { mimeType: dataUri.mediaType, data: dataUri.data } })
    }
  }
  return result
}

// 将统一消息转换为 Gemini contents，并用前序工具调用补全 functionResponse 名称。
function buildGeminiMessages(messages: ChatMessage[]): { systemInstruction?: Record<string, unknown>; contents: Array<Record<string, unknown>> } {
  const systemParts: Array<Record<string, unknown>> = []
  const contents: Array<Record<string, unknown>> = []
  const toolNames = new Map<string, string>()
  for (const message of messages) {
    for (const call of Array.isArray(message.tool_calls) ? message.tool_calls : []) {
      if (isRecord(call) && isRecord(call.function)) toolNames.set(String(call.id || ''), String(call.function.name || ''))
    }
  }
  for (const message of messages) {
    if (message.role === 'system') {
      const text = extractMessageText(message.content)
      if (text) systemParts.push({ text })
      continue
    }
    if (message.role === 'tool') {
      const name = toolNames.get(String(message.tool_call_id || '')) || 'tool'
      contents.push({ role: 'user', parts: [{ functionResponse: { name, response: { result: extractMessageText(message.content) } } }] })
      continue
    }
    const parts = buildGeminiParts(message.content)
    if (message.role === 'assistant' && Array.isArray(message.tool_calls)) {
      for (const call of message.tool_calls) {
        if (!isRecord(call) || !isRecord(call.function)) continue
        let args: unknown = {}
        try { args = JSON.parse(String(call.function.arguments || '{}')) } catch { args = {} }
        parts.push({ functionCall: { name: String(call.function.name || ''), args } })
      }
    }
    if (parts.length) contents.push({ role: message.role === 'assistant' ? 'model' : 'user', parts })
  }
  return { ...(systemParts.length ? { systemInstruction: { parts: systemParts } } : {}), contents }
}

// 只为已真实核实的节点组装原生JSON参数；调用前快照化Schema，不猜其他协议的能力。
function prepareStructuredRequest(option: StructuredOutputOptions, config: ApiConfig,
  filtered: Record<string, unknown>, messages: ChatMessage[]): Record<string, unknown> {
  if (!isRecord(option) || option.version !== 1 || !['schema', 'object'].includes(option.format)
    || (option.thinkingBudget !== undefined && ![0, 1024].includes(option.thinkingBudget))
    || Object.keys(option).some(key => !['version', 'format', 'schema', 'thinkingBudget'].includes(key))) {
    throw new Error('原生结构化输出选项契约无效')
  }
  const protocol = config.chatProtocol || getProviderCatalogEntry(config.provider)?.chatProtocol || 'openai-chat'
  const isGlmObject = protocol === 'openai-chat' && config.model === 'glm-5.3-flash'
  if (isGlmObject) {
    if (option.format !== 'object' || option.schema !== undefined || option.thinkingBudget !== undefined
      || !isRecord(filtered.thinking) || filtered.thinking.type !== 'enabled' || filtered.reasoning_effort !== 'low') {
      throw new Error('原生GLM对象模式仅核实无Schema/思考预算且enabled+low的组合')
    }
    // GLM沿用原输出上限及思考参数；原生标记仅保证传输正文不被普通聊天空白整理改写。
    return { ...filtered, _nativeStructuredOutput: true, response_format: { type: 'json_object' } }
  }
  if (protocol !== 'openai-chat' || String(config.baseURL).replace(/\/+$/, '') !== 'https://dashscope.aliyuncs.com/compatible-mode/v1'
    || !['qwen3.7-flash', 'qwen3.7-plus'].includes(config.model)) {
    throw new Error('原生结构化输出仅核实DashScope的qwen3.7-flash/qwen3.7-plus与GLM-5.3-Flash对象模式')
  }
  if (option.thinkingBudget === undefined) throw new Error('原生DashScope结构化输出必须明确思考预算')
  if (option.format === 'schema' && !isRecord(option.schema)) throw new Error('原生结构化输出缺少当前单元Schema')
  if (option.format === 'object' && (option.schema !== undefined
    || !messages.some(message => typeof message.content === 'string' && /json/i.test(message.content)))) {
    throw new Error('JSON Object仅接受无Schema且明确包含JSON说明的请求')
  }
  const result = { ...filtered, _nativeStructuredOutput: true, enable_thinking: option.thinkingBudget > 0 } as Record<string, unknown>
  // 原生契约省略输出token限制；字数、调用额度和原截止由业务严格限制。
  delete result.max_tokens
  delete result.thinking
  delete result.thinking_budget
  if (option.thinkingBudget) result.thinking_budget = option.thinkingBudget
  result.response_format = option.format === 'schema'
    ? { type: 'json_schema', json_schema: { name: 'daily_report', strict: true, schema: JSON.parse(JSON.stringify(option.schema)) } }
    : { type: 'json_object' }
  return result
}

// 调用 OpenAI 兼容 Chat Completions 并规范为统一结果。
async function requestOpenAiChatAttempt(messages: ChatMessage[], config: ApiConfig, filtered: Record<string, unknown>, tools: ToolDefinition[] | null, signal: AbortSignal): Promise<ProtocolAttemptResult> {
  const { _nativeStructuredOutput, ...requestFields } = filtered
  const response = await fetch(String(config.baseURL).replace(/\/+$/, '') + '/chat/completions', {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.apiKey}` },
    body: JSON.stringify({
      model: config.model, temperature: 0.9,
      ...(_nativeStructuredOutput ? {} : { max_tokens: filtered.max_tokens || 1500 }),
      ...requestFields, messages: normalizeMessagesForProvider(messages, config),
      ...(tools?.length ? { tools, tool_choice: 'auto' } : {}),
    }),
  })
  await assertModelResponseOk(response, requestDiagnosticSecrets(config, messages))
  const data = await readUpstreamJson(response, signal)
  const choices = Array.isArray(data.choices) ? data.choices : []
  const first = isRecord(choices[0]) ? choices[0] : {}
  const message = isRecord(first.message) ? first.message : {}
  // 只读取已核实的Chat Completions结束字段；缺失时不推断成功结束。
  const finishReason = typeof first.finish_reason === 'string' && first.finish_reason.length ? first.finish_reason : undefined
  const reasoning = String(message.reasoning_content || '')
  const usage = isRecord(data.usage) ? data.usage as UsageDetails : undefined
  if (Array.isArray(message.tool_calls) && message.tool_calls.length > 0) {
    return { result: { type: 'tool_calls', tool_calls: message.tool_calls, message, reasoning }, usage, usageReadable: hasReadableTokenUsage(usage), finishReason }
  }
  let content = extractMessageText(message.content)
  // 原生JSON内的空白与标签可能属于原话，禁止按普通聊天整理而改写字符串值。
  if (!_nativeStructuredOutput && /<think>[\s\S]*?<\/think>/i.test(content)) content = content.replace(/<think>[\s\S]*?<\/think>/gi, '').trim()
  if (!content) throw new CapabilityUpstreamError('AI 上游没有返回可见答案', finishReason === 'length' ? 'OUTPUT_TRUNCATED' : 'EMPTY_RESPONSE', true, 200,
    { finishReason, contentLength: 0, reasoningLength: reasoning.length, usage })
  return { result: { type: 'text', content: _nativeStructuredOutput ? content.trim() : content.replace(/\s+/g, ' ').trim(), reasoning }, usage, usageReadable: hasReadableTokenUsage(usage), finishReason }
}

// 调用 Anthropic Messages 并把 text/tool_use 结果转换为统一格式。
async function requestAnthropicAttempt(messages: ChatMessage[], config: ApiConfig, filtered: Record<string, unknown>, tools: ToolDefinition[] | null, signal: AbortSignal): Promise<ProtocolAttemptResult> {
  const converted = buildAnthropicMessages(messages)
  const anthropicTools = (tools || []).map(readToolFunction).filter((tool): tool is NonNullable<ReturnType<typeof readToolFunction>> => !!tool).map(tool => ({ name: tool.name, description: tool.description, input_schema: tool.parameters }))
  const response = await fetch(String(config.baseURL).replace(/\/+$/, '') + '/messages', {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', 'x-api-key': config.apiKey, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({
      model: config.model,
      max_tokens: Number(filtered.max_tokens) || 1500,
      ...(typeof filtered.temperature === 'number' ? { temperature: filtered.temperature } : {}),
      ...(converted.system ? { system: converted.system } : {}),
      messages: converted.messages,
      ...(anthropicTools.length ? { tools: anthropicTools } : {}),
    }),
  })
  await assertModelResponseOk(response, requestDiagnosticSecrets(config, messages))
  const data = await readUpstreamJson(response, signal)
  const blocks = Array.isArray(data.content) ? data.content.filter(isRecord) : []
  const text = blocks.filter(block => block.type === 'text').map(block => String(block.text || '')).join(' ').trim()
  const toolCalls = blocks.filter(block => block.type === 'tool_use').map(block => ({ id: String(block.id || ''), type: 'function', function: { name: String(block.name || ''), arguments: JSON.stringify(block.input || {}) } }))
  const usage = isRecord(data.usage) ? data.usage as UsageDetails : undefined
  if (toolCalls.length) return { result: { type: 'tool_calls', tool_calls: toolCalls, message: { content: text, tool_calls: toolCalls }, reasoning: '' }, usage, usageReadable: hasReadableTokenUsage(usage) }
  if (!text) throw new CapabilityUpstreamError('AI 上游返回空结果', 'EMPTY_RESPONSE', true, 200, { contentLength: 0, usage })
  return { result: { type: 'text', content: text.replace(/\s+/g, ' '), reasoning: '' }, usage, usageReadable: hasReadableTokenUsage(usage) }
}

// 调用 Gemini generateContent 并把文本、函数调用和用量规范为统一结构。
async function requestGeminiAttempt(messages: ChatMessage[], config: ApiConfig, filtered: Record<string, unknown>, tools: ToolDefinition[] | null, signal: AbortSignal): Promise<ProtocolAttemptResult> {
  const converted = buildGeminiMessages(messages)
  const declarations = (tools || []).map(readToolFunction).filter((tool): tool is NonNullable<ReturnType<typeof readToolFunction>> => !!tool).map(tool => ({ name: tool.name, description: tool.description, parameters: tool.parameters }))
  const endpoint = `${String(config.baseURL).replace(/\/+$/, '')}/models/${encodeURIComponent(config.model)}:generateContent`
  const response = await fetch(endpoint, {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': config.apiKey },
    body: JSON.stringify({
      ...converted,
      generationConfig: {
        maxOutputTokens: Number(filtered.max_tokens) || 1500,
        ...(typeof filtered.temperature === 'number' ? { temperature: filtered.temperature } : {}),
      },
      ...(declarations.length ? { tools: [{ functionDeclarations: declarations }] } : {}),
    }),
  })
  await assertModelResponseOk(response, requestDiagnosticSecrets(config, messages))
  const data = await readUpstreamJson(response, signal)
  const candidates = Array.isArray(data.candidates) ? data.candidates : []
  const candidate = isRecord(candidates[0]) ? candidates[0] : {}
  const content = isRecord(candidate.content) ? candidate.content : {}
  const parts = Array.isArray(content.parts) ? content.parts.filter(isRecord) : []
  const text = parts.map(part => typeof part.text === 'string' ? part.text : '').filter(Boolean).join(' ').trim()
  const toolCalls = parts.filter(part => isRecord(part.functionCall)).map((part, index) => {
    const call = part.functionCall as Record<string, unknown>
    return { id: `gemini-${index + 1}`, type: 'function', function: { name: String(call.name || ''), arguments: JSON.stringify(call.args || {}) } }
  })
  const metadata = isRecord(data.usageMetadata) ? data.usageMetadata : null
  const usage: UsageDetails | undefined = metadata ? {
    total_tokens: usageNumber(metadata.totalTokenCount),
    input_tokens: usageNumber(metadata.promptTokenCount),
    output_tokens: usageNumber(metadata.candidatesTokenCount),
  } : undefined
  if (toolCalls.length) return { result: { type: 'tool_calls', tool_calls: toolCalls, message: { content: text, tool_calls: toolCalls }, reasoning: '' }, usage, usageReadable: !!metadata }
  if (!text) throw new CapabilityUpstreamError('AI 上游返回空结果', 'EMPTY_RESPONSE', true, 200, { contentLength: 0, usage })
  return { result: { type: 'text', content: text.replace(/\s+/g, ' '), reasoning: '' }, usage, usageReadable: !!metadata }
}

// 依据权威供应商协议执行单个优先级步骤。
async function requestProtocolAttempt(messages: ChatMessage[], config: ApiConfig, filtered: Record<string, unknown>, tools: ToolDefinition[] | null, signal: AbortSignal): Promise<ProtocolAttemptResult> {
  const protocol = String(config.chatProtocol || getProviderCatalogEntry(config.provider)?.chatProtocol || 'openai-chat')
  if (protocol === 'anthropic-messages') return requestAnthropicAttempt(messages, config, filtered, tools, signal)
  if (protocol === 'gemini-content') return requestGeminiAttempt(messages, config, filtered, tools, signal)
  return requestOpenAiChatAttempt(messages, config, filtered, tools, signal)
}

// 计算一次成功调用的总 Token；无可读用量时保留零值并记录不可读状态。
function getUsageTotal(usage: UsageDetails | undefined): number {
  if (!usage) return 0
  return usageNumber(usage.total_tokens || usage.totalTokens)
    || usageNumber(usage.prompt_tokens || usage.input_tokens || usage.inputTokens)
      + usageNumber(usage.completion_tokens || usage.output_tokens || usage.completionTokens || usage.outputTokens)
}

// 追踪仅写请求层给出的固定分类，不复制上游错误、请求参数或回复正文。
function modelTraceReason(error: unknown, timedOut: boolean): string {
  if (timedOut) return 'TIMEOUT'
  if (!(error instanceof CapabilityUpstreamError)) return 'NETWORK_ERROR'
  const code = error.code
  if (['TIMEOUT', 'NETWORK_ERROR', 'EMPTY_RESPONSE', 'OUTPUT_TRUNCATED', 'INVALID_RESPONSE',
    'HTTP_401', 'HTTP_402', 'HTTP_403', 'HTTP_429', 'HTTP_500', 'HTTP_502', 'HTTP_503', 'HTTP_504'].includes(code)) return code
  return 'HTTP_ERROR'
}

// 普通请求从首项开始；明确冻结的结构恢复可从该链的指定节点开始，实际身份仍为完整链。
async function requestChatCompletions(messages: ChatMessage[], config: ApiConfig, extraBody: RequestExtraBody = {}, tools: ToolDefinition[] | null = null): Promise<ChatCompletionResult> {
  const { currentModelRequestContext } = require('./model-request-context') as typeof import('./model-request-context')
  const request = executeChatCompletions(messages, config, extraBody, tools)
  return currentModelRequestContext()?.own(request) || request
}

// 执行一次有界主备用链；真实请求退出前保持轮次所有权。
async function executeChatCompletions(messages: ChatMessage[], config: ApiConfig, extraBody: RequestExtraBody, tools: ToolDefinition[] | null): Promise<ChatCompletionResult> {
  const { currentModelRequestContext, outsideModelRequestContext } = require('./model-request-context') as typeof import('./model-request-context')
  const turn = currentModelRequestContext()
  turn?.assertActive()
  const managedCapability = isAiCapability(config.capability) ? config.capability : null
  const frozen = extraBody._frozenRoute
  if (frozen && (frozen.version !== 1 || (managedCapability && frozen.capability !== managedCapability))) throw new Error('冻结模型路由契约或能力不匹配')
  const capability = frozen?.capability || managedCapability || 'text'
  const attempts: ReadonlyArray<Readonly<ApiConfig>> = frozen ? frozen.steps : managedCapability
    ? resolveCapabilityRuntimeSteps(managedCapability).map(step => ({ ...step, searchEnabled: config.searchEnabled }))
    : [{ ...config, capability }]
  if (!attempts.length) throw new Error('该能力未配置模型')
  const startIndex = extraBody._frozenRouteStartStepIndex ?? 0
  if (!Number.isInteger(startIndex) || startIndex < 0 || startIndex >= attempts.length || (startIndex !== 0 && !frozen)) {
    throw new Error('冻结模型恢复起始节点无效')
  }
  const filtered = buildFilteredExtraBody(extraBody)
  // 显式推理深度在整条执行链提交前核验；自动默认值由当前节点独立生成。
  if (extraBody.reasoning_effort !== undefined) {
    if (!['low', 'high', 'max'].includes(extraBody.reasoning_effort)
      || attempts.slice(startIndex).some(node => !supportsModelReasoningEffort({ ...node,
        chatProtocol: node.chatProtocol || getProviderCatalogEntry(node.provider)?.chatProtocol || 'openai-chat' }, extraBody.reasoning_effort))) {
      throw new Error('推理深度仅核实OpenAI兼容协议GLM-5.3系列与deepseek-flash的受支持配置')
    }
    filtered.reasoning_effort = extraBody.reasoning_effort
  }
  if (extraBody._structuredOutput !== undefined && (!frozen || tools?.length)) throw new Error('原生结构化输出需要冻结路由且不支持工具组合')
  // 先按节点适配，再检查结构化组合，普通聊天与日报都不依赖调用方预填思考参数。
  const nodeFields = attempts.map(attempt => resolveModelThinkingFields({ ...attempt,
    chatProtocol: attempt.chatProtocol || getProviderCatalogEntry(attempt.provider)?.chatProtocol || 'openai-chat' }, filtered, {
    enabled: extraBody._thinkingEnabled, managed: extraBody._thinkingManaged, explicitKeys: extraBody._explicitThinkingKeys,
  }))
  // 所有可能执行的节点在提交前核实；备用配置未知时不能先消耗一次请求再猜兼容。
  const structuredFields = extraBody._structuredOutput !== undefined
    ? attempts.map((attempt, index) => index < startIndex ? nodeFields[index] : prepareStructuredRequest(extraBody._structuredOutput!, attempt, nodeFields[index], messages)) : null
  const signals = [extraBody.signal, turn?.signal].filter((signal): signal is AbortSignal => !!signal)
  const externalSignal = signals.length > 1 ? AbortSignal.any(signals) : signals[0] || null
  const requestedTimeout = Number(extraBody._timeoutMs)
  const purpose = extraBody._purpose || (capability === 'vision' ? 'vision' : 'chat')
  const isTextChat = purpose === 'chat' && capability === 'text'
  const canExtendTextFallback = turn && isTextChat && extraBody._extendTextFallback && !extraBody._timeBudget
  const imageRequest = readImageRequestDiagnostic(extraBody._imageRequest)
  const imageDiagnostic = imageRequest ? { imageSource: imageRequest.source, imageTarget: imageRequest.target, imageDemandId: imageRequest.demandId } : {}
  // 只有辅助判断按专用预算重试同一节点，普通聊天只按模型优先级向后切换。
  const budget = purpose === 'retaliation_score' ? RETALIATION_BUDGET
    : purpose === 'topic_switch' || purpose === 'identity_judge' ? JUDGMENT_BUDGET : null
  const requestId = createDiagnosticRequestId()
  let deadline = Infinity, budgetStepIndex = -1
  let remainingOutput = 0, recoveryUsed = false, recoveryNext = false, attemptNumber = 0
  let lastFailure: InstanceType<typeof CapabilityUpstreamError> | null = null
  const stepFailures = new Map<number, InstanceType<typeof CapabilityUpstreamError>>()

  for (let index = startIndex; index < attempts.length; index += 1) {
    turn?.assertActive()
    if (externalSignal?.aborted) throw externalSignal.reason
    // 真正进入第一个备用节点时才申请延期，并在本节点重新读取整轮期限。
    if (canExtendTextFallback && index === 1 && startIndex === 0) turn.extendTextFallback()
    const timeBudget = extraBody._timeBudget || (isTextChat ? turn?.modelBudget() : undefined)
    const turnDeadline = Math.min(timeBudget?.deadline ?? Infinity, turn ? turn.deadline - turn.sendWindow() : Infinity)
    if (Date.now() >= turnDeadline) throw new Error('chat_request_deadline')
    const attempt = attempts[index]
    // 每个备用节点独立计时和分配输出预算；同节点截断恢复继续共享本节点预算。
    if (index !== budgetStepIndex) {
      budgetStepIndex = index
      deadline = budget ? Date.now() + budget.timeoutMs : Infinity
      remainingOutput = budget?.total || 0; recoveryUsed = false; recoveryNext = false
    }
    // 恢复排队期间也可能耗尽期限；不提交已过期请求，继续下一节点。
    if (budget && Date.now() >= deadline) continue
    const maxTokens = budget ? recoveryNext ? budget.recovery : budget.initial : Number(filtered.max_tokens) || 1500
    const diagnosticMaxTokens = structuredFields?.[index]?._nativeStructuredOutput ? undefined : maxTokens
    recoveryNext = false
    const remaining = turnDeadline - Date.now()
    const reserve = timeBudget && index === 0 && index + 1 < attempts.length ? timeBudget.fallbackReserveMs : 0
    // 普通文字备用节点平分剩余时间；提前结束的节点把未用时间留给后面的节点。
    const remainingNodes = canExtendTextFallback && index > 0 ? attempts.length - index : 1
    const allocation = timeBudget ? Math.min(index === 0 ? timeBudget.primaryMs : timeBudget.fallbackMs, Math.floor((remaining - reserve) / remainingNodes)) : remaining
    // 备用真实存在才预留；剩余不足时直接切入备用，不用最小时限钳制越界。
    if (allocation <= 0) continue
    const configuredTimeout = Number.isFinite(requestedTimeout) && requestedTimeout > 0
      ? Math.min(REQUEST_TIMEOUT_CAP, timeBudget || turn ? requestedTimeout : Math.max(1000, requestedTimeout))
      : timeBudget ? Infinity : index > 0 ? 10000 : REQUEST_TIMEOUT
    const timeout = Math.min(deadline - Date.now(), allocation, configuredTimeout)
    const attemptStartedAt = Date.now()
    attemptNumber += 1
    const controller = new AbortController()
    turn?.event('model_attempt', { requestId, purpose, provider: attempt.provider, model: attempt.model,
      fallback: index > 0, allocatedMs: timeout, deadline: turnDeadline })
    const timer = setTimeout(() => controller.abort(), timeout)
    let cleanupExternalSignal: (() => void) | null = null
    if (externalSignal && typeof externalSignal.addEventListener === 'function') {
      if (externalSignal.aborted) controller.abort()
      else {
        const onAbort = () => controller.abort()
        externalSignal.addEventListener('abort', onAbort, { once: true })
        cleanupExternalSignal = () => externalSignal.removeEventListener('abort', onAbort)
      }
    }
    let protocolStarted = false
    let protocolCompleted = false
    const trace: ModelTraceFields = { requestId, purpose, provider: attempt.provider || 'unknown', model: attempt.model,
      attempt: attemptNumber, fallback: index > 0 }
    try {
      if (controller.signal.aborted) throw new Error('AI 请求在提交前已取消')
      const execution: ChatExecutionStep = { routeIdentity: frozen?.identity || null, routeRevision: frozen?.routeRevision || null,
        stepIndex: index, priorityIndex: attempt.priorityIndex ?? index, provider: attempt.provider || 'unknown', model: attempt.model,
        protocol: attempt.chatProtocol || getProviderCatalogEntry(attempt.provider)?.chatProtocol || 'openai-chat', configurationIdentity: chatStepIdentity(attempt, true) }
      extraBody._onRequestAttempt?.(execution)
      protocolStarted = true
      if (budget) remainingOutput -= maxTokens
      // 辅助判断恢复同样使用当前节点的独立参数；原生结构参数已提前逐节点核验。
      const requestFields = structuredFields?.[index] || nodeFields[index]
      // 资格检查通过才计提交。同一节点截断重试仍是一次尝试，但没有再换备用节点。
      if (index > 0 && !stepFailures.has(index)) turn?.traceModel?.('model.fallback', trace)
      turn?.traceModel?.('model.attempt', trace)
      const response = await requestProtocolAttempt(messages, attempt, budget ? { ...requestFields, max_tokens: maxTokens } : requestFields, tools, controller.signal)
      // 非协作网络即使迟到成功也不能继续保存或发送；真实 await 保持队列所有权。
      turn?.assertActive()
      if (controller.signal.aborted || Date.now() >= turnDeadline) throw new Error('chat_request_deadline')
      // 聊天方识别没有可见正文的协议片段；保留已消耗的用量并走节点失败分支。
      if (response.result.type === 'text' && extraBody._isProtocolOnlyReply?.(response.result.content, response.finishReason)) {
        throw new CapabilityUpstreamError('AI 上游没有返回可见答案', response.finishReason === 'length' ? 'OUTPUT_TRUNCATED' : 'EMPTY_RESPONSE', true, 200,
          { finishReason: response.finishReason, contentLength: response.result.content.length, reasoningLength: response.result.reasoning.length, usage: response.usage })
      }
      protocolCompleted = true
      clearTimeout(timer)
      turn?.traceModel?.('model.success', { ...trace, elapsedMs: Date.now() - attemptStartedAt })
      recordTokenUsage(attempt.provider || 'unknown', getUsageTotal(response.usage), {
        capability,
        purpose,
        model: attempt.model,
        usage: response.usage,
        readable: response.usageReadable,
      })
      const usage = readUsageDetails(response.usage)
      recordModelDiagnostic({ requestId, capability, purpose, provider: attempt.provider || 'unknown', model: attempt.model,
        ...imageDiagnostic,
        status: 'success', elapsedMs: Date.now() - attemptStartedAt, attempt: attemptNumber, fallback: index > 0,
        finishReason: response.finishReason, contentLength: response.result.type === 'text' ? response.result.content.length : 0,
        reasoningLength: response.result.reasoning.length, maxTokens: diagnosticMaxTokens, usageReadable: response.usageReadable,
        ...(response.usageReadable ? { inputTokens: usage.input, outputTokens: usage.output } : {}) })
      extraBody._onRequestUsage?.({ readable: response.usageReadable, promptTokens: usage.input, completionTokens: usage.output, totalTokens: getUsageTotal(response.usage) })
      // 当前协议适配器没有可验证的权重版本契约；不把配置名称冒充精确模型版本。
      extraBody._onRequestExecution?.({ ...execution, modelVersion: null, modelVersionReadable: false,
        finishReason: response.finishReason ?? null, finishReasonReadable: response.finishReason !== undefined,
        usage: { readable: response.usageReadable, promptTokens: usage.input, completionTokens: usage.output, totalTokens: getUsageTotal(response.usage) } })
      return response.result
    } catch (error) {
      // 节点请求已结束，通知与后继模型不能再被旧计时器取消。
      clearTimeout(timer)
      // 诊断回调失败不是供应商故障，不能触发备用模型或管理员上游告警。
      if (externalSignal?.aborted) {
        if (protocolStarted && !protocolCompleted) turn?.traceModel?.('model.failure', { ...trace, elapsedMs: Date.now() - attemptStartedAt, reason: 'CANCELLED' })
        throw externalSignal.reason
      }
      if (!protocolStarted || protocolCompleted) throw error
      const failure = error instanceof CapabilityUpstreamError
        ? error
        : new CapabilityUpstreamError(controller.signal.aborted ? 'AI 上游请求超时' : 'AI 上游网络请求失败', controller.signal.aborted ? 'TIMEOUT' : 'NETWORK_ERROR', true, 0,
          { transport: readModelTransportFailure(error, 'request') })
      turn?.traceModel?.(failure.code === 'EMPTY_RESPONSE' ? 'model.empty' : 'model.failure',
        { ...trace, elapsedMs: Date.now() - attemptStartedAt, reason: modelTraceReason(failure, controller.signal.aborted) })
      lastFailure = failure
      stepFailures.set(index, failure)
      const readable = hasReadableTokenUsage(failure.details.usage)
      const failedUsage = readUsageDetails(failure.details.usage)
      recordTokenUsage(attempt.provider || 'unknown', getUsageTotal(failure.details.usage), { capability, model: attempt.model, usage: failure.details.usage, readable })
      const reason = getModelFailureReason(failure)
      recordModelDiagnostic({ requestId, capability, purpose, provider: attempt.provider || 'unknown', model: attempt.model,
        ...imageDiagnostic,
        status: 'failure', elapsedMs: Date.now() - attemptStartedAt, attempt: attemptNumber, fallback: index > 0,
        code: failure.code, httpStatus: failure.status, reason, summary: failure.details.summary, upstreamCode: failure.details.upstreamCode,
        upstreamRequestId: failure.details.requestId, finishReason: failure.details.finishReason, transport: failure.details.transport,
        contentLength: failure.details.contentLength, reasoningLength: failure.details.reasoningLength, maxTokens: diagnosticMaxTokens, usageReadable: readable,
        ...(readable ? { inputTokens: failedUsage.input, outputTokens: failedUsage.output } : {}) })
      console.warn(`[ai-api] capability_step_failed capability=${capability} provider=${attempt.provider || 'unknown'} model=${attempt.model} code=${failure.code}`)
      const notification = outsideModelRequestContext(() => notifyCapabilityStepFailure(attempt.provider || 'unknown', attempt.model, capability,
        { requestId, purpose, reason, status: failure.status, code: failure.code, summary: failure.details.summary, upstreamCode: failure.details.upstreamCode, upstreamRequestId: failure.details.requestId, transport: failure.details.transport })).catch(() => false)
      // 通知自身已有 1.5 秒有界等待；聊天阶段不把这段次生工作串进备用窗口。
      if (!timeBudget && !turn) await notification
      if (externalSignal?.aborted) throw externalSignal.reason
      // 节点超时只跳过当前模型；主动取消仍终止整链，截断恢复不得重新扩大本节点期限。
      if (budget && failure.code === 'OUTPUT_TRUNCATED' && !recoveryUsed && remainingOutput >= budget.recovery && !controller.signal.aborted && Date.now() < deadline) {
        recoveryUsed = true; recoveryNext = true; index -= 1
        continue
      }
      if (!failure.retryable || index >= attempts.length - 1) throw resolveModelQueueFailure([...stepFailures.values()], attempts.length)
    } finally {
      clearTimeout(timer)
      try { cleanupExternalSignal?.() } catch { /* non-critical: abort listener cleanup can race with cancellation */ }
    }
  }
  // 最后一个节点在恢复提交前过期时，保留已记录的上游错误。
  if (lastFailure) throw resolveModelQueueFailure([...stepFailures.values()], attempts.length)
  throw new Error('该能力未配置模型')
}

// 联网搜索协议同样受聊天根取消约束，并登记真实请求直至退出。
async function requestOpenAIResponsesWithSearch(messages: ChatMessage[], config: ApiConfig): Promise<string> {
  const { currentModelRequestContext } = require('./model-request-context') as typeof import('./model-request-context')
  const turn = currentModelRequestContext()
  turn?.assertActive()
  const budget = turn?.modelBudget()
  const timeout = Math.min(REQUEST_TIMEOUT, budget?.primaryMs ?? Infinity, (budget?.deadline ?? Infinity) - Date.now())
  if (timeout <= 0) throw new Error('chat_request_deadline')
  const request = (async () => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeout)
    const signal = turn ? AbortSignal.any([controller.signal, turn.signal]) : controller.signal
    const startedAt = Date.now()
    const trace: ModelTraceFields = { requestId: createDiagnosticRequestId(), purpose: 'chat',
      provider: config.provider || 'unknown', model: config.model, attempt: 1, fallback: false }
    let extractingText = false
    try {
      turn?.traceModel?.('model.attempt', trace)
      const response = await fetch(config.baseURL + '/responses', {
        method: 'POST', signal,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.apiKey}` },
        body: JSON.stringify({
          model: config.model, temperature: 0.9, max_output_tokens: 160,
          input: buildResponsesInput(messages),
          tools: [{ type: 'web_search' }],
        }),
      })
      await assertModelResponseOk(response, requestDiagnosticSecrets(config, messages))
      const data = await readUpstreamJson(response, signal)
      turn?.assertActive()
      if (signal.aborted) throw signal.reason
      const usage = isRecord(data.usage) ? data.usage as UsageDetails : undefined
      recordTokenUsage(config.provider || 'unknown', getUsageTotal(usage), {
        capability: isAiCapability(config.capability) ? config.capability : 'text',
        model: config.model,
        usage,
        readable: hasReadableTokenUsage(usage),
      })
      // 此协议在解析不到正文时直接抛错，保留原始异常并标记实际失败阶段。
      extractingText = true
      const text = extractResponsesText(data)
      turn?.traceModel?.('model.success', { ...trace, elapsedMs: Date.now() - startedAt })
      return text
    } catch (error) {
      const reason = turn?.signal.aborted ? 'CANCELLED' : extractingText
        ? error instanceof TypeError ? 'INVALID_RESPONSE' : 'EMPTY_RESPONSE'
        : modelTraceReason(error, controller.signal.aborted)
      turn?.traceModel?.(reason === 'EMPTY_RESPONSE' ? 'model.empty' : 'model.failure',
        { ...trace, elapsedMs: Date.now() - startedAt, reason })
      turn?.signal.throwIfAborted()
      throw error
    } finally { clearTimeout(timer) }
  })()
  return turn?.own(request) || request
}

// 对已经核实的实际节点计算配置身份；凭据只参与摘要，不暴露正文。
function chatStepIdentity(step: ApiConfig, includeCredential: boolean): string {
  const protocol = step.chatProtocol || getProviderCatalogEntry(step.provider)?.chatProtocol || 'openai-chat'
  return createHash('sha256').update(JSON.stringify({ provider: step.provider || 'unknown', model: step.model,
    baseURL: step.baseURL, protocol, capability: step.capability || 'text', priorityIndex: step.priorityIndex ?? 0,
    searchEnabled: !!step.searchEnabled, ...(includeCredential ? { credentialIdentity: createHash('sha256').update(step.apiKey).digest('hex') } : {}) })).digest('hex')
}

// 一次解析或显式指定并冻结真实节点；凭据仅供服务端请求，不可序列化到诊断。
function freezeChatRoute(config: ApiConfig, explicitSteps?: readonly ApiConfig[]): FrozenChatRoute {
  const capability = isAiCapability(config.capability) ? config.capability : 'text'
  if (explicitSteps !== undefined && !Array.isArray(explicitSteps)) throw new Error('显式冻结节点必须为配置数组')
  const steps = (explicitSteps !== undefined ? explicitSteps.map((step, priorityIndex) => ({ ...step, capability, priorityIndex })) : isAiCapability(config.capability)
    ? resolveCapabilityRuntimeSteps(config.capability).map(step => ({ ...step, searchEnabled: config.searchEnabled }))
    : [{ ...config, capability }]).map(step => Object.freeze({ ...step,
      chatProtocol: step.chatProtocol || getProviderCatalogEntry(step.provider)?.chatProtocol || 'openai-chat' }))
  if (!steps.length) throw new Error('该能力未配置模型')
  const routeRevision = createHash('sha256').update(JSON.stringify(steps.map(step => chatStepIdentity(step, false)))).digest('hex')
  const identity = createHash('sha256').update(JSON.stringify({ version: 1, capability, routeRevision,
    steps: steps.map(step => chatStepIdentity(step, true)) })).digest('hex')
  return Object.freeze({ version: 1, capability, identity, routeRevision, steps: Object.freeze(steps) })
}

// 返回当前能力链中相对当前步骤的后继项；不重试原模型，也不读取旧三链。
async function buildFallbackConfig(config: ApiConfig, step: number, fallbackSet: string): Promise<ApiConfig | null> {
  if (!isAiCapability(fallbackSet) || !Number.isInteger(step) || step < 1) return null
  const chain = resolveCapabilityRuntimeSteps(fallbackSet)
  const currentIndex = chain.findIndex(item => item.provider === config.provider && item.model === config.model)
  const next = chain[(currentIndex >= 0 ? currentIndex : -1) + step]
  return next ? { ...next, searchEnabled: config.searchEnabled } : null
}

// 返回四项能力的当前脱敏优先级视图，不再暴露 chat/lightweight 旧链。
function getFallbackSteps(): Record<string, FallbackStep[]> {
  const result: Record<string, FallbackStep[]> = {}
  for (const capability of AI_CAPABILITIES) {
    result[capability] = resolveCapabilityRuntimeSteps(capability).map(step => ({
      provider: step.provider,
      model: step.model,
      capability: step.capability,
      chatProtocol: step.chatProtocol,
      priorityIndex: step.priorityIndex,
    }))
  }
  return result
}

// 执行一次有界OneBot请求，并在完成、超时或调用方取消时关闭连接。
function callOneBotWs<T>(action: string, params: Record<string, unknown>, echo: string, timeoutMs: number, extractData: (message: OneBotMessage) => T | null, signal?: AbortSignal): Promise<T | null> {
  return new Promise((resolve) => {
    let ws: InstanceType<typeof WebSocket> | null = null
    let timer: NodeJS.Timeout | null = null
    let settled = false
    const finish = (value: T | null): void => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      signal?.removeEventListener('abort', cancelOneBotMediaRequest)
      try {
        if (ws) {
          ws.removeAllListeners()
          ws.on('error', () => {}) // connecting 阶段 terminate 的异步 error 也必须被消费。
          ws.terminate()
        }
      } catch { /* 已关闭连接无需再次终止。 */ }
      resolve(value || null)
    }
    const cancelOneBotMediaRequest = (): void => finish(null)
    if (signal?.aborted) { finish(null); return }
    signal?.addEventListener('abort', cancelOneBotMediaRequest, { once: true })

    try {
      ws = new WebSocket(resolveOneBotWsUrl())
      const socket = ws
      timer = setTimeout(() => finish(null), timeoutMs)
      socket.on('open', () => {
        if (settled) return
        try { socket.send(JSON.stringify({ action, params, echo })) } catch { finish(null) }
      })
      socket.on('message', (d: import('ws').RawData) => {
        let message: OneBotMessage | null = null
        try { message = JSON.parse(d.toString()) } catch { return finish(null) }
        if (!message) return finish(null)
        if (message.echo !== echo) return
        try { finish(extractData(message)) } catch { finish(null) }
      })
      socket.on('error', () => finish(null))
      socket.on('close', () => finish(null))
    } catch {
      finish(null)
    }
  })
}

// 使用平台图片编号取本地原图，取消后不保留WebSocket连接。
function callGetImage(fileName: string, signal?: AbortSignal): Promise<Record<string, unknown> | null> {
  return callOneBotWs(
    'get_image',
    { file: fileName },
    'gi',
    5000,
    message => (isRecord(message.data) && message.data.file ? message.data : null), signal
  )
}

// 使用平台文件编号取附件来源，不能混用普通图片接口。
function callGetFile(fileId: string, signal?: AbortSignal): Promise<Record<string, unknown> | null> {
  return callOneBotWs(
    'get_file',
    { file_id: fileId },
    'gf_file',
    8000,
    message => (isRecord(message.data) && (message.data.file || message.data.url) ? message.data : null), signal
  )
}

function callGetRecord(fileName: string): Promise<Record<string, unknown> | null> {
  return callOneBotWs(
    'get_record',
    { file: fileName, out_format: 'wav' },
    'gr',
    8000,
    message => (isRecord(message.data) && message.data.file ? message.data : null)
  )
}

// 所有嵌套记录复用调用方给定的阶段剩余时间和取消信号。
function callGetForwardMsg(forwardId: string, signal?: AbortSignal, timeoutMs = 10000): Promise<unknown[] | unknown | null> {
  return callOneBotWs(
    'get_forward_msg',
    { id: forwardId },
    'gf',
    timeoutMs,
    message => isRecord(message.data) ? (message.data.messages || message.data.message || null) : (Array.isArray(message.data) ? message.data : null), signal
  )
}

function sendForwardMsg(groupId: string | number, nodes: unknown[], timeoutMs: number = 10000): Promise<Record<string, unknown> | null> {
  return callOneBotWs(
    'send_group_forward_msg',
    { group_id: Number(groupId), messages: nodes },
    'sfm',
    timeoutMs,
    message => (isRecord(message.data) && message.data.message_id ? message.data : null)
  )
}

function getGroupMemberInfo(groupId: string | number, userId: string | number, timeoutMs: number = 800): Promise<Record<string, unknown> | null> {
  return callOneBotWs(
    'get_group_member_info',
    { group_id: Number(groupId), user_id: Number(userId), no_cache: false },
    'ggmi',
    timeoutMs,
    message => (message.retcode === 0 || message.status === 'ok') && isRecord(message.data) ? message.data : null
  )
}

function getGroupInfo(groupId: string | number, timeoutMs: number = 800): Promise<Record<string, unknown> | null> {
  return callOneBotWs(
    'get_group_info',
    { group_id: Number(groupId), no_cache: false },
    'ggi',
    timeoutMs,
    message => (message.retcode === 0 || message.status === 'ok') && isRecord(message.data) ? message.data : null
  )
}

// 先检查本地原图大小，再有界读取；读取期间文件增长也不能突破单目标十兆。
async function readImageAsBase64(filePath: string, onFailure?: (reason: string) => void, signal?: AbortSignal): Promise<string | null> {
  try {
    const stat = fs.statSync(filePath)
    if (!stat.isFile() || stat.size <= 0) return null
    if (stat.size > MAX_IMAGE_BYTES) { onFailure?.('image_too_large'); return null }
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of fs.createReadStream(filePath, { signal })) {
      const buffer = Buffer.from(chunk)
      size += buffer.length
      if (size > MAX_IMAGE_BYTES) { onFailure?.('image_too_large'); return null }
      chunks.push(buffer)
    }
    const dataUrl = `data:${mimeFromImagePath(filePath)};base64,${Buffer.concat(chunks).toString('base64')}`
    try {
      const actual = await validateImageContent(dataUrl)
      return dataUrl.replace(/^data:[^;]+;/, `data:${actual.mime};`)
    } catch (error) { onFailure?.(error instanceof Error && error.message === 'image_unsupported_format' ? 'image_unsupported_format' : 'image_invalid'); return null }
  } catch {
    return null
  }
}

function extractImageFileFromElements(session: SessionLike): string | null {
  try {
    const segs = Array.isArray(session.event?.message) ? session.event.message : []
    for (const seg of segs) { if ((seg.type === 'image' || seg.type === 'img') && seg.data?.file) return seg.data.file }
    const m = session.content?.match(/\[CQ:image[^\]]*?file=([^,\]\s]+)/i); if (m) return m[1]
  } catch { /* non-critical: malformed session elements fall back to no image file */ }
  return null
}

// 流式累计实际字节，声明超限立即断开；媒体声明与文件名不能替代内容验证。
async function downloadImageAsBase64(url: string, timeoutMs: number = 5000, onFailure?: (reason: string) => void, signal?: AbortSignal): Promise<string | null> {
  return new Promise((resolve) => {
    let request: import('http').ClientRequest | null = null
    let timer: NodeJS.Timeout | null = null
    let settled = false
    let currentUrl: URL | null = null
    const finishDownload = (value: string | null): void => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      resolve(value || null)
    }

    ;(async () => {
      try {
        currentUrl = validatePublicHttpUrl(url)
        await resolveAndValidateHostname(currentUrl)
      } catch {
        return finishDownload(null)
      }
      try {
        if (!currentUrl) return finishDownload(null)
        const mod = currentUrl.protocol === 'https:' ? https : http
        timer = setTimeout(() => {
          try { if (request) request.destroy() } catch { /* non-critical: request may already be closed */ }
          finishDownload(null)
        }, timeoutMs)
        request = mod.get(currentUrl, { signal, headers: { 'User-Agent': 'Mozilla/5.0' } }, (res: import('http').IncomingMessage) => {
          const status = Number(res.statusCode || 0)
          if (status >= 300 && status < 400 && res.headers.location) {
            res.resume()
            return finishDownload(null)
          }
          if (status !== 200) {
            res.resume()
            return finishDownload(null)
          }
          const contentTypeHeader = res.headers['content-type']
          const contentTypeValue = Array.isArray(contentTypeHeader) ? contentTypeHeader[0] : contentTypeHeader
          const type = String(contentTypeValue || 'image/jpeg').split(';')[0].trim().toLowerCase()
          const contentLengthHeader = res.headers['content-length']
          const contentLengthValue = Array.isArray(contentLengthHeader) ? contentLengthHeader[0] : contentLengthHeader
          const declared = parseInt(String(contentLengthValue || ''), 10)
          if (Number.isFinite(declared) && declared > MAX_REMOTE_IMAGE_BYTES) {
            onFailure?.('image_too_large')
            res.destroy()
            request?.destroy()
            return finishDownload(null)
          }
          const chunks: Buffer[] = []
          let received = 0
          res.on('data', (c: Buffer) => {
            received += c.length
            if (received > MAX_REMOTE_IMAGE_BYTES) {
              onFailure?.('image_too_large')
              try { if (request) request.destroy() } catch { /* non-critical: request may already be closed */ }
              return finishDownload(null)
            }
            chunks.push(c)
          })
          res.on('end', async () => {
            const buf = Buffer.concat(chunks)
            if (!buf.length || buf.length > MAX_REMOTE_IMAGE_BYTES) return finishDownload(null)
            try {
              const dataUrl = `data:${type || 'image/jpeg'};base64,${buf.toString('base64')}`
              const actual = await validateImageContent(dataUrl)
              finishDownload(dataUrl.replace(/^data:[^;]+;/, `data:${actual.mime};`))
            } catch (error) { onFailure?.(error instanceof Error && error.message === 'image_unsupported_format' ? 'image_unsupported_format' : 'image_invalid'); finishDownload(null) }
          })
          res.on('error', () => finishDownload(null))
        })
        request.on('error', () => finishDownload(null))
      } catch {
        finishDownload(null)
      }
    })()
  })
}

// 只依据权威精确表或已校验模型池判断视觉能力，禁止按模型名称猜测。
function isVisionModel(provider: string, modelId: string): boolean {
  if (getVerifiedModelCapabilities(provider, modelId).includes('vision')) return true
  try {
    const { config } = loadCapabilityConfigSync()
    const pool = config.providers[provider as keyof typeof config.providers]
    return !!pool?.models.find(model => model.id === modelId)?.capabilities.includes('vision')
  } catch {
    return false
  }
}

export = {
  buildModelThinkingArgs,
  requestChatCompletions, freezeChatRoute, getChatFailureMetadata, normalizeMessagesForProvider, buildResponsesInput, extractResponsesText,
  requestOpenAIResponsesWithSearch,
  buildFallbackConfig, getFallbackSteps,
  callGetImage, callGetFile, callGetRecord, callGetForwardMsg, sendForwardMsg, getGroupMemberInfo, getGroupInfo,
  readImageAsBase64, extractImageFileFromElements, downloadImageAsBase64,
  isVisionModel, recordTokenUsage, flushTokenUsage,
}
