/**
 * MODULE: 机器人进程的消息追踪作用域与热配置。
 * 仅在有效用户消息内创建记录。无业务回调、无模型调用；关闭或存储故障不改变原有消息行为。
 * 状态由插件持有，异步队列须显式携带入队时的作用域。
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomBytes } from 'node:crypto'
import { watchFile, unwatchFile } from 'node:fs'
import { join } from 'node:path'
import { TRACE_CONFIG_FILE, readMessageTraceConfig } from './config'
import { previewText, safeTraceEvent, traceIdentifier } from './privacy'
import { createTraceStore } from './storage'
import { recordRuntime } from './runtime'
import { applySendEvent, finishTrace } from './result'
import type { TraceCode, TraceFields, TraceRecord } from './types'
const { DATA_DIR } = require('../../core/constants') as typeof import('../../core/constants')

interface TraceSession {
  content?: string; userId?: string; messageId?: string; selfId?: string; guildId?: string; channelId?: string
  author?: { id?: string; nick?: string; name?: string }; bot?: { selfId?: string }; isDirect?: boolean; type?: string
}
interface MessageFeatures {
  hasVisual: boolean; hasFile: boolean; hasAudio: boolean; hasOnlyForwardShell: boolean; replyToId: string
}
type Writer = ReturnType<typeof createTraceStore>
const scope = new AsyncLocalStorage<MessageTrace | undefined>()
let writer: Writer | undefined
let config = { enabled: false, preview: false }
const active = new Set<MessageTrace>()

// --- 插件加载与卸载 --- //

// 配置监视器独立于消息热路径，配置损坏时立即停止采集而不记录异常正文。
export function installMessageTraces(warn: (reason: string) => void): () => Promise<void> {
  const file = join(DATA_DIR, TRACE_CONFIG_FILE)
  const store = createTraceStore(join(DATA_DIR,'message-trace'), { onError: warn })
  writer = store
  // 禁用后只收口在途快照，重新启用也不接收旧轮次的迟到事件。
  let invalid = false
  const reload = (): void => {
    try {
      config = readMessageTraceConfig()
      if (invalid) recordRuntime('config.valid','trace')
      invalid = false
    } catch {
      config = { enabled:false, preview:false }
      if (!invalid) recordRuntime('config.invalid','trace')
      invalid = true
      warn('trace_config_invalid')
    }
    for (const trace of active) {
      if (!config.preview) delete trace.row.preview
      if (!config.enabled) trace.cancel('tracking_disabled')
    }
  }
  reload()
  watchFile(file,{ persistent:false, interval:250 },reload)
  // 撤销监视并等待本插件拥有的最后一次批量写入。
  return async () => {
    unwatchFile(file,reload)
    if (writer === store) {
      writer = undefined
      for (const trace of active) trace.cancel('disposed')
    }
    await store.close()
  }
}

// 供受控的进程收尾和测试等待已提交批次，业务路径无需等待。
export async function flushMessageTraces(): Promise<void> {
  await writer?.flush()
}

// 仅统计适配器拦截的普通入站消息，完全不接收会话、用户、正文参数。
export function countDisabledMessage(): void {
  if (config.enabled) writer?.anonymous()
}

// --- 单条消息与异步链 --- //

class MessageTrace {
  readonly row: TraceRecord
  private closed = false
  private queued = false
  private deferred = false
  private waitingNotice = false
  private finished = false

  // 入口编号与平台消息号分离，避免跨频道重号；首次见到预算时另存其真实轮次编号。
  constructor(private readonly store: Writer, session: TraceSession) {
    const at = Date.now()
    this.row = {
      id: randomBytes(16).toString('hex'), at, updatedAt: at, pendingSends: 0, status: 'processing', reason: 'received',
      messageId: traceIdentifier(session.messageId), direct: !!session.isDirect,
      channelId: traceIdentifier(session.isDirect ? session.channelId : session.guildId || session.channelId),
      senderId: traceIdentifier(session.userId || session.author?.id), senderName: previewText(session.author?.nick || session.author?.name),
      events: [], incomplete: false, preview: config.preview ? previewText(session.content) : undefined,
    }
    active.add(this)
    this.event('message.received')
  }

  // 写方异步持有快照，后续事件不能改写已经入队的内容。
  private publish(): void {
    this.row.updatedAt = Date.now()
    this.store.enqueue({ ...this.row, events: this.row.events.slice() })
  }

  // 收口时避免把中间件返回视为排队任务完成，未决提示另等实际结果。
  private end(): void {
    if (this.closed) return
    this.closed = true
    active.delete(this)
    finishTrace(this.row)
    this.publish()
  }

  // 限制单条时间线长度，容量不足时明确标识，始终保留最后的终态事件。
  event(code: TraceCode, fields: TraceFields = {}): void {
    if (this.closed) return
    const event = safeTraceEvent(code, fields)
    const row = this.row
    if (row.events.length >= 96) {
      row.incomplete = true
      row.events.splice(64,1)
    }
    row.events.push(event)
    applySendEvent(row,event)
    if (code === 'message.trigger') row.trigger = event.target
    if (code === 'command.handled') row.trigger = 'command'
    if (code === 'rule.defer') {
      this.deferred = true
      row.status = 'deferred'
      row.reason = event.reason || 'deferred'
    }
    if (code === 'queue.accepted') {
      this.queued = true
      this.deferred = false
      row.status = 'processing'
      row.reason = 'queued'
    }
    if (code === 'queue.started') row.reason = 'running'
    if (code === 'send.submit' && event.kind === 'notice') this.waitingNotice = true
    if (event.kind === 'notice' && code !== 'send.submit') this.waitingNotice = false
    if (code === 'turn.finished' || code === 'turn.quarantined') {
      // 结算提示与队列释放发生在同一同步调用栈的后半段。
      queueMicrotask(() => {
        this.finished = true
        if (!this.waitingNotice) this.end()
      })
    }
    if (this.finished && !this.waitingNotice) return this.end()
    if (code === 'turn.cancelled') {
      row.reason = event.reason || 'cancelled'
      row.status = row.pendingSends ? 'unknown' : 'cancelled'
    }
    if (['queue.accepted','queue.started','turn.cancelled','turn.quarantined','rule.defer','send.submit'].includes(code)) this.publish()
  }

  // 无排队的早退在入口返回时结束；延迟随机仍由原业务定时器决定最终结果。
  exit(): void {
    if (!this.queued && !this.deferred && !this.waitingNotice) this.end()
  }

  // 热关闭、卸载或被后续消息替换时，仅结束追踪，不触碰业务取消信号。
  cancel(reason: string): void {
    this.event('rule.cancel',{reason})
    this.end()
  }

  // 原有延迟计时结束但没有入队时，显式收口随机未触发或取消。
  stopDeferred(reason: string): void {
    if (this.queued || this.closed) return
    if (reason === 'random_miss') { this.event('rule.skip',{reason}); this.end() }
    else this.cancel(reason)
  }
}

// 返回当前追踪所有者，供队列、取消信号和定时回调捕获。
export function currentMessageTrace(): MessageTrace | undefined { return scope.getStore() }

// 队列可能在上一条消息退出的调用栈启动，必须恢复入队时保存的所有者。
export function runWithMessageTrace<T>(trace: MessageTrace | undefined, fn: () => T): T {
  return scope.run(trace,fn)
}

// 只接收入参白名单定义的诊断字段，业务层调用时无需知道存储策略。
export function traceEvent(code: TraceCode, fields?: TraceFields): void {
  scope.getStore()?.event(code,fields)
}

// 分类只接收已有解析器的结果，不重解析正文、附件或转发记录。
export function traceMessageType(info: MessageFeatures, forwarded: boolean): void {
  const trace = scope.getStore()
  if (!trace) return
  const types = []
  if (info.hasVisual) types.push('image')
  if (info.hasFile) types.push('file')
  if (info.hasAudio) types.push('audio')
  if (info.replyToId) types.push('quote')
  if (info.hasOnlyForwardShell || forwarded) types.push('forward')
  trace.row.messageTypes = types.length ? types : ['text']
  trace.event('message.classified')
}

// 延迟随机取消者来自另一条消息，绑定原消息的结束方法。
export function deferMessageTrace(): (reason: string) => void {
  const trace = scope.getStore()
  trace?.event('rule.defer',{reason:'random_delay', deadline:Date.now()+15000})
  return reason => trace?.stopDeferred(reason)
}

// 安装观察包装，跳过机器人自身及非消息事件。下游插件不继承本次聊天的追踪作用域。
export function traceMiddleware<S extends TraceSession>(handler: (session:S, next:()=>unknown) => Promise<unknown>) {
  return async (session:S, next:()=>unknown): Promise<unknown> => {
    const self = session.selfId || session.bot?.selfId
    const sender = session.userId || session.author?.id
    // Satori 分发 message 别名时，会先把会话类型统一为 message-created。
    if (!config.enabled || !writer || !sender || (session.type && session.type !== 'message' && session.type !== 'message-created') ||
        (self && String(sender) === String(self))) return scope.run(undefined, () => handler(session,next))
    const trace = new MessageTrace(writer,session)
    return scope.run(trace,async () => {
      try { return await handler(session,()=>scope.run(undefined,next)) }
      catch (error) { trace.event('reply.failed',{reason:'middleware_error'}); throw error }
      finally { trace.exit() }
    })
  }
}
