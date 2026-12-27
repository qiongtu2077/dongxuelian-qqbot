/**
 * MODULE: 文件追问取证桥接。
 * 职责: 判断 chat 工具流是否已有文件证据；缺证据时补一次 analyze_file，并格式化终止性失败证据。
 * 边界: 不读取文件历史、不选择 active file、不发送消息、不保存 conversation。
 */
const analyzeFileTool = require('../agent/tools/analyze-file') as typeof import('../agent/tools/analyze-file')

// 文件归属和活跃窗口由状态模块维护，此处只引用它的类型，不引入运行时依赖。
type BuildFollowupState = typeof import('../media/file/file-followup-state').buildFileFollowupState
type FileFollowupState = Awaited<ReturnType<BuildFollowupState>>
type FileFollowupContext = NonNullable<Parameters<BuildFollowupState>[2]>

interface ToolCallLike {
  id?: string
  function?: {
    name?: string
  }
}

interface ToolResultLike {
  tool_call_id?: string
  content?: unknown
}

// --- 调用与结果匹配 --- //

// 判断模型本轮是否明确调用了文件分析。
function toolCallsIncludeAnalyzeFile(toolCalls: ToolCallLike[] = []): boolean {
  return Array.isArray(toolCalls) && toolCalls.some(tc => tc?.function?.name === 'analyze_file')
}

// 识别可以直接交付的文件读取失败或澄清提示。
function isTerminalFileEvidence(text: string = ''): boolean {
  const evidence = String(text || '').trim()
  if (!evidence) return false
  if (/---文件内容开始---|\[用户上传文件:/.test(evidence)) return false
  return /媒体分析队列|稍后再读取|找到\d+个文件|下载失败|已过期|无法提取内容|文件解析失败|找不到|没有收到|没有可用|文件被跳过|无法确定当前会话/.test(evidence)
}

// 区分文件工具返回的有效内容与无关的工具回执。
function isFileEvidence(text: string = ''): boolean {
  const content = String(text || '')
  return /---文件内容开始---|\[用户上传文件:|\[文件解析失败:/.test(content) || isTerminalFileEvidence(content)
}

// 缺少调用清单时保留旧消息的识别规则，空集合表示本轮没有匹配调用。
function getAnalyzeFileToolCallIds(toolCalls: ToolCallLike[] = []): Set<string> | null {
  if (!Array.isArray(toolCalls) || !toolCalls.length) return null
  const ids = new Set<string>()
  for (const call of toolCalls) {
    if (call?.function?.name === 'analyze_file' && call.id) ids.add(String(call.id))
  }
  return ids
}

// 有完整调用清单时按调用编号关联结果。
function isAnalyzeFileResult(item: ToolResultLike, analyzeFileCallIds: Set<string> | null): boolean {
  if (!analyzeFileCallIds) return true
  const resultCallId = String(item?.tool_call_id || '').trim()
  return !!resultCallId && analyzeFileCallIds.has(resultCallId)
}

// 格式化候选文件和失败提示，隐藏内部消息编号。
function formatTerminalFileEvidence(evidence: string = ''): string {
  const text = String(evidence || '').trim()
  if (!text) return ''
  const matchedCount = text.match(/^找到(\d+)个文件[:：]/)
  if (matchedCount) {
    const names = Array.from(text.matchAll(/-\s*([^\n\r[\(]+?)(?:\s*\[|\s*\(|\r?\n|$)/g))
      .map(match => String(match[1] || '').trim())
      .filter(Boolean)
      .slice(0, 5)
    const suffix = names.length ? `：${names.join('、')}` : ''
    return `我找到 ${matchedCount[1]} 个可能相关的文件${suffix}。你再说一下要看哪一个文件名，我就按那个继续。`
  }
  return text
    .replace(/\s*messageId:\s*\S+/g, '')
    .replace(/请根据用户意图选择正确的文件，传入 messageId 再次调用。?/g, '请再说一下要看哪一个文件。')
    .slice(0, 1000)
}

// 旧调用方仅需布尔结果，与正文提取共用同一套筛选规则。
function toolResultsIncludeFileEvidence(results: ToolResultLike[] = [], toolCalls: ToolCallLike[] = []): boolean {
  return !!selectFileEvidenceResult(results, toolCalls)
}

// 按工具返回顺序选取首条属于本轮文件分析的证据。
function selectFileEvidenceResult(results: ToolResultLike[] = [], toolCalls: ToolCallLike[] = []): string {
  if (!Array.isArray(results) || !results.length) return ''
  const analyzeFileCallIds = getAnalyzeFileToolCallIds(toolCalls)
  for (const result of results) {
    if (!isAnalyzeFileResult(result, analyzeFileCallIds)) continue
    const content = String(result?.content || '')
    if (isFileEvidence(content)) return content
  }
  return ''
}

// --- 追问补读与回复 --- //

// 没有主动读取或已有证据时，仅对状态模块选中的文件补读一次。
async function resolveUnguardedFileFollowup(state: FileFollowupState = {}, context: FileFollowupContext = {}): Promise<string | null> {
  if (!state.shouldVerify) return null
  if (state.usedAnalyzeFile || state.hasFileEvidence) return null
  const targetFile = state.targetFile
  const messageId = targetFile && targetFile.messageId ? String(targetFile.messageId) : ''
  const toolContext = messageId
    ? { ...context, activeFileMessageId: messageId, activeFileName: targetFile?.fileName || '' }
    : context
  return analyzeFileTool.execute(messageId ? { messageId } : {}, toolContext)
}

// 失败提示可以直接返回，成功内容仍由模型结合问题作答。保留旧入口的可选参数。
function buildFileEvidenceReply(fileEvidence: string = '', _targetFile: FileFollowupState['targetFile'] = null): string {
  const evidence = String(fileEvidence || '').trim()
  return isTerminalFileEvidence(evidence) ? formatTerminalFileEvidence(evidence) : ''
}

export = {
  toolCallsIncludeAnalyzeFile,
  toolResultsIncludeFileEvidence,
  selectFileEvidenceResult,
  resolveUnguardedFileFollowup,
  buildFileEvidenceReply,
  isTerminalFileEvidence,
  formatTerminalFileEvidence,
}
