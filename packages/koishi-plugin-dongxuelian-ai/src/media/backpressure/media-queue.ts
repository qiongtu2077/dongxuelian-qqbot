/**
 * MODULE: S6 媒体背压队列。
 * 职责: 管理图片/文件/语音媒体任务的入队、去重、队列上限和状态汇总。
 * 边界: 不下载、不解析、不调用视觉或文件分析模型。
 */
const fs = require('fs') as typeof import('fs')
const path = require('path') as typeof import('path')
const crypto = require('crypto') as typeof import('crypto')
import { createTaskSummaryCache, findDiagnosticTaskFiles, indexTaskFileAliases } from '../../resource-common/task-summary-cache'
import { traceEvent } from '../../diagnostics/message-trace/context'
import { observeMedia } from '../../diagnostics/message-trace/runtime'
const { DATA_DIR } = require('../../core/constants') as typeof import('../../core/constants')
const {
  appendJsonlEvent,
  ensureDir,
  listJsonFiles,
  isProcessAlive,
  nowIso,
  readJsonFile,
  removePath,
  sanitizeId,
  writeJsonAtomic,
} = require('../../resource-common/files') as typeof import('../../resource-common/files')
const { redactSensitiveText } = require('../../core/redactor') as typeof import('../../core/redactor')
const { readRandomImageAuthorization } = require('../image/image-random-demand') as typeof import('../image/image-random-demand')

interface MediaTaskInput {
  kind: 'media_image_cache' | 'media_image_analysis' | 'media_file_analysis' | 'media_voice_transcription' | string
  channelKey: string
  messageId: string
  url?: string
  fileId?: string | null
  priority?: number
  ttlMs?: number
  expiresAt?: string
  payload?: Record<string, unknown>
}

interface MediaTask {
  id: string
  kind: string
  channelKey: string
  messageId: string
  urlHash: string
  url: string
  fileId: string | null
  createdAt: string
  expiresAt: string
  priority: number
  status: string
  payload: Record<string, unknown>
  claimedBy?: string
  claimedPid?: number
  claimedAt?: string
  updatedAt?: string
  finishedAt?: string
  deferredReason?: string
  deferredUntil?: string
  notBefore?: string
  error?: string
  finishReason?: 'queue_limit' | 'processing_failed' | 'restart_interrupted' | 'legacy_unknown'
  result?: Record<string, unknown>
}

interface MediaQueueKindStatus {
  kind: MediaQueueKind
  queueTotal: number
  readyCount: number
  deferredCount: number
  runningCount: number
  queueLimit: number
  doneCount: number
  cacheReusableCount: number
}

type MediaQueueKind = 'image' | 'image_cache' | 'file' | 'voice'
type ImageDemandSource = 'explicit-image' | 'random-image' | 'history-tool'

interface ImageAnalysisDemand {
  version: 1
  source: ImageDemandSource
  question: string
  force: boolean
  randomAuthorization?: { token: string; expiresAt: number }
}

interface ImageAnalysisPayloadOptions {
  source: ImageDemandSource
  question?: string
  force?: boolean
  userId?: string
  conversationKey?: string
  randomAuthorization?: unknown
}

interface MediaDiagnosticFields {
  id: string
  kind: string
  status: string
  createdAt: string
  updatedAt: string
  finishedAt: string
  finishReason: 'queue_limit' | 'processing_failed' | 'restart_interrupted' | 'legacy_unknown'
}

type MediaDiagnosticSummary = MediaDiagnosticFields & { hasError: boolean }

interface MediaDiagnosticTask extends MediaDiagnosticFields {
  error: string
  claimedBy: string
}

type EnqueueMediaTaskResult =
  | MediaTask
  | { reused: true; cache: unknown; urlHash: string }
  | { reused: false; existing: MediaTask; urlHash: string }

interface PendingMediaProbeCacheEntry {
  queueStamp: string
  nextScanAtMs: number
}

interface MediaRetentionControl {
  enabled?: unknown
  backupPath?: unknown
}

interface MediaRetentionResult {
  enabled: boolean
  archivedDone: number
  archivedDropped: number
  deletedArchiveDirs: number
  backupPath: string
}

const MEDIA_ROOT = path.join(DATA_DIR, 'media-backpressure')
const MEDIA_QUEUE_ROOT = path.join(MEDIA_ROOT, 'queue')
const MEDIA_RUNNING_ROOT = path.join(MEDIA_ROOT, 'running')
const MEDIA_DONE_ROOT = path.join(MEDIA_ROOT, 'done')
const MEDIA_DROPPED_ROOT = path.join(MEDIA_ROOT, 'dropped')
const MAX_MEDIA_TASK_BYTES = 2 * 1024 * 1024
const MEDIA_ARCHIVE_ROOT = path.join(MEDIA_ROOT, 'archive')
const MEDIA_RETENTION_CONTROL_FILE = path.join(MEDIA_ROOT, 'retention-control.json')
const MEDIA_CACHE_INDEX_FILE = path.join(MEDIA_ROOT, 'cache-index.json')
const MAX_IMAGE_QUEUE = Number(process.env.MEDIA_BACKPRESSURE_IMAGE_MAX || 120)
const MAX_IMAGE_CACHE_QUEUE = Number(process.env.MEDIA_BACKPRESSURE_IMAGE_CACHE_MAX || 120)
const MAX_FILE_QUEUE = Number(process.env.MEDIA_BACKPRESSURE_FILE_MAX || 60)
const MAX_VOICE_QUEUE = Number(process.env.MEDIA_BACKPRESSURE_VOICE_MAX || 80)
const DEFAULT_MEDIA_TTL_MS = Number(process.env.MEDIA_BACKPRESSURE_TTL_MS || 2 * 60 * 60 * 1000)
const MEDIA_EXPIRED_CLEANUP_INTERVAL_MS = Math.max(10000, Math.min(10 * 60 * 1000, Number(process.env.MEDIA_EXPIRED_CLEANUP_INTERVAL_MS || 60000)))
let lastExpiredMediaCleanupAt = 0
const MEDIA_RETENTION_INTERVAL_MS = Math.max(10 * 60 * 1000, Math.min(24 * 60 * 60 * 1000, Number(process.env.MEDIA_RETENTION_INTERVAL_MS || 60 * 60 * 1000)))
const MEDIA_FINISHED_RETENTION_MS = Math.max(1, Number(process.env.MEDIA_FINISHED_RETENTION_DAYS || 14)) * 24 * 60 * 60 * 1000
const MEDIA_ARCHIVE_RETENTION_MS = Math.max(1, Number(process.env.MEDIA_ARCHIVE_RETENTION_DAYS || 30)) * 24 * 60 * 60 * 1000
const MEDIA_DONE_MAX_ENTRIES = Math.max(100, Math.min(20000, Number(process.env.MEDIA_DONE_MAX_ENTRIES || 2000)))
const MEDIA_DROPPED_MAX_ENTRIES = Math.max(100, Math.min(20000, Number(process.env.MEDIA_DROPPED_MAX_ENTRIES || 2000)))
const MEDIA_RETENTION_BATCH_SIZE = Math.max(10, Math.min(1000, Number(process.env.MEDIA_RETENTION_BATCH_SIZE || 200)))
let lastFinishedMediaCleanupAt = 0
const DEFAULT_MEDIA_REQUEUE_DELAY_MS = Math.max(5000, Math.min(5 * 60 * 1000, Number(process.env.MEDIA_BACKPRESSURE_REQUEUE_DELAY_MS || 15000)))
const MEDIA_CACHE_INDEX_MAX_ENTRIES = Math.max(1, Math.min(20000, Number(process.env.MEDIA_BACKPRESSURE_CACHE_INDEX_MAX_ENTRIES || 500)))
const pendingMediaProbeCache = new Map<string, PendingMediaProbeCacheEntry>()

// 返回当天 S6 事件日志路径。
function mediaEventFile(date = new Date()): string {
  const stamp = date.toISOString().slice(0, 10)
  return path.join(MEDIA_ROOT, `events-${stamp}.jsonl`)
}

// 初始化 S6 目录。
function ensureMediaDirs(): void {
  for (const dir of [
    MEDIA_ROOT,
    MEDIA_QUEUE_ROOT,
    path.join(MEDIA_QUEUE_ROOT, 'image'),
    path.join(MEDIA_QUEUE_ROOT, 'image_cache'),
    path.join(MEDIA_QUEUE_ROOT, 'file'),
    path.join(MEDIA_QUEUE_ROOT, 'voice'),
    MEDIA_RUNNING_ROOT,
    MEDIA_DONE_ROOT,
    MEDIA_DROPPED_ROOT,
    MEDIA_ARCHIVE_ROOT,
  ]) ensureDir(dir)
}

// 写入 S6 事件。
function writeMediaEvent(event: string, data: Record<string, unknown> = {}): void {
  appendJsonlEvent(mediaEventFile(), { event, ...data })
  observeMedia(event, data.kind, data.taskId)
}

// 在媒体任务 JSON 边界验证队列 DTO，避免宽泛对象进入队列状态机。
function parseMediaTask(value: unknown): MediaTask | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const task = value as Partial<MediaTask>
  if (
    typeof task.id !== 'string' || !task.id
    || typeof task.kind !== 'string' || !task.kind
    || typeof task.channelKey !== 'string'
    || typeof task.messageId !== 'string'
    || typeof task.urlHash !== 'string'
    || typeof task.url !== 'string'
    || (typeof task.fileId !== 'string' && task.fileId !== null)
    || typeof task.createdAt !== 'string'
    || typeof task.expiresAt !== 'string'
    || typeof task.priority !== 'number' || !Number.isFinite(task.priority)
    || typeof task.status !== 'string'
    || (task.claimedPid !== undefined && (!Number.isInteger(task.claimedPid) || task.claimedPid <= 0))
    || !task.payload || typeof task.payload !== 'object' || Array.isArray(task.payload)
  ) return null
  return task as MediaTask
}

// --- 图片按需来源与去重 --- //

// 仅接受新入口登记的图片需求；旧任务的用户和会话信息不构成识图许可。
function getImageAnalysisDemand(payload: unknown): ImageAnalysisDemand | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null
  const demand = (payload as Record<string, unknown>).imageDemand
  if (!demand || typeof demand !== 'object' || Array.isArray(demand)) return null
  const value = demand as Record<string, unknown>
  if (value.version !== 1 || !['explicit-image', 'random-image', 'history-tool'].includes(String(value.source))) return null
  if (typeof value.question !== 'string' || typeof value.force !== 'boolean') return null
  const randomAuthorization = readRandomImageAuthorization(value.randomAuthorization)
  if (value.source === 'random-image' && !randomAuthorization) return null
  return { version: 1, source: value.source as ImageDemandSource, question: value.question.trim(), force: value.force, ...(value.source === 'random-image' && randomAuthorization ? { randomAuthorization } : {}) }
}

// 为获准参与回复的内部入口构造持久化识图需求，保留本轮问题及原图用途。
function buildImageAnalysisPayload(options: ImageAnalysisPayloadOptions): Record<string, unknown> {
  const randomAuthorization = readRandomImageAuthorization(options.randomAuthorization)
  if (options.source === 'random-image' && !randomAuthorization) throw new Error('random image analysis authorization is missing')
  const imageDemand: ImageAnalysisDemand = {
    version: 1,
    source: options.source,
    question: String(options.question || '').trim(),
    force: options.force === true,
    ...(options.source === 'random-image' && randomAuthorization ? { randomAuthorization } : {}),
  }
  if (!getImageAnalysisDemand({ imageDemand })) throw new Error('invalid image analysis demand source')
  return { imageDemand, userId: String(options.userId || ''), conversationKey: String(options.conversationKey || '') }
}

// 图片按频道、原消息与问题用途去重；缓存和旧任务不会吞掉新的有效模型需求。
function createMediaHash(input: MediaTaskInput): string {
  const hash = crypto.createHash('sha256')
  hash.update(String(input.kind || ''))
  hash.update('\n')
  if (input.kind === 'media_image_cache' || input.kind === 'media_image_analysis') {
    const demand = getImageAnalysisDemand(input.payload)
    hash.update(JSON.stringify([String(input.channelKey || ''), String(input.messageId || ''), demand ? [demand.question, demand.force, demand.randomAuthorization?.token || ''] : 'cache-only']))
    return hash.digest('hex')
  }
  hash.update(String(input.url || input.fileId || input.messageId || ''))
  return hash.digest('hex')
}

// 返回媒体类型目录。
function mediaKindDir(kind: string): string {
  if (kind === 'media_image_cache') return path.join(MEDIA_QUEUE_ROOT, 'image_cache')
  if (/voice/i.test(kind)) return path.join(MEDIA_QUEUE_ROOT, 'voice')
  if (/file/i.test(kind)) return path.join(MEDIA_QUEUE_ROOT, 'file')
  return path.join(MEDIA_QUEUE_ROOT, 'image')
}

// 将原图缓存与三类媒体分析分别映射到资源中心队列键。
function mediaKindKey(kind: string): MediaQueueKind {
  if (kind === 'media_image_cache') return 'image_cache'
  if (/voice/i.test(kind)) return 'voice'
  if (/file/i.test(kind)) return 'file'
  return 'image'
}

// 返回媒体队列键对应的既有容量上限。
function mediaQueueLimit(kind: MediaQueueKind): number {
  if (kind === 'image_cache') return MAX_IMAGE_CACHE_QUEUE
  if (kind === 'voice') return MAX_VOICE_QUEUE
  if (kind === 'file') return MAX_FILE_QUEUE
  return MAX_IMAGE_QUEUE
}

// 返回指定 kind 需要观测的队列目录，用于轻量判断队列是否发生过变化。
function getMediaQueueWatchDirs(kind = ''): string[] {
  if (kind) return [mediaKindDir(kind)]
  return [
    path.join(MEDIA_QUEUE_ROOT, 'image'),
    path.join(MEDIA_QUEUE_ROOT, 'image_cache'),
    path.join(MEDIA_QUEUE_ROOT, 'file'),
    path.join(MEDIA_QUEUE_ROOT, 'voice'),
  ]
}

// 返回指定 kind 对应的 pending 队列目录；空 kind 退回整个 queue root。
function getMediaQueueScanRoot(kind = ''): string {
  return kind ? mediaKindDir(kind) : MEDIA_QUEUE_ROOT
}

// 生成轻量队列目录戳；目录未变化时不必重复全盘扫 deferred pending。
function getMediaQueueStamp(kind = ''): string {
  return getMediaQueueWatchDirs(kind)
    .map(dir => {
      try {
        const stat = fs.statSync(dir)
        return `${dir}:${Number(stat.mtimeMs || 0)}`
      } catch {
        return `${dir}:missing`
      }
    })
    .join('|')
}

// pending probe cache key；空 kind 代表全量媒体队列。
function getPendingMediaProbeCacheKey(kind = ''): string {
  return kind ? String(kind) : '*'
}

// 读取 deferred 冷却期的轻量短路缓存；目录没变且还没到期时可直接返回空。
function shouldShortCircuitPendingMediaScan(kind = '', now = Date.now()): boolean {
  const key = getPendingMediaProbeCacheKey(kind)
  const cached = pendingMediaProbeCache.get(key)
  if (!cached) return false
  if (!(cached.nextScanAtMs > now)) {
    pendingMediaProbeCache.delete(key)
    return false
  }
  if (cached.queueStamp !== getMediaQueueStamp(kind)) {
    pendingMediaProbeCache.delete(key)
    return false
  }
  return true
}

// 写入 deferred 冷却期的短路缓存，避免 worker 在冷却窗口内重复空扫目录。
function rememberPendingMediaProbe(kind = '', nextScanAtMs = 0): void {
  const key = getPendingMediaProbeCacheKey(kind)
  if (!(nextScanAtMs > Date.now())) {
    pendingMediaProbeCache.delete(key)
    return
  }
  pendingMediaProbeCache.set(key, {
    queueStamp: getMediaQueueStamp(kind),
    nextScanAtMs,
  })
}

// 本进程发生队列写操作后，清掉轻量缓存；跨进程变更仍由目录戳兜底失效。
function invalidatePendingMediaProbeCache(): void {
  pendingMediaProbeCache.clear()
}

// 读取 cache-index。
function readCacheIndex(): Record<string, unknown> {
  return readJsonFile<Record<string, unknown>>(MEDIA_CACHE_INDEX_FILE, {}) || {}
}

// 写 cache-index。
function writeCacheIndex(index: Record<string, unknown>): void {
  writeJsonAtomic(MEDIA_CACHE_INDEX_FILE, index)
}

// 只保留最近使用的媒体缓存索引，避免前门整文件读取无限增长。
function trimCacheIndex(index: Record<string, unknown>): Record<string, unknown> {
  const entries = Object.entries(index || {})
  if (entries.length <= MEDIA_CACHE_INDEX_MAX_ENTRIES) return index
  entries.sort((a, b) => {
    const aUpdated = String((a[1] as Record<string, unknown>)?.updatedAt || '')
    const bUpdated = String((b[1] as Record<string, unknown>)?.updatedAt || '')
    return bUpdated.localeCompare(aUpdated)
  })
  return Object.fromEntries(entries.slice(0, MEDIA_CACHE_INDEX_MAX_ENTRIES))
}

// 清理过期 pending 媒体任务。
function cleanupExpiredMediaTasks(kind = ''): number {
  ensureMediaDirs()
  const now = Date.now()
  let removed = 0
  for (const file of listJsonFiles(getMediaQueueScanRoot(kind), { recursive: true, maxFiles: 20000 })) {
    const task = parseMediaTask(readJsonFile<unknown>(file, null))
    if (!task) continue
    const expiresAt = Date.parse(String(task.expiresAt || ''))
    if (Number.isFinite(expiresAt) && expiresAt < now) {
      removePath(file)
      removed++
      invalidatePendingMediaProbeCache()
      writeMediaEvent('media_task_expired', { taskId: task.id, kind: task.kind })
    }
  }
  return removed
}

// 低频清理过期媒体任务，供 supervisor 在 worker claim 之前独立维护队列。
function cleanupExpiredMediaTasksThrottled(kind = '', now = Date.now()): number {
  if (now - lastExpiredMediaCleanupAt < MEDIA_EXPIRED_CLEANUP_INTERVAL_MS) return 0
  lastExpiredMediaCleanupAt = now
  return cleanupExpiredMediaTasks(kind)
}

// 读取媒体保留控制文件；只有外部备份路径存在时才允许归档或删除历史。
function readMediaRetentionControl(): { enabled: boolean; backupPath: string } {
  const control = readJsonFile<MediaRetentionControl>(MEDIA_RETENTION_CONTROL_FILE, null)
  const rawBackupPath = String(control?.backupPath || '').trim()
  const backupPath = rawBackupPath ? path.resolve(rawBackupPath) : ''
  return {
    enabled: control?.enabled === true
      && path.isAbsolute(rawBackupPath)
      && backupPath !== path.parse(backupPath).root
      && fs.existsSync(backupPath),
    backupPath,
  }
}

// 返回媒体历史任务的稳定时间戳，供按年龄和数量挑选最旧记录。
function getFinishedMediaTaskTimestamp(task: MediaTask): number {
  const value = Date.parse(String(task.finishedAt || task.updatedAt || task.createdAt || ''))
  return Number.isFinite(value) ? value : 0
}

// 将一个 done/dropped 目录中超龄或超量的最旧记录分批移入观察归档区。
function archiveFinishedMediaTasks(root: string, status: 'done' | 'dropped', maxEntries: number, now: number): number {
  const tasks = listJsonFiles(root, { maxFiles: 20000 })
    .map(file => ({ file, task: parseMediaTask(readJsonFile<unknown>(file, null)) }))
    .filter((item): item is { file: string; task: MediaTask } => !!item.task)
    .sort((a, b) => getFinishedMediaTaskTimestamp(a.task) - getFinishedMediaTaskTimestamp(b.task))
  const overflowCount = Math.max(0, tasks.length - maxEntries)
  const cutoff = now - MEDIA_FINISHED_RETENTION_MS
  const candidates = tasks.filter((item, index) => index < overflowCount || getFinishedMediaTaskTimestamp(item.task) < cutoff)
    .slice(0, MEDIA_RETENTION_BATCH_SIZE)
  let archived = 0
  for (const item of candidates) {
    const day = new Date(now).toISOString().slice(0, 10)
    const targetDir = path.join(MEDIA_ARCHIVE_ROOT, day, status)
    ensureDir(targetDir)
    try {
      fs.renameSync(item.file, path.join(targetDir, path.basename(item.file)))
      archived += 1
    } catch {
      /* A later maintenance pass retries files that could not be moved atomically. */
    }
  }
  return archived
}

// 删除已超过二阶段保留期的日期归档目录；外部备份门禁由调用方统一保证。
function cleanupOldMediaArchiveDirs(now: number): number {
  let removed = 0
  let entries: import('fs').Dirent[] = []
  try { entries = fs.readdirSync(MEDIA_ARCHIVE_ROOT, { withFileTypes: true }) } catch { return 0 }
  const cutoff = now - MEDIA_ARCHIVE_RETENTION_MS
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^\d{4}-\d{2}-\d{2}$/.test(entry.name)) continue
    const dayEnd = Date.parse(`${entry.name}T00:00:00.000Z`) + 24 * 60 * 60 * 1000
    if (!Number.isFinite(dayEnd) || dayEnd > cutoff) continue
    if (removePath(path.join(MEDIA_ARCHIVE_ROOT, entry.name))) removed += 1
  }
  return removed
}

// 执行一次受备份门禁保护的媒体历史保留维护。
function cleanupFinishedMediaTasks(now = Date.now()): MediaRetentionResult {
  ensureMediaDirs()
  const control = readMediaRetentionControl()
  if (!control.enabled) return { enabled: false, archivedDone: 0, archivedDropped: 0, deletedArchiveDirs: 0, backupPath: control.backupPath }
  const archivedDone = archiveFinishedMediaTasks(MEDIA_DONE_ROOT, 'done', MEDIA_DONE_MAX_ENTRIES, now)
  const archivedDropped = archiveFinishedMediaTasks(MEDIA_DROPPED_ROOT, 'dropped', MEDIA_DROPPED_MAX_ENTRIES, now)
  const deletedArchiveDirs = cleanupOldMediaArchiveDirs(now)
  if (archivedDone || archivedDropped || deletedArchiveDirs) {
    writeMediaEvent('media_retention_completed', { archivedDone, archivedDropped, deletedArchiveDirs, backupPath: control.backupPath })
  }
  return { enabled: true, archivedDone, archivedDropped, deletedArchiveDirs, backupPath: control.backupPath }
}

// 低频执行媒体历史保留，避免 supervisor 每轮扫描大量 finished 文件。
function cleanupFinishedMediaTasksThrottled(now = Date.now()): MediaRetentionResult {
  if (now - lastFinishedMediaCleanupAt < MEDIA_RETENTION_INTERVAL_MS) {
    const control = readMediaRetentionControl()
    return { enabled: control.enabled, archivedDone: 0, archivedDropped: 0, deletedArchiveDirs: 0, backupPath: control.backupPath }
  }
  lastFinishedMediaCleanupAt = now
  return cleanupFinishedMediaTasks(now)
}

// 判断同 hash 任务是否已经存在于 active 队列。
// 已完成结果复用统一走 cache-index；前门不再为 done 历史全盘扫描背锅。
function findExistingMediaTask(hash: string, kind = ''): MediaTask | null {
  const files = [
    ...listJsonFiles(getMediaQueueScanRoot(kind), { recursive: true, maxFiles: 20000 }),
    ...listJsonFiles(MEDIA_RUNNING_ROOT, { maxFiles: 20000 }),
  ]
  for (const file of files) {
    const task = parseMediaTask(readJsonFile<unknown>(file, null))
    if (task && task.urlHash === hash) return task
  }
  return null
}

// 检查同一原图是否已有新入口登记的有效需求，避免旧缓存任务覆盖真实 pending 状态。
function hasImageAnalysisDemand(channelKey: string, messageId: string, excludeTaskId = ''): boolean {
  const files = [
    ...listJsonFiles(mediaKindDir('media_image_analysis'), { maxFiles: 20000 }),
    ...listJsonFiles(MEDIA_RUNNING_ROOT, { maxFiles: 20000 }),
  ]
  return files.some(file => {
    const task = readMediaTaskFile(file)
    return !!task && task.id !== excludeTaskId && task.kind === 'media_image_analysis' && task.channelKey === channelKey && task.messageId === messageId
      && Date.parse(task.expiresAt) > Date.now() && !!getImageAnalysisDemand(task.payload)
  })
}

// 读取媒体任务文件，非法任务返回 null。
function readMediaTaskFile(file: string): MediaTask | null {
  return parseMediaTask(readJsonFile<unknown>(file, null, MAX_MEDIA_TASK_BYTES))
}

// 判断 pending 媒体任务是否仍处于冷却窗口。
function isMediaTaskDeferred(task: MediaTask | null | undefined, now = Date.now()): boolean {
  const deferredUntil = Date.parse(String(task?.deferredUntil || task?.notBefore || ''))
  return Number.isFinite(deferredUntil) && deferredUntil > now
}

// 列出 pending 媒体任务，按优先级和创建时间排序。
function listPendingMediaTasks(kind = '', limit = 500): MediaTask[] {
  ensureMediaDirs()
  if (shouldShortCircuitPendingMediaScan(kind)) return []
  cleanupExpiredMediaTasks(kind)
  const now = Date.now()
  let earliestNextScanAtMs = 0
  const tasks = listJsonFiles(getMediaQueueScanRoot(kind), { recursive: true, maxFiles: Math.max(1, Math.min(20000, Number(limit || 500))) })
    .map(readMediaTaskFile)
    .filter((task): task is MediaTask => task !== null && (!kind || task.kind === kind))
    .filter(task => {
      const deferredUntil = Date.parse(String(task.deferredUntil || task.notBefore || ''))
      if (!Number.isFinite(deferredUntil) || deferredUntil <= now) return true
      const expiresAt = Date.parse(String(task.expiresAt || ''))
      const candidateNextScanAtMs = Number.isFinite(expiresAt)
        ? Math.min(deferredUntil, expiresAt)
        : deferredUntil
      if (!(earliestNextScanAtMs > 0) || candidateNextScanAtMs < earliestNextScanAtMs) {
        earliestNextScanAtMs = candidateNextScanAtMs
      }
      return false
    })
  tasks.sort((a, b) => Number(a.priority || 80) - Number(b.priority || 80) || String(a.createdAt || '').localeCompare(String(b.createdAt || '')))
  const readyTasks = tasks.slice(0, limit)
  if (readyTasks.length > 0) {
    rememberPendingMediaProbe(kind, 0)
  } else {
    rememberPendingMediaProbe(kind, earliestNextScanAtMs)
  }
  return readyTasks
}

// 返回 running/done/dropped 媒体任务文件路径。
function getFlatMediaTaskFile(root: string, taskId: string): string {
  return path.join(root, `${sanitizeId(taskId)}.json`)
}

// 原子领取一个媒体任务，rename 成功才算被当前 worker 抢到。
function claimNextMediaTask(workerName = 'media-worker', kind = ''): MediaTask | null {
  ensureMediaDirs()
  const tasks = listPendingMediaTasks(kind, 1000)
  for (const task of tasks) {
    const src = path.join(mediaKindDir(task.kind), `${sanitizeId(task.id)}.json`)
    const dst = getFlatMediaTaskFile(MEDIA_RUNNING_ROOT, task.id)
    try {
      fs.renameSync(src, dst)
    } catch {
      continue
    }
    invalidatePendingMediaProbeCache()
    const next: MediaTask = {
      ...task,
      status: 'running',
      claimedBy: workerName,
      claimedPid: process.pid,
      claimedAt: nowIso(),
      updatedAt: nowIso(),
      deferredUntil: '',
      notBefore: '',
    }
    writeJsonAtomic(dst, next)
    writeMediaEvent('media_task_claimed', { taskId: next.id, kind: next.kind, workerName })
    return next
  }
  return null
}

// 将已领取但暂不能执行的媒体任务放回 pending。
function requeueMediaTask(task: MediaTask, reason = 'resource_defer', delayMs = DEFAULT_MEDIA_REQUEUE_DELAY_MS): MediaTask {
  ensureMediaDirs()
  const src = getFlatMediaTaskFile(MEDIA_RUNNING_ROOT, task.id)
  const dst = path.join(mediaKindDir(task.kind), `${sanitizeId(task.id)}.json`)
  const deferMs = Math.max(1000, Number.isFinite(Number(delayMs)) ? Number(delayMs) : DEFAULT_MEDIA_REQUEUE_DELAY_MS)
  const deferredUntil = new Date(Date.now() + deferMs).toISOString()
  const next: MediaTask = {
    ...task,
    status: 'pending',
    updatedAt: nowIso(),
    deferredReason: reason,
    deferredUntil,
    notBefore: deferredUntil,
    claimedBy: '',
    claimedPid: undefined,
    claimedAt: '',
  }
  try {
    fs.renameSync(src, dst)
  } catch {
    removePath(src)
  }
  writeJsonAtomic(dst, next)
  invalidatePendingMediaProbeCache()
  writeMediaEvent('media_task_requeued', { taskId: next.id, kind: next.kind, reason, deferredUntil })
  return next
}

// 将媒体任务标记为完成，并按 urlHash 写入轻量 cache-index。
function completeMediaTask(task: MediaTask, result: Record<string, unknown> = {}): MediaTask {
  ensureMediaDirs()
  const src = getFlatMediaTaskFile(MEDIA_RUNNING_ROOT, task.id)
  const dst = getFlatMediaTaskFile(MEDIA_DONE_ROOT, task.id)
  const next: MediaTask = { ...task, status: 'done', finishedAt: nowIso(), updatedAt: nowIso(), result }
  try {
    fs.renameSync(src, dst)
  } catch {
    removePath(src)
  }
  writeJsonAtomic(dst, next)
  invalidatePendingMediaProbeCache()
  // 失败、旧任务转缓存及空结果均不能成为以后有效需求的完成缓存。
  const imageTask = task.kind === 'media_image_cache' || task.kind === 'media_image_analysis'
  if (task.urlHash && (!imageTask || result.ok === true)) {
    const index = readCacheIndex()
    index[task.urlHash] = { taskId: task.id, kind: task.kind, channelKey: task.channelKey, messageId: task.messageId, updatedAt: next.updatedAt, expiresAt: task.expiresAt, result }
    writeCacheIndex(trimCacheIndex(index))
  }
  writeMediaEvent('media_task_done', { taskId: next.id, kind: next.kind, hasResult: Object.keys(result || {}).length > 0 })
  return next
}

// 将媒体任务标记为失败，文件进入 dropped 区便于 Dashboard 追踪。
function failMediaTask(task: MediaTask, error: unknown, reason = 'failed'): MediaTask {
  ensureMediaDirs()
  const src = getFlatMediaTaskFile(MEDIA_RUNNING_ROOT, task.id)
  const dst = getFlatMediaTaskFile(MEDIA_DROPPED_ROOT, task.id)
  const message = redactSensitiveText(error instanceof Error ? error.message : String(error || reason))
  const next: MediaTask = {
    ...task,
    status: 'failed',
    finishedAt: nowIso(),
    updatedAt: nowIso(),
    finishReason: 'processing_failed',
    error: message,
  }
  try {
    fs.renameSync(src, dst)
  } catch {
    removePath(src)
  }
  writeJsonAtomic(dst, next)
  invalidatePendingMediaProbeCache()
  writeMediaEvent('media_task_failed', { taskId: next.id, kind: next.kind, reason, error: message })
  return next
}

interface DiscardInterruptedMediaTasksResult {
  discarded: number
  invalidFilesRemoved: number
  failed: number
}

// 读取指定正在运行的媒体任务，供监督器核对进程归属与运行时间。
function getRunningMediaTask(taskId: string): MediaTask | null {
  return readMediaTaskFile(getFlatMediaTaskFile(MEDIA_RUNNING_ROOT, taskId))
}

// 只结束有明确领取 PID 且进程已死亡的媒体任务，保留完整失败诊断。
function recoverDeadMediaTasks(): number {
  let recovered = 0
  for (const file of listJsonFiles(MEDIA_RUNNING_ROOT, { maxFiles: 20000 })) {
    const task = readMediaTaskFile(file)
    if (!task?.claimedPid || isProcessAlive(task.claimedPid)) continue
    const current = readMediaTaskFile(file)
    if (!current || current.id !== task.id || current.claimedPid !== task.claimedPid) continue
    const target = getFlatMediaTaskFile(MEDIA_DROPPED_ROOT, task.id)
    try { fs.renameSync(file, target) } catch (error) {
      // 另一监督器已完成状态迁移时，不重复写入终态。
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
      throw error
    }
    const finishedAt = nowIso()
    const error = `媒体处理进程已退出，任务未完成（PID ${task.claimedPid}）`
    writeJsonAtomic(target, { ...current, status: 'failed', finishReason: 'processing_failed', finishedAt, updatedAt: finishedAt, error })
    recovered++
    writeMediaEvent('media_task_failed', { taskId: task.id, kind: task.kind, claimedPid: task.claimedPid, reason: 'worker_exited', error })
  }
  return recovered
}

// Bot 启动时把 S6 running 任务移入 dropped，pending 队列保持不变。
function discardInterruptedMediaTasks(reason = 'restart_discarded'): DiscardInterruptedMediaTasksResult {
  ensureMediaDirs()
  const result: DiscardInterruptedMediaTasksResult = { discarded: 0, invalidFilesRemoved: 0, failed: 0 }
  for (const file of listJsonFiles(MEDIA_RUNNING_ROOT, { maxFiles: 20000 })) {
    const task = readMediaTaskFile(file)
    if (!task) {
      if (removePath(file)) result.invalidFilesRemoved++
      continue
    }
    const targetFile = getFlatMediaTaskFile(MEDIA_DROPPED_ROOT, task.id)
    if (fs.existsSync(targetFile)) {
      if (removePath(file)) {
        result.discarded++
        writeMediaEvent('media_task_discarded_on_startup', { taskId: task.id, kind: task.kind, reason, duplicateTerminalCopy: true })
      } else {
        result.failed++
      }
      continue
    }
    try {
      fs.renameSync(file, targetFile)
      const next: MediaTask = {
        ...task,
        status: 'cancelled',
        finishedAt: nowIso(),
        updatedAt: nowIso(),
        finishReason: 'restart_interrupted',
        error: redactSensitiveText(reason),
      }
      writeJsonAtomic(targetFile, next)
      result.discarded++
      writeMediaEvent('media_task_discarded_on_startup', { taskId: task.id, kind: task.kind, reason })
    } catch {
      result.failed++
    }
  }
  invalidatePendingMediaProbeCache()
  return result
}

// 队列超限时丢弃低优先级旧任务。
function enforceMediaQueueLimit(kind: string): number {
  const dir = mediaKindDir(kind)
  const max = mediaQueueLimit(mediaKindKey(kind))
  const files = listJsonFiles(dir, { maxFiles: Math.max(1, max + 1) })
  if (files.length <= max) return 0
  const tasks = listJsonFiles(dir, { maxFiles: 20000 })
    .map(file => ({ file, task: parseMediaTask(readJsonFile<unknown>(file, null)) }))
    .filter((item): item is { file: string; task: MediaTask } => Boolean(item.task))
  if (tasks.length <= max) return 0
  tasks.sort((a, b) => Number(b.task.priority || 80) - Number(a.task.priority || 80) || String(a.task.createdAt || '').localeCompare(String(b.task.createdAt || '')))
  const drop = tasks.slice(0, tasks.length - max)
  for (const item of drop) {
    const dst = path.join(MEDIA_DROPPED_ROOT, path.basename(item.file))
    try { fs.renameSync(item.file, dst) } catch { removePath(item.file) }
    const finishedAt = nowIso()
    writeJsonAtomic(dst, {
      ...item.task,
      status: 'cancelled',
      updatedAt: finishedAt,
      finishedAt,
      finishReason: 'queue_limit',
    })
    writeMediaEvent('media_task_dropped', { taskId: item.task.id, kind: item.task.kind, reason: 'queue_limit' })
  }
  return drop.length
}

// 创建媒体任务；已有缓存或 pending/running 时不会重复入队。
function enqueueMediaTask(input: MediaTaskInput): EnqueueMediaTaskResult {
  ensureMediaDirs()
  cleanupExpiredMediaTasks(input.kind)
  const hash = createMediaHash(input)
  const cacheIndex = readCacheIndex()
  const cached = cacheIndex[hash] as Record<string, unknown> | undefined
  const isImageTask = input.kind === 'media_image_cache' || input.kind === 'media_image_analysis'
  const cachedResult = cached?.result as Record<string, unknown> | undefined
  const reusable = cached && (!isImageTask || (cachedResult?.ok === true && Date.parse(String(cached.expiresAt || '')) > Date.now()))
  if (reusable) {
    traceEvent('media.cache', {target:input.kind})
    writeMediaEvent('media_cache_reused', { kind: input.kind, channelKey: input.channelKey, messageId: input.messageId, urlHash: hash })
    return { reused: true, cache: cacheIndex[hash], urlHash: hash }
  }
  const existing = findExistingMediaTask(hash, input.kind)
  if (existing) {
    traceEvent('media.task',{taskId:existing.id, target:existing.kind,reason:'deduplicated'})
    writeMediaEvent('media_task_deduped', { taskId: existing.id, kind: existing.kind, urlHash: hash })
    return { reused: false, existing, urlHash: hash }
  }
  const now = Date.now()
  const task: MediaTask = {
    id: `${sanitizeId(input.kind)}-${now}-${sanitizeId(input.messageId)}-${hash.slice(0, 8)}`,
    kind: input.kind,
    channelKey: String(input.channelKey || ''),
    messageId: String(input.messageId || ''),
    urlHash: hash,
    url: String(input.url || ''),
    fileId: input.fileId || null,
    createdAt: nowIso(),
    expiresAt: input.expiresAt || new Date(now + Math.max(1, Number(input.ttlMs || DEFAULT_MEDIA_TTL_MS))).toISOString(),
    priority: Number.isFinite(Number(input.priority)) ? Number(input.priority) : input.kind === 'media_image_cache' ? 95 : 80,
    status: 'pending',
    payload: input.payload || {},
  }
  writeJsonAtomic(path.join(mediaKindDir(input.kind), `${task.id}.json`), task)
  invalidatePendingMediaProbeCache()
  const dropped = enforceMediaQueueLimit(input.kind)
  traceEvent('media.task',{taskId:task.id,target:task.kind})
  writeMediaEvent('media_task_created', { taskId: task.id, kind: task.kind, channelKey: task.channelKey, messageId: task.messageId, dropped })
  return task
}

// --- 资源中心媒体诊断与状态汇总 --- //

// 读取仍保留的媒体任务，并忽略损坏或历史残缺文件。
function listStoredMediaTasks(root: string): MediaTask[] {
  return listJsonFiles(root, { maxFiles: 20000 })
    .map(readMediaTaskFile)
    .filter((task): task is MediaTask => task !== null)
}

// 归一媒体未完成记录的结束原因；旧记录无法判断时明确归入历史未知。
function normalizeMediaFinishReason(task: MediaTask): MediaDiagnosticTask['finishReason'] {
  if (task.finishReason === 'queue_limit') return 'queue_limit'
  if (task.finishReason === 'processing_failed') return 'processing_failed'
  if (task.finishReason === 'restart_interrupted') return 'restart_interrupted'
  return 'legacy_unknown'
}

// 提取控制台列表和状态汇总需要的字段。
function summarizeUnfinishedMediaTask(task: MediaTask): MediaDiagnosticFields {
  return {
    id: task.id,
    kind: task.kind,
    status: task.status,
    createdAt: task.createdAt,
    updatedAt: String(task.updatedAt || ''),
    finishedAt: String(task.finishedAt || task.updatedAt || task.createdAt || ''),
    finishReason: normalizeMediaFinishReason(task),
  }
}

// 只在详情读取时提供已脱敏的报错正文。
function describeUnfinishedMediaTask(task: MediaTask): MediaDiagnosticTask {
  return {
    ...summarizeUnfinishedMediaTask(task),
    error: redactSensitiveText(String(task.error || '')),
    claimedBy: String(task.claimedBy || ''),
  }
}

// 保留已有同步诊断调用。
function listUnfinishedMediaTasksForDiagnostics(): MediaDiagnosticTask[] {
  ensureMediaDirs()
  return listStoredMediaTasks(MEDIA_DROPPED_ROOT).map(describeUnfinishedMediaTask)
}

const unfinishedMediaDirectory = { path: MEDIA_DROPPED_ROOT }
const readUnfinishedMediaFiles = createTaskSummaryCache([unfinishedMediaDirectory], MAX_MEDIA_TASK_BYTES, record => {
  const task = parseMediaTask(record)
  return task && { ...summarizeUnfinishedMediaTask(task), hasError: !!String(task.error || '') }
})
let unfinishedMediaFiles: Awaited<ReturnType<typeof readUnfinishedMediaFiles>> | undefined
let unfinishedMediaSummaries: readonly MediaDiagnosticSummary[] = []
let unfinishedMediaAliases = new Map<string, Set<string>>()

// 诊断列表与状态汇总共享未完成记录的轻量快照。
async function listUnfinishedMediaSummaries(): Promise<readonly MediaDiagnosticSummary[]> {
  const files = await readUnfinishedMediaFiles()
  if (files !== unfinishedMediaFiles) {
    unfinishedMediaSummaries = files.map(({ value }) => value)
    unfinishedMediaAliases = indexTaskFileAliases(files)
    unfinishedMediaFiles = files
  }
  return unfinishedMediaSummaries
}

// 按完整媒体编号读取未完成记录，同名路径仍须核对正文身份。
function readUnfinishedMediaDiagnosticDetails(id: string): MediaDiagnosticTask[] {
  const target = getFlatMediaTaskFile(MEDIA_DROPPED_ROOT, id)
  const files = findDiagnosticTaskFiles(unfinishedMediaDirectory, target, unfinishedMediaAliases.get(id))
  const candidates: MediaDiagnosticTask[] = []
  for (const file of files) {
    if (!fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) continue
    const task = readMediaTaskFile(file)
    if (task?.id === id) candidates.push(describeUnfinishedMediaTask(task))
  }
  return candidates
}

// 旧未执行任务转为缓存；历史上已经真实分析完成的记录保留原来的分析分类。
function mediaTaskStatusKind(task: MediaTask): MediaQueueKind {
  if (task.kind === 'media_image_analysis' && (task.result?.mode === 'image_cache'
    || (['pending', 'running'].includes(task.status) && !getImageAnalysisDemand(task.payload)))) return 'image_cache'
  return mediaKindKey(task.kind)
}

// 将旧无来源分析归为缓存，真实新需求仍保留独立的图片分析统计。
function buildMediaQueueKindStatus(
  kind: MediaQueueKind,
  pending: MediaTask[],
  running: MediaTask[],
  doneCount: number,
  cacheValues: Record<string, unknown>[],
  now = Date.now(),
): MediaQueueKindStatus {
  const pendingForKind = pending.filter(task => mediaTaskStatusKind(task) === kind)
  const deferredCount = pendingForKind.filter(task => isMediaTaskDeferred(task, now)).length
  return {
    kind,
    queueTotal: pendingForKind.length,
    readyCount: pendingForKind.length - deferredCount,
    deferredCount,
    runningCount: running.filter(task => mediaTaskStatusKind(task) === kind).length,
    queueLimit: mediaQueueLimit(kind),
    doneCount,
    cacheReusableCount: cacheValues.filter(item => {
      const storedKind = String(item?.kind || '')
      const result = item.result as Record<string, unknown> | undefined
      return !!storedKind && (result?.mode === 'image_cache' ? 'image_cache' : mediaKindKey(storedKind)) === kind
    }).length,
  }
}

// 只返回资源中心判断运行数量和诊断详情需要的媒体任务字段。
function sanitizeRunningMediaTask(task: MediaTask): Record<string, unknown> {
  return {
    id: task.id,
    kind: mediaTaskStatusKind(task) === 'image_cache' ? 'media_image_cache' : task.kind,
    status: task.status,
    claimedBy: String(task.claimedBy || ''),
    claimedAt: String(task.claimedAt || ''),
    updatedAt: String(task.updatedAt || ''),
  }
}

interface MediaHistoryCounts {
  doneByKind: Record<MediaQueueKind, number>
  droppedCount: number
  unfinishedByReason: Record<MediaDiagnosticFields['finishReason'], number>
  lastQueueLimitAt: string
}

// 根据保留中的终态记录计算分类数量和最近触顶时刻。
function summarizeMediaHistory(doneKinds: readonly MediaQueueKind[], unfinished: readonly MediaDiagnosticFields[]): MediaHistoryCounts {
  const doneByKind = { image: 0, image_cache: 0, file: 0, voice: 0 }
  const unfinishedByReason = { queue_limit: 0, processing_failed: 0, restart_interrupted: 0, legacy_unknown: 0 }
  let lastQueueLimitAt = ''
  for (const kind of doneKinds) doneByKind[kind]++
  for (const { finishReason, finishedAt } of unfinished) {
    unfinishedByReason[finishReason]++
    if (finishReason === 'queue_limit' && finishedAt.localeCompare(lastQueueLimitAt) > 0) lastQueueLimitAt = finishedAt
  }
  return { doneByKind, droppedCount: unfinished.length, unfinishedByReason, lastQueueLimitAt }
}

const readDoneMediaKinds = createTaskSummaryCache([{ path: MEDIA_DONE_ROOT }], MAX_MEDIA_TASK_BYTES, record => {
  const task = parseMediaTask(record)
  return task && mediaTaskStatusKind(task)
})
let mediaHistoryCache: {
  done: Awaited<ReturnType<typeof readDoneMediaKinds>>
  unfinished: readonly MediaDiagnosticSummary[]
  counts: MediaHistoryCounts
} | undefined

// 汇总终态数量以及按本次请求时刻计算的活动队列与缓存状态。
function buildMediaBackpressureStatus(history: MediaHistoryCounts): Record<string, unknown> {
  const pending = listJsonFiles(MEDIA_QUEUE_ROOT, { recursive: true, maxFiles: 20000 })
    .map(readMediaTaskFile)
    .filter((task): task is MediaTask => task !== null)
  const running = listStoredMediaTasks(MEDIA_RUNNING_ROOT)
  const cacheIndex = readCacheIndex()
  const cacheValues = Object.values(cacheIndex)
    .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object' && !Array.isArray(item))
    .filter(item => !['media_image_cache', 'media_image_analysis'].includes(String(item.kind || '')) || Date.parse(String(item.expiresAt || '')) > Date.now())
  const queues = {
    image: buildMediaQueueKindStatus('image', pending, running, history.doneByKind.image, cacheValues),
    imageCache: buildMediaQueueKindStatus('image_cache', pending, running, history.doneByKind.image_cache, cacheValues),
    file: buildMediaQueueKindStatus('file', pending, running, history.doneByKind.file, cacheValues),
    voice: buildMediaQueueKindStatus('voice', pending, running, history.doneByKind.voice, cacheValues),
  }
  return {
    imagePending: queues.image.queueTotal,
    imageCachePending: queues.imageCache.queueTotal,
    filePending: queues.file.queueTotal,
    voicePending: queues.voice.queueTotal,
    running: running.map(sanitizeRunningMediaTask),
    doneCount: Object.values(history.doneByKind).reduce((sum, count) => sum + count, 0),
    droppedCount: history.droppedCount,
    cacheIndexSize: cacheValues.length,
    queues,
    unfinishedByReason: { ...history.unfinishedByReason },
    lastQueueLimitAt: history.lastQueueLimitAt,
  }
}

// 供需要同步队列状态的内部调用使用。
function getMediaBackpressureStatus(): Record<string, unknown> {
  ensureMediaDirs()
  const doneKinds = listStoredMediaTasks(MEDIA_DONE_ROOT).map(mediaTaskStatusKind)
  const unfinished = listStoredMediaTasks(MEDIA_DROPPED_ROOT).map(summarizeUnfinishedMediaTask)
  return buildMediaBackpressureStatus(summarizeMediaHistory(doneKinds, unfinished))
}

// 控制台只重新解析发生变化的终态文件。
async function readMediaBackpressureStatus(): Promise<Record<string, unknown>> {
  const [done, unfinished] = await Promise.all([readDoneMediaKinds(), listUnfinishedMediaSummaries()])
  if (mediaHistoryCache?.done !== done || mediaHistoryCache.unfinished !== unfinished) {
    mediaHistoryCache = { done, unfinished, counts: summarizeMediaHistory(done.map(({ value }) => value), unfinished) }
  }
  return buildMediaBackpressureStatus(mediaHistoryCache.counts)
}

export = {
  MEDIA_ROOT,
  MEDIA_QUEUE_ROOT,
  MEDIA_CACHE_INDEX_FILE,
  MEDIA_ARCHIVE_ROOT,
  MEDIA_RETENTION_CONTROL_FILE,
  ensureMediaDirs,
  writeMediaEvent,
  createMediaHash,
  getImageAnalysisDemand,
  buildImageAnalysisPayload,
  hasImageAnalysisDemand,
  readCacheIndex,
  writeCacheIndex,
  cleanupExpiredMediaTasks,
  cleanupExpiredMediaTasksThrottled,
  cleanupFinishedMediaTasks,
  cleanupFinishedMediaTasksThrottled,
  enqueueMediaTask,
  listPendingMediaTasks,
  claimNextMediaTask,
  requeueMediaTask,
  getRunningMediaTask,
  recoverDeadMediaTasks,
  completeMediaTask,
  failMediaTask,
  discardInterruptedMediaTasks,
  listUnfinishedMediaTasksForDiagnostics,
  listUnfinishedMediaSummaries,
  readUnfinishedMediaDiagnosticDetails,
  getMediaBackpressureStatus,
  readMediaBackpressureStatus,
  isMediaTaskDeferred,
  _test: {
    parseMediaTask,
  },
}
