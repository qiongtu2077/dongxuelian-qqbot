/**
 * MODULE: S3 日报预计算状态。
 * 职责: 读取日报预计算 coverage、slot 和事件摘要，供 Dashboard 与日报触发阶段使用。
 * 边界: 不生成 AI 摘要，不执行分片 worker。
 */
const fs = require('fs') as typeof import('fs')
const path = require('path') as typeof import('path')
const { DATA_DIR } = require('../core/constants') as typeof import('../core/constants')
const { listJsonFiles, readJsonFile, readRecentJsonlEvents, sanitizeId } = require('../resource-common/files') as typeof import('../resource-common/files')
type PrecomputeRecord = import('./report-records').ReportRecord

const PRECOMPUTE_ROOT = path.join(DATA_DIR, 'daily-precompute')
const INDEX_ROOT = path.join(PRECOMPUTE_ROOT, 'index')
const COVERAGE_ROOT = path.join(PRECOMPUTE_ROOT, 'coverage')
const SLOTS_ROOT = path.join(PRECOMPUTE_ROOT, 'slots')
const FINAL_INPUT_ROOT = path.join(PRECOMPUTE_ROOT, 'final-input')

interface CoverageItemLike extends Record<string, unknown> {
  file?: string
  updatedAt?: string
}

type DailyFinalInputLike = Record<string, unknown>

// --- 按自然日和频道定位预计算数据 --- //

// 返回频道索引文件路径。
function getPrecomputeIndexFile(date: string, channelKey: string): string {
  return path.join(INDEX_ROOT, sanitizeId(date), `${sanitizeId(channelKey)}.jsonl`)
}

// 返回频道覆盖率文件路径。
function getPrecomputeCoverageFile(date: string, channelKey: string): string {
  return path.join(COVERAGE_ROOT, sanitizeId(date), `${sanitizeId(channelKey)}.json`)
}

// 生成分片目录路径，追加和汇总使用同一个目录。
function getPrecomputeSlotDir(date: string, channelKey: string): string {
  return path.join(SLOTS_ROOT, sanitizeId(date), sanitizeId(channelKey))
}

// 返回 final-input 文件路径，保持和写入阶段同一套安全标识规则。
function getDailyFinalInputFile(date: string, channelKey: string): string {
  return path.join(FINAL_INPUT_ROOT, sanitizeId(date), `${sanitizeId(channelKey)}.json`)
}

// --- 只读索引和状态摘要 --- //

// 读取既有统计索引；回复字段存在时只接受来源提供的非空字符串。
function parsePrecomputeRecord(line: string): PrecomputeRecord | null {
  try {
    const value = JSON.parse(line) as unknown
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null
    const record = value as Record<string, unknown>
    if (record.replyToId !== undefined && (typeof record.replyToId !== 'string' || !record.replyToId.trim())) return null
    return {
      ...record,
      messageId: String(record.messageId || ''),
      timestamp: Number(record.timestamp || 0),
      userId: String(record.userId || ''),
      userName: String(record.userName || ''),
      text: String(record.text || ''),
      media: Array.isArray(record.media) ? record.media.filter(item => item && typeof item === 'object' && !Array.isArray(item)) as Array<Record<string, unknown>> : [],
    }
  } catch {
    return null
  }
}

// 读取频道索引记录。
function readPrecomputeIndex(date: string, channelKey: string, limit = 20000): PrecomputeRecord[] {
  const file = getPrecomputeIndexFile(date, channelKey)
  let raw = ''
  try {
    raw = fs.readFileSync(file, 'utf8')
  } catch {
    return []
  }
  const lines = raw.split(/\r?\n/).filter(Boolean).slice(-Math.max(1, Math.min(50000, Number(limit || 20000))))
  return lines.map(parsePrecomputeRecord).filter((item): item is PrecomputeRecord => Boolean(item))
}

// 列出预计算覆盖率文件，用于资源中心展示。
function listDailyCoverage(limit = 80): CoverageItemLike[] {
  const files = listJsonFiles(COVERAGE_ROOT, { recursive: true, maxFiles: Math.max(1, Math.min(1000, Number(limit || 80))) })
  const items: CoverageItemLike[] = []
  for (const file of files) {
    const data = readJsonFile<Record<string, unknown>>(file, null)
    if (!data) continue
    items.push({ ...data, file })
  }
  items.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
  return items.slice(0, limit)
}

// 读取指定日期和频道的 final-input。
function readDailyFinalInput(date: string, channelKey: string): DailyFinalInputLike | null {
  return readJsonFile<DailyFinalInputLike>(getDailyFinalInputFile(date, channelKey), null)
}

// 统计 slot 文件数量，便于 Dashboard 快速判断预计算是否在产出。
function getPrecomputeSummary(): Record<string, unknown> {
  const coverage = listDailyCoverage(200)
  const indexCount = listJsonFiles(INDEX_ROOT, { recursive: true, maxFiles: 20000 }).length
  const slotCount = listJsonFiles(SLOTS_ROOT, { recursive: true, maxFiles: 20000 }).length
  return {
    coverage,
    coverageCount: coverage.length,
    indexCount,
    slotCount,
    events: readRecentJsonlEvents(PRECOMPUTE_ROOT, 'events-', 40),
  }
}

export = {
  PRECOMPUTE_ROOT,
  INDEX_ROOT,
  COVERAGE_ROOT,
  SLOTS_ROOT,
  FINAL_INPUT_ROOT,
  getPrecomputeIndexFile,
  getPrecomputeCoverageFile,
  getPrecomputeSlotDir,
  getDailyFinalInputFile,
  readPrecomputeIndex,
  listDailyCoverage,
  readDailyFinalInput,
  getPrecomputeSummary,
}
