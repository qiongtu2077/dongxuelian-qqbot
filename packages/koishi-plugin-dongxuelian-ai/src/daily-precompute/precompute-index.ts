/**
 * MODULE: S3 日报预计算轻量索引。
 * 职责: 将群消息写入 daily-precompute/index，并维护最小 coverage。
 * 边界: 不调用 AI，不执行分片摘要。
 */
const path = require('path') as typeof import('path')
const { todayCst } = require('../core/utils') as typeof import('../core/utils')
const { appendJsonlEvent, ensureDir } = require('../resource-common/files') as typeof import('../resource-common/files')
const { appendReportRecord } = require('./report-records') as typeof import('./report-records')
const { PRECOMPUTE_ROOT, INDEX_ROOT, COVERAGE_ROOT, getPrecomputeIndexFile, getPrecomputeCoverageFile, readPrecomputeIndex } =
  require('./precompute-status') as typeof import('./precompute-status')
const { tryUpdatePrecomputeCoverageIncrementally, updatePrecomputeCoverage } = require('./daily-coverage') as typeof import('./daily-coverage')
type PrecomputeRecord = import('./report-records').ReportRecord

// 追加时可以省略时间，由入口补齐；其余内容沿用原始记录的字段契约。
type PrecomputeIndexInput = Omit<import('./report-records').ReportRecordInput, 'timestamp'> & {
  date?: string
  channelKey: string
  timestamp?: number
}

// --- 事件记录 --- //

// 返回预计算事件日志文件路径。
function precomputeEventFile(date = new Date()): string {
  const stamp = date.toISOString().slice(0, 10)
  return path.join(PRECOMPUTE_ROOT, `events-${stamp}.jsonl`)
}

// 写入 S3 事件。
function writePrecomputeEvent(event: string, data: Record<string, unknown> = {}): void {
  ensureDir(PRECOMPUTE_ROOT)
  appendJsonlEvent(precomputeEventFile(), { event, ...data })
}

// --- 追加消息 --- //

// 先持久化原始记录，再更新对应频道的预计算覆盖率。
function appendPrecomputeIndex(input: PrecomputeIndexInput): PrecomputeRecord | null {
  const channelKey = String(input.channelKey || '')
  const text = String(input.text || '')
  const media = Array.isArray(input.media) ? input.media.slice(0, 8) : []
  if (!channelKey || (!text && !media.length)) return null
  const timestamp = Number(input.timestamp || Date.now())
  const date = String(input.date || todayCst(new Date(timestamp)))
  const record = appendReportRecord(date, channelKey, {
    messageId: input.messageId,
    ...(input.replyToId !== undefined ? { replyToId: input.replyToId } : {}),
    timestamp,
    userId: String(input.userId || ''),
    userName: String(input.userName || ''),
    text,
    media,
  })
  tryUpdatePrecomputeCoverageIncrementally(date, channelKey) || updatePrecomputeCoverage(date, channelKey)
  writePrecomputeEvent('precompute_index_appended', { date, channelKey, messageId: record.messageId, hasMedia: media.length > 0 })
  return record
}

export = {
  PRECOMPUTE_ROOT,
  INDEX_ROOT,
  COVERAGE_ROOT,
  precomputeEventFile,
  writePrecomputeEvent,
  getPrecomputeIndexFile,
  getPrecomputeCoverageFile,
  appendPrecomputeIndex,
  readPrecomputeIndex,
  updatePrecomputeCoverage,
}
