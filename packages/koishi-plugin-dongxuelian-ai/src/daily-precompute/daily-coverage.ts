/**
 * MODULE: S3 coverage 维护。
 * 职责: 读取和刷新日报预计算覆盖率。
 * 边界: 不规划任务，不生成摘要。
 */
const fs = require('fs') as typeof import('fs')
const path = require('path') as typeof import('path')
const files = require('../resource-common/files') as typeof import('../resource-common/files')
const { getPrecomputeCoverageFile, getPrecomputeSlotDir, readPrecomputeIndex } = require('./precompute-status') as typeof import('./precompute-status')

interface DailySlotLike extends Record<string, unknown> {
  slotId?: unknown
  failed?: unknown
  coveredMessageIds?: unknown
}

interface CoverageSnapshotLike extends Record<string, unknown> {
  date?: unknown
  channelKey?: unknown
  totalMessages?: unknown
  coveredMessages?: unknown
  coverageRate?: unknown
  failedSlots?: unknown
  updatedAt?: unknown
  slotStamp?: unknown
}

// --- 读取与增量更新 --- //

// 读取当前 coverage 快照；缺失或损坏时返回 null。
function readPrecomputeCoverage(date: string, channelKey: string): CoverageSnapshotLike | null {
  return files.readJsonFile<CoverageSnapshotLike>(getPrecomputeCoverageFile(date, channelKey), null)
}

// 生成当前 slot 面的轻量目录戳；slot 未变化时可复用现有 covered 口径。
function getPrecomputeSlotStamp(date: string, channelKey: string): string {
  const slotsDir = getPrecomputeSlotDir(date, channelKey)
  try {
    const stat = fs.statSync(slotsDir)
    return `${slotsDir}:${Number(stat.mtimeMs || 0)}`
  } catch {
    return `${slotsDir}:missing`
  }
}

// 当 slot 面未变化时，直接在旧 coverage 上增量更新 totalMessages，避免每条消息全量重算。
function tryUpdatePrecomputeCoverageIncrementally(date: string, channelKey: string): Record<string, unknown> | null {
  const current = readPrecomputeCoverage(date, channelKey)
  if (!current) return null
  const slotStamp = getPrecomputeSlotStamp(date, channelKey)
  if (String(current.slotStamp || '') !== slotStamp) return null
  const totalMessages = Math.max(0, Number(current.totalMessages || 0) + 1)
  const coveredMessages = Math.max(0, Math.min(totalMessages, Number(current.coveredMessages || 0)))
  const next = {
    ...current,
    date,
    channelKey,
    totalMessages,
    coveredMessages,
    coverageRate: totalMessages > 0 ? Number((coveredMessages / totalMessages).toFixed(3)) : 0,
    updatedAt: new Date().toISOString(),
    slotStamp,
  }
  files.writeJsonAtomic(getPrecomputeCoverageFile(date, channelKey), next)
  return next
}

// --- 完整重算 --- //

// 从 slots 反推已覆盖消息数；避免 coverage 与 slot 文件失配。
function countCoveredMessagesFromSlots(date: string, channelKey: string): { covered: number; failedSlots: string[] } {
  const slotsDir = getPrecomputeSlotDir(date, channelKey)
  const ids = new Set<string>()
  const failedSlots: string[] = []
  for (const file of files.listJsonFiles(slotsDir, { maxFiles: 20000 })) {
    const slot = files.readJsonFile<DailySlotLike>(file, null)
    if (!slot) continue
    if (slot.failed) failedSlots.push(String(slot.slotId || path.basename(file)))
    const covered = Array.isArray(slot.coveredMessageIds) ? slot.coveredMessageIds : []
    for (const id of covered) ids.add(String(id))
  }
  return { covered: ids.size, failedSlots }
}

// 更新 coverage 文件。
function updatePrecomputeCoverage(date: string, channelKey: string): Record<string, unknown> {
  const index = readPrecomputeIndex(date, channelKey)
  const covered = countCoveredMessagesFromSlots(date, channelKey)
  const totalMessages = index.length
  const coveredMessages = Math.min(totalMessages, covered.covered)
  const slotStamp = getPrecomputeSlotStamp(date, channelKey)
  const coverage = {
    date,
    channelKey,
    totalMessages,
    coveredMessages,
    coverageRate: totalMessages > 0 ? Number((coveredMessages / totalMessages).toFixed(3)) : 0,
    failedSlots: covered.failedSlots,
    updatedAt: new Date().toISOString(),
    slotStamp,
  }
  files.writeJsonAtomic(getPrecomputeCoverageFile(date, channelKey), coverage)
  return coverage
}

// 读取指定频道的覆盖率，缺失时从索引和分片重算。
function readDailyCoverage(date: string, channelKey: string): Record<string, unknown> {
  return readPrecomputeCoverage(date, channelKey) || updatePrecomputeCoverage(date, channelKey)
}

export = {
  readDailyCoverage,
  updatePrecomputeCoverage,
  tryUpdatePrecomputeCoverageIncrementally,
}
