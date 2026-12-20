/**
 * MODULE: 消息追踪的稳定事件编号、归属模块与持久化字段。
 * 不携带会话对象、请求参数、模型输出、错误原文或媒体材料。
 */
export const TRACE_CODES = {
  'message.received': 'ingress', 'message.classified': 'ingress', 'message.trigger': 'ingress',
  'rule.skip': 'policy', 'rule.block': 'policy', 'rule.defer': 'policy', 'rule.cancel': 'policy',
  'command.handled': 'routing', 'route.handoff': 'routing', 'route.next': 'routing',
  'resource.task': 'resource', 'media.task': 'media', 'media.cache': 'media',
  'queue.accepted': 'queue', 'queue.started': 'queue', 'queue.rejected': 'queue',
  'queue.cleanup': 'queue', 'queue.released': 'queue', 'turn.exited': 'lifecycle',
  'turn.cancelled': 'lifecycle', 'turn.extended': 'lifecycle', 'turn.settled': 'lifecycle',
  'turn.finished': 'lifecycle', 'turn.quarantined': 'lifecycle',
  'stage.start': 'lifecycle', 'stage.end': 'lifecycle',
  'model.attempt': 'model', 'model.success': 'model', 'model.failure': 'model',
  'model.empty': 'model', 'model.fallback': 'model',
  'reply.notice': 'reply', 'reply.empty': 'reply', 'reply.failed': 'reply',
  'send.submit': 'send', 'send.confirmed': 'send', 'send.rejected': 'send',
  'send.unknown': 'send', 'send.throttled': 'send', 'send.blocked': 'send',
} as const

export type TraceCode = keyof typeof TRACE_CODES
export type TraceStatus = 'processing' | 'replied' | 'command' | 'skipped' | 'blocked' | 'deferred'
  | 'cancelled' | 'recovered' | 'partial' | 'failed' | 'send_failed' | 'unknown' | 'handoff'
export interface TraceFields {
  kind?: 'reply' | 'notice' | 'command'
  reason?: string
  target?: string
  taskId?: string
  part?: number
  requestId?: string
  purpose?: string
  model?: string
  provider?: string
  fallback?: boolean
  attempt?: number
  elapsedMs?: number
  queueMs?: number
  runMs?: number
  preprocessMs?: number
  deadline?: number
}
export interface TraceEvent extends TraceFields {
  code: TraceCode
  module: typeof TRACE_CODES[TraceCode]
  at: number
}
export interface TraceRecord {
  id: string
  at: number
  updatedAt: number
  status: TraceStatus
  reason: string
  pendingSends: number
  incomplete: boolean
  events: TraceEvent[]
  turnId?: string
  messageId?: string
  channelId?: string
  direct?: boolean
  senderId?: string
  senderName?: string
  messageTypes?: string[]
  trigger?: string
  preview?: string
  replyParts?: number
  failedParts?: number
  firstConfirmedAt?: number
}
