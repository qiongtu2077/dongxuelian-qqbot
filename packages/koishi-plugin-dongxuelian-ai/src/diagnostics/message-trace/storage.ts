/**
 * MODULE: 消息追踪的异步有界写入、启动恢复和跨进程分页查询。
 * 边界: 只接收已脱敏的不可变快照；写入异常不影响消息处理，不调用模型、不触碰聊天历史。
 * 状态: 每个机器人数据目录一个写方。待写队列按追踪编号合并，索引不驻留消息正文。
 */
import { mkdir } from 'node:fs/promises'
import { setTimeout, clearTimeout, setInterval, clearInterval } from 'node:timers'
import { appendTraceRows, commitTraceIndex, loadTraceIndex, readIndexedRows } from './segments'
import type { DailyCounts, TraceIndex, TraceLocation } from './segments'
import { expiresAt, maintainTraceIndex, recordTraceStats, retainTraceDays } from './retention'
import type { TraceRecord, TraceStatus } from './types'

const BATCH_SIZE = 128
const MAINTENANCE_MS = 60_000

export interface TraceStoreOptions {
  maxQueue?: number
  maxRecords?: number
  maxBytes?: number
  segmentBytes?: number
  now?: () => number
  onError?: (reason: string) => void
}
interface TraceStore {
  enqueue(row: TraceRecord): void
  anonymous(): void
  flush(): Promise<void>
  close(): Promise<void>
}
interface Batch { rows: TraceRecord[]; anonymous: Map<number, number>; dropped: number }

// ---- 单写方生命周期 ----

class TraceWriter implements TraceStore {
  private readonly pending = new Map<string, TraceRecord>()
  private readonly timer: NodeJS.Timeout
  private readonly now: () => number
  private readonly maxQueue: number
  private readonly segmentBytes: number
  private readonly maxRecords: number
  private readonly maxBytes: number
  private scheduled?: NodeJS.Timeout
  private working?: Promise<void>
  private index?: TraceIndex
  private startup = true
  private closed = false
  private anonymousDays = new Map<number, number>()
  private dropped = 0
  private nextWarning = 0

  /** 异步加载历史，定时维护不依赖新消息，即使关闭采集也能回收旧数据。 */
  constructor(private readonly dir: string, private readonly options: TraceStoreOptions) {
    this.now = options.now ?? Date.now
    this.maxQueue = options.maxQueue ?? 1024
    this.maxRecords = options.maxRecords ?? 30_000
    this.maxBytes = options.maxBytes ?? 100 * 1024 * 1024
    this.segmentBytes = options.segmentBytes ?? 512 * 1024
    this.timer = setInterval(() => void this.flush(), MAINTENANCE_MS).unref()
    void this.flush()
  }

  /** 热路径只更新有界队列。允许队列已满时继续更新同一条记录的终态。 */
  enqueue(row: TraceRecord): void {
    if (this.closed) return
    const pending = this.pending.get(row.id)
    if (!pending && this.pending.size >= this.maxQueue) this.dropped++
    else if (!pending || row.updatedAt >= pending.updatedAt) this.pending.set(row.id, row)
    this.schedule()
  }

  /** 关闭参与的消息只计数，不产生追踪编号与逐条事件。 */
  anonymous(): void {
    if (this.closed) return
    // 日界线前后的消息可能在同一批写入，计数必须按接收日归属。
    const day = new Date(this.now()).setHours(0, 0, 0, 0)
    this.anonymousDays.set(day, (this.anonymousDays.get(day) || 0) + 1)
    this.schedule()
  }

  /** 低峰最多等一百毫秒合批，达到批量阈值则让出当前消息调用栈后立即写入。 */
  private schedule(): void {
    if (this.working || (this.scheduled && this.pending.size !== BATCH_SIZE)) return
    clearTimeout(this.scheduled)
    this.scheduled = setTimeout(() => void this.flush(), this.pending.size >= BATCH_SIZE ? 0 : 100).unref()
  }

  /** 拆取一小批并移交给异步写方，避免持续流量使单次序列化无上限。 */
  private takeBatch(): Batch {
    const rows: TraceRecord[] = []
    // 短记录积压时摊薄清单替换的往返成本，长时间线仍按事件数限制单批序列化量。
    let weight = 0
    for (const row of this.pending.values()) {
      const cost = Math.max(1, Math.ceil(row.events.length / 4))
      if (weight + cost > BATCH_SIZE * 4) break
      weight += cost
      rows.push(row)
      this.pending.delete(row.id)
    }
    const batch = { rows, anonymous: this.anonymousDays, dropped: this.dropped }
    this.anonymousDays = new Map()
    this.dropped = 0
    return batch
  }

  /** 只在真正启动时归并历史未完成项。写失败后的索引重载不取消当前进程的消息。 */
  private async recover(index: TraceIndex, now: number): Promise<void> {
    const pending = [...index.rows.values()].filter(ref => ref.status === 'processing' || ref.status === 'deferred')
    for (let offset = 0; offset < pending.length; offset += BATCH_SIZE) {
      const rows = await readIndexedRows(this.dir, index, pending.slice(offset, offset + BATCH_SIZE))
      for (const row of rows) {
        row.status = row.pendingSends > 0 ? 'unknown' : 'cancelled'
        row.reason = 'restart'
        row.incomplete = true
        row.updatedAt = Math.max(now, row.updatedAt)
        row.events.push(row.pendingSends > 0
          ? { code: 'send.unknown', module: 'send', at: row.updatedAt, reason: 'restart', kind: 'reply' }
          : { code: 'turn.cancelled', module: 'lifecycle', at: row.updatedAt, reason: 'restart' })
      }
      recordTraceStats(index, rows)
      await appendTraceRows(this.dir, index, rows, this.segmentBytes)
    }
  }

  /** 在清单事务内完成历史修复、新快照和日计数，仅在实际变化时发布。 */
  private async persist(batch: Batch): Promise<void> {
    const now = this.now()
    const loading = !this.index
    if (!this.index) {
      await mkdir(this.dir, { recursive: true, mode: 0o700 })
      this.index = await loadTraceIndex(this.dir, true)
      // 先修复中断留下的半行和未提交尾部，避免新快照按旧清单偏移写入更长的文件。
      if (!this.index.meta.parts.length || this.index.dirty.size) await commitTraceIndex(this.dir, this.index, true)
      if (this.startup) await this.recover(this.index, now)
    }
    const index = this.index
    if (batch.dropped) {
      index.meta.incomplete = true
      index.meta.dropped += batch.dropped
    }
    const rows = batch.rows.filter(row => (index.rows.get(row.id)?.updatedAt ?? -Infinity) <= row.updatedAt)
    recordTraceStats(index, rows, batch.anonymous)
    await appendTraceRows(this.dir, index, rows, this.segmentBytes)
    const days = index.meta.daily.length
    const compact = maintainTraceIndex(index, now, this.maxRecords, this.maxBytes)
    if (loading || compact || rows.length || batch.anonymous.size || batch.dropped || index.obsolete.length || days !== index.meta.daily.length) {
      await commitTraceIndex(this.dir, index, compact)
    }
    this.startup = false
  }

  /** 串行处理待写批次。磁盘错误时释放本批，保留下次成功写入所需的缺失计数。 */
  private async drain(): Promise<void> {
    do {
      const batch = this.takeBatch()
      try {
        await this.persist(batch)
      } catch {
        this.index = undefined
        this.dropped += batch.dropped + batch.rows.length
        for (const count of batch.anonymous.values()) this.dropped += count
        if (this.now() >= this.nextWarning) {
          this.nextWarning = this.now() + MAINTENANCE_MS
          try { this.options.onError?.('trace_storage_unavailable') } catch { /* 告警失败也不能阻断业务。 */ }
        }
        return
      }
    } while (this.pending.size || this.anonymousDays.size || this.dropped)
  }

  /** 同一时刻的手动刷新和定时刷新共享一次串行写入。 */
  flush(): Promise<void> {
    if (this.working) return this.working
    clearTimeout(this.scheduled)
    this.scheduled = undefined
    this.working = Promise.resolve().then(() => this.drain()).finally(() => {
      this.working = undefined
      // 失败批次退出前到达的下一批仍要调度，不能依赖下一条用户消息唤醒。
      if (!this.closed && (this.pending.size || this.anonymousDays.size)) this.schedule()
    })
    return this.working
  }

  /** 停止接收、撤销后台维护并等待最后的已接受批次。 */
  async close(): Promise<void> {
    this.closed = true
    clearInterval(this.timer)
    await this.flush()
    if (this.pending.size || this.anonymousDays.size) await this.flush()
  }
}

/** 给一个独立的追踪目录创建机器人写方。 */
export function createTraceStore(dir: string, options: TraceStoreOptions = {}): TraceStore {
  return new TraceWriter(dir, options)
}

// ---- 控制台只读查询 ----

export interface TraceQuery {
  page?: number
  limit?: number
  from?: number
  to?: number
  id?: string
  ids?: ReadonlySet<string>
  status?: TraceStatus
  includeSkipped?: boolean
  channelId?: string
  direct?: boolean
  sender?: string
  messageType?: string
  trigger?: string
  reason?: string
  taskId?: string
  metric?: 'received' | 'replied' | 'failed' | 'latency' | 'unknown' | 'partial'
  includePreview?: boolean
  now?: () => number
}
export interface TracePage {
  items: TraceRecord[]
  total: number
  page: number
  limit: number
  incomplete: boolean
  dropped: number
  removed: number
  oldestAt: number | null
  daily: DailyCounts[]
}

export function matchesTraceMetric(ref: TraceLocation, metric: TraceQuery['metric']): boolean {
  switch (metric) {
    case undefined: case 'received': return true
    case 'replied': case 'latency':
      return (ref.status === 'replied' || ref.status === 'recovered') && (ref.summary?.firstConfirmedAt ?? -1) >= ref.at
    case 'failed':
      return ref.status === 'failed' || ref.status === 'send_failed' ||
        (ref.status === 'cancelled' && ['run_timeout','cleanup_failed'].includes(ref.reason) && ref.summary?.trigger !== 'random')
    case 'unknown': case 'partial': return ref.status === metric
  }
}

function matchesTrace(ref: TraceLocation, query: TraceQuery): boolean {
  const info = ref.summary
  if (query.id !== undefined && ref.id !== query.id || query.ids && !query.ids.has(ref.id)) return false
  if (query.status && ref.status !== query.status) return false
  if (query.includeSkipped === false && !query.status && ref.status === 'skipped') return false
  if (ref.at < (query.from ?? -Infinity) || ref.at >= (query.to ?? Infinity)) return false
  if (query.channelId && info?.channelId !== query.channelId) return false
  if (query.direct !== undefined && info?.direct !== query.direct) return false
  if (query.sender && info?.senderId !== query.sender && !info?.senderName?.includes(query.sender)) return false
  if (query.messageType && !info?.messageTypes?.includes(query.messageType)) return false
  if (query.trigger && info?.trigger !== query.trigger) return false
  if (query.reason && ref.reason !== query.reason && !info?.reasons?.includes(query.reason)) return false
  if (query.taskId && !info?.taskIds?.includes(query.taskId)) return false
  return matchesTraceMetric(ref, query.metric)
}

let ordered: {source:TraceIndex['rows']; earliest:number; expires:number; rows:TraceLocation[]} | undefined

export async function readTraceWindow(dir:string,now:number) {
  const index=await loadTraceIndex(dir)
  if (ordered?.source!==index.rows || now<ordered.earliest || now>=ordered.expires) {
    const rows:TraceLocation[]=[]
    let expires=Infinity
    for (const ref of index.rows.values()) {
      const expiry=expiresAt(ref)
      if (expiry<=now) continue
      expires=Math.min(expires,expiry)
      rows.push(ref)
    }
    rows.sort((a,b)=>b.at-a.at || b.id.localeCompare(a.id))
    ordered={source:index.rows,earliest:now,expires,rows}
  }
  index.meta.removed+=index.rows.size-ordered.rows.length
  index.meta.daily=retainTraceDays(index.meta.daily,now)
  return {index,rows:ordered.rows}
}

/** 控制台不共享机器人进程内存，读取已提交清单与当前页。文件缺失时如实返回不完整标志。 */
export async function readTracePage(dir: string, query: TraceQuery = {}): Promise<TracePage> {
  const page = Math.max(1, Math.floor(query.page || 1))
  const limit = Math.min(50, Math.max(1, Math.floor(query.limit || 50)))
  const start = (page - 1) * limit
  const now = (query.now ?? Date.now)()
  try {
    const {index,rows}=await readTraceWindow(dir,now)
    const positions:TraceLocation[]=[]
    let total=0, oldestAt:number|null=null
    const only=query.id===undefined ? undefined : index.rows.get(query.id)
    const candidates=query.id===undefined ? rows : only && expiresAt(only)>now ? [only] : []
    for (const ref of candidates) {
      if (!matchesTrace(ref,query)) continue
      if (total>=start && positions.length<limit) positions.push(ref)
      total++
      oldestAt=ref.at
    }
    const items = await readIndexedRows(dir, index, positions)
    if (query.includePreview !== true) for (const item of items) delete item.preview
    const { incomplete, dropped, removed, daily } = index.meta
    return {page,limit,items,total,incomplete,dropped,removed,oldestAt,daily}
  } catch {
    return { page, limit, items: [], total: 0, incomplete: true, dropped: 0, removed: 0, oldestAt: null, daily: [] }
  }
}
