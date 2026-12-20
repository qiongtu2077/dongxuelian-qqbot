/**
 * MODULE: 消息追踪的分段文件与偏移索引。
 * 边界: 单机器人写入，多控制台只读，仅读取清单已发布的字节，禁止按传入的消息编号拼接路径。
 * 状态: 每个索引只保存最新记录的位置，正文仅在追加、重建或读取当前页时暂存。
 */
import { open, readFile, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import type { TraceRecord, TraceStatus } from './types'

interface Part { file: string; bytes: number }
export interface TraceSummary extends Pick<TraceRecord, 'channelId' | 'direct' | 'senderId' | 'senderName' | 'messageTypes' | 'trigger' | 'firstConfirmedAt'> {
  taskIds?: string[]
  reasons?: string[]
  signals?: Pick<TraceRecord['events'][number], 'code' | 'at' | 'reason' | 'target' | 'model' | 'provider' | 'purpose' | 'requestId' | 'fallback'>[]
}
export interface TraceLocation {
  summary?: TraceSummary
  id: string
  at: number
  updatedAt: number
  status: TraceStatus
  reason: string
  part: Part
  offset: number
  length: number
}
export interface DailyCounts {
  day: string
  anonymous: number
  exceptions: Partial<Record<TraceStatus, number>>
}
interface TraceManifest {
  parts: Part[]
  daily: DailyCounts[]
  incomplete: boolean
  dropped: number
  removed: number
}
export interface TraceIndex {
  meta: TraceManifest
  rows: Map<string, TraceLocation>
  dirty: Set<Part>
  obsolete: string[]
  bytes: number
  expires: number
}
const PART_NAME = /^part-[0-9a-f]{24}\.jsonl$/
const MANIFEST = 'manifest.json'
interface PartCache { bytes: number; modified: number; positions: TraceLocation[] }
// 仅保留最近一次控制台查询的分段位置，不持有正文。写方每次启动单独从磁盘重建。
let readerCache = new Map<string, PartCache>()
const MAX_CACHED_LOCATIONS = 30_000
let published: { dir:string; version:string; index:TraceIndex } | undefined
let reading: { dir:string; version:string; promise:Promise<TraceIndex> } | undefined

// ---- 已提交的记录与索引 ----

/** 只接受本模块生成的相对文件名，清单损坏时拒绝覆盖已有数据。 */
async function loadManifest(dir: string): Promise<TraceManifest> {
  let raw: string
  try {
    raw = await readFile(join(dir, MANIFEST), 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    // Windows 将非目录下的文件查询也报告为 ENOENT。只有全新目录才表示空历史。
    try {
      if ((await readdir(dir)).some(file => PART_NAME.test(file))) throw new Error('trace_manifest_missing')
    } catch (readError) {
      if ((readError as NodeJS.ErrnoException).code !== 'ENOENT') throw readError
    }
    return { parts: [], daily: [], incomplete: false, dropped: 0, removed: 0 }
  }
  const meta: TraceManifest = JSON.parse(raw)
  if (!meta.parts.every(p => PART_NAME.test(p.file) && Number.isSafeInteger(p.bytes) && p.bytes > 0)
    || !Array.isArray(meta.daily)) throw new Error('trace_manifest_invalid')
  return meta
}

/** 保留时间较新的快照，同一毫秒的多个快照以最后提交的为准。 */
function indexLocation(index: TraceIndex, location: TraceLocation): void {
  const previous = index.rows.get(location.id)
  if (previous && previous.updatedAt > location.updatedAt) {
    index.dirty.add(location.part)
    return
  }
  if (previous) index.dirty.add(previous.part)
  index.rows.set(location.id, location)
}

/** 从完整记录提取位置和保留策略所需字段，不把事件或预览带入缓存。 */
function locate(row: TraceRecord, part: Part, offset: number, length: number): TraceLocation {
  const { id, at, updatedAt, status, reason } = row
  return { id, at, updatedAt, status, reason, part, offset, length }
}

// 仅查询进程保留筛选和归并所需字段，原始事件、预览与平台消息号不驻留。
function summarize(row: TraceRecord): TraceSummary {
  const { channelId, direct, senderId, senderName, messageTypes, trigger, firstConfirmedAt } = row
  const summary: TraceSummary = { channelId, direct, senderId, senderName, messageTypes, trigger, firstConfirmedAt }
  for (const event of row.events) {
    const { code, at, reason, target, model, provider, purpose, requestId, taskId } = event
    if (taskId) (summary.taskIds ??= []).push(taskId)
    if (reason && reason !== row.reason) (summary.reasons ??= []).push(reason)
    if (code === 'model.failure' || code === 'model.empty' || code === 'model.success' || code === 'model.fallback' ||
        code === 'reply.notice' || code === 'turn.quarantined') {
      (summary.signals ??= []).push({ code, at, reason, target, model, provider, purpose, requestId, fallback:event.fallback })
    }
  }
  return summary
}

/** 按换行符定位完整记录，保留损坏位置两侧的有效行，字节偏移不受中文字符影响。 */
async function scanPart(path: string, index: TraceIndex, part: Part, writer: boolean, positions?: Map<string, TraceLocation>): Promise<boolean> {
  const bytes = await readFile(path)
  const end = Math.min(part.bytes, bytes.length)
  let offset = 0
  let intact = true
  while (offset < end) {
    const newline = bytes.indexOf(10, offset)
    if (newline < 0 || newline >= end) break
    try {
      const row: TraceRecord = JSON.parse(bytes.toString('utf8', offset, newline))
      if (typeof row.id !== 'string' || !Number.isFinite(row.at) || !Number.isFinite(row.updatedAt)
        || typeof row.status !== 'string' || !Array.isArray(row.events)) throw new Error('trace_row_invalid')
      const location = locate(row, part, offset, newline - offset)
      if (!writer) location.summary = summarize(row)
      indexLocation(index, location)
      if (index.rows.get(row.id) === location) positions?.set(row.id, location)
    } catch {
      intact = false
      index.meta.incomplete = true
      index.dirty.add(part)
    }
    offset = newline + 1
  }
  // 多出的字节对读方可能是正在追加的批次。唯一写方启动时才能判定为前次中断。
  if (offset < part.bytes || (writer && bytes.length > part.bytes)) {
    intact = false
    index.meta.incomplete = true
    index.dirty.add(part)
  }
  return intact
}

/** 相同分段的已发布长度、文件长度与修改时间均不变时，翻页仅读取当前页的正文。 */
async function readPartIndex(path: string, index: TraceIndex, part: Part): Promise<PartCache | undefined> {
  const cached = readerCache.get(path)
  const info = await stat(path)
  if (cached && cached.bytes === part.bytes && cached.bytes === info.size && cached.modified === info.mtimeMs) {
    for (const position of cached.positions) indexLocation(index, position)
    return cached
  }
  const positions = new Map<string, TraceLocation>()
  const intact = await scanPart(path, index, part, false, positions)
  if (info.size === part.bytes && intact) return { modified: info.mtimeMs, bytes: info.size, positions: [...positions.values()] }
}

async function unchanged(dir:string, parts:Part[]):Promise<boolean> {
  for (const part of parts) {
    const path=join(dir,part.file)
    const cached=readerCache.get(path)
    if (!cached || cached.bytes!==part.bytes) return false
    try {
      const info=await stat(path)
      if (info.size!==part.bytes || cached.modified!==info.mtimeMs) return false
    } catch { return false }
  }
  return true
}

// 同一清单只重建一次。只读调用方共享位置，独立持有本次缺失标志，写方绝不使用查询缓存。
export async function loadTraceIndex(dir: string, writer = false): Promise<TraceIndex> {
  const meta=await loadManifest(dir)
  if (writer) return buildTraceIndex(dir,meta,true)
  const version=JSON.stringify(meta)
  if (reading?.dir!==dir || reading.version!==version) {
    const promise=readPublishedIndex(dir,meta,version)
    reading={dir,version,promise}
  }
  const request=reading
  try {
    const index=await request.promise
    return {...index,meta:{...index.meta}}
  } finally { if (reading===request) reading=undefined }
}

async function readPublishedIndex(dir:string,meta:TraceManifest,version:string):Promise<TraceIndex> {
  const previous=published
  if (previous?.dir===dir && previous.version===version && await unchanged(dir,meta.parts)) return previous.index
  const index=await buildTraceIndex(dir,meta,false)
  if (index.rows.size<=MAX_CACHED_LOCATIONS && index.meta.parts.length===readerCache.size) published={dir,version,index}
  else published=undefined
  return index
}

async function buildTraceIndex(dir:string,meta:TraceManifest,writer:boolean):Promise<TraceIndex> {
  const index: TraceIndex = { meta, rows: new Map(), dirty: new Set(), obsolete: [], bytes: 0, expires: 0 }
  if (writer) {
    const active = new Set(meta.parts.map(part => part.file))
    index.obsolete = (await readdir(dir)).filter(name => PART_NAME.test(name) && !active.has(name))
    // 孤立分段可能来自未发布的批次；既不当作成功写入，也不作为已发布记录读取。
    if (index.obsolete.length) index.meta.incomplete = true
  }
  const nextCache = new Map<string, PartCache>()
  let locations = 0
  for (const part of meta.parts) {
    index.bytes += part.bytes
    try {
      const path = join(dir, part.file)
      if (writer) await scanPart(path, index, part, true)
      else {
        const cached = await readPartIndex(path, index, part)
        if (cached && locations + cached.positions.length <= MAX_CACHED_LOCATIONS) {
          nextCache.set(path, cached)
          locations += cached.positions.length
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      index.meta.incomplete = true
      index.dirty.add(part)
    }
  }
  if (!writer) readerCache = nextCache
  return index
}

/** 只读取目标记录所占的字节。分段轮转或被截断时明确标记缺失，绝不返回其他记录。 */
export async function readIndexedRows(dir: string, index: TraceIndex, positions: TraceLocation[]): Promise<TraceRecord[]> {
  const items: TraceRecord[] = []
  let current: Part | undefined
  let handle: Awaited<ReturnType<typeof open>> | undefined
  try {
    for (const position of positions) {
      try {
        if (!handle || current !== position.part) {
          await handle?.close()
          handle = undefined
          handle = await open(join(dir, position.part.file), 'r')
          current = position.part
        }
        const buffer = Buffer.alloc(position.length)
        const result = await handle.read(buffer, 0, buffer.length, position.offset)
        const row: TraceRecord = JSON.parse(buffer.toString('utf8'))
        if (result.bytesRead !== buffer.length || row.id !== position.id || row.updatedAt !== position.updatedAt) {
          throw new Error('trace_location_mismatch')
        }
        items.push(row)
      } catch {
        index.meta.incomplete = true
      }
    }
  } finally {
    await handle?.close()
  }
  return items
}

// ---- 批量追加、压缩与发布 ----

/** 每个分段独立命名，替换时旧清单永远不会指向另一份内容。 */
function newPart(): Part {
  return { file: 'part-' + randomBytes(12).toString('hex') + '.jsonl', bytes: 0 }
}

/** 追加前比对物理长度，磁盘上的分段被外部截断时重新加载，避免把新数据关联到错误的偏移。 */
async function appendPart(dir: string, part: Part, text: string): Promise<void> {
  const expected = part.bytes - Buffer.byteLength(text)
  const handle = await open(join(dir, part.file), expected ? 'a' : 'ax', 0o600)
  try {
    if (expected && (await handle.stat()).size !== expected) throw new Error('trace_segment_size_changed')
    await handle.writeFile(text)
  } finally { await handle.close() }
}

/** 在一次异步写入内合并相邻快照，跨分段时切批。清单未提交前读进程看不到新字节。 */
export async function appendTraceRows(dir: string, index: TraceIndex, rows: TraceRecord[], segmentBytes: number): Promise<void> {
  const parts = index.meta.parts
  let part = parts[parts.length - 1]
  let text = ''
  for (const row of rows) {
    const line = JSON.stringify(row)
    const length = Buffer.byteLength(line)
    if (!part || part.bytes + length + 1 > segmentBytes) {
      if (text) await appendPart(dir, part, text)
      part = newPart()
      parts.push(part)
      text = ''
    }
    indexLocation(index, locate(row, part, part.bytes, length))
    part.bytes += length + 1
    index.bytes += length + 1
    text += line + '\n'
  }
  if (text) await appendPart(dir, part, text)
}

/** 重写含过期或旧快照的分段，只复制索引仍引用的完整行，防止较早快照在清理后重新出现。 */
async function compactParts(dir: string, index: TraceIndex): Promise<void> {
  const live = new Map<Part, TraceLocation[]>()
  for (const ref of index.rows.values()) {
    if (!index.dirty.has(ref.part)) continue
    if (!live.has(ref.part)) live.set(ref.part, [])
    live.get(ref.part)!.push(ref)
  }
  const parts: Part[] = []
  for (const part of index.meta.parts) {
    if (!index.dirty.has(part)) {
      parts.push(part)
      continue
    }
    index.obsolete.push(part.file)
    index.bytes -= part.bytes
    const positions = live.get(part)
    if (!positions) continue
    const source = await readFile(join(dir, part.file))
    const next = newPart()
    const output = Buffer.allocUnsafe(positions.reduce((size, ref) => size + ref.length + 1, 0))
    for (const ref of positions) {
      if (source[ref.offset + ref.length] !== 10) throw new Error('trace_segment_truncated')
      source.copy(output, next.bytes, ref.offset, ref.offset + ref.length + 1)
      ref.part = next
      ref.offset = next.bytes
      next.bytes += ref.length + 1
    }
    await writeFile(join(dir, next.file), output, { flag: 'wx', mode: 0o600 })
    index.bytes += next.bytes
    parts.push(next)
  }
  index.meta.parts = parts
  index.dirty.clear()
}

/** 原子发布清单后再删除已替换文件，清理失败时下次启动会回收孤立分段。 */
export async function commitTraceIndex(dir: string, index: TraceIndex, compact: boolean): Promise<void> {
  if (compact && index.dirty.size) await compactParts(dir, index)
  const tmp = join(dir, MANIFEST + '.tmp')
  await writeFile(tmp, JSON.stringify(index.meta), { mode: 0o600 })
  await rename(tmp, join(dir, MANIFEST))
  // 当前批次已经提交，清理旧段失败不应回滚统计或重复计算丢弃条数。
  const retry: string[] = []
  for (const name of index.obsolete) {
    try { await unlink(join(dir, name)) }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') retry.push(name) }
  }
  index.obsolete = retry
}
