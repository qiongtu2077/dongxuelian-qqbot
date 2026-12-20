/**
 * MODULE: 消息追踪的稳定事件编号、归属模块与持久化字段。
 * 不携带会话对象、请求参数、模型输出、错误原文或媒体材料。
 */
export declare const TRACE_CODES: {
    readonly 'message.received': "ingress";
    readonly 'message.classified': "ingress";
    readonly 'message.trigger': "ingress";
    readonly 'rule.skip': "policy";
    readonly 'rule.block': "policy";
    readonly 'rule.defer': "policy";
    readonly 'rule.cancel': "policy";
    readonly 'command.handled': "routing";
    readonly 'route.handoff': "routing";
    readonly 'route.next': "routing";
    readonly 'resource.task': "resource";
    readonly 'media.task': "media";
    readonly 'media.cache': "media";
    readonly 'queue.accepted': "queue";
    readonly 'queue.started': "queue";
    readonly 'queue.rejected': "queue";
    readonly 'queue.cleanup': "queue";
    readonly 'queue.released': "queue";
    readonly 'turn.exited': "lifecycle";
    readonly 'turn.cancelled': "lifecycle";
    readonly 'turn.extended': "lifecycle";
    readonly 'turn.settled': "lifecycle";
    readonly 'turn.finished': "lifecycle";
    readonly 'turn.quarantined': "lifecycle";
    readonly 'stage.start': "lifecycle";
    readonly 'stage.end': "lifecycle";
    readonly 'model.attempt': "model";
    readonly 'model.success': "model";
    readonly 'model.failure': "model";
    readonly 'model.empty': "model";
    readonly 'model.fallback': "model";
    readonly 'reply.notice': "reply";
    readonly 'reply.empty': "reply";
    readonly 'reply.failed': "reply";
    readonly 'send.submit': "send";
    readonly 'send.confirmed': "send";
    readonly 'send.rejected': "send";
    readonly 'send.unknown': "send";
    readonly 'send.throttled': "send";
    readonly 'send.blocked': "send";
};
export type TraceCode = keyof typeof TRACE_CODES;
export type TraceStatus = 'processing' | 'replied' | 'command' | 'skipped' | 'blocked' | 'deferred' | 'cancelled' | 'recovered' | 'partial' | 'failed' | 'send_failed' | 'unknown' | 'handoff';
export interface TraceFields {
    kind?: 'reply' | 'notice' | 'command';
    reason?: string;
    target?: string;
    taskId?: string;
    part?: number;
    requestId?: string;
    purpose?: string;
    model?: string;
    provider?: string;
    fallback?: boolean;
    attempt?: number;
    elapsedMs?: number;
    queueMs?: number;
    runMs?: number;
    preprocessMs?: number;
    deadline?: number;
}
export interface TraceEvent extends TraceFields {
    code: TraceCode;
    module: typeof TRACE_CODES[TraceCode];
    at: number;
}
export interface TraceRecord {
    id: string;
    at: number;
    updatedAt: number;
    status: TraceStatus;
    reason: string;
    pendingSends: number;
    incomplete: boolean;
    events: TraceEvent[];
    turnId?: string;
    messageId?: string;
    channelId?: string;
    direct?: boolean;
    senderId?: string;
    senderName?: string;
    messageTypes?: string[];
    trigger?: string;
    preview?: string;
    replyParts?: number;
    failedParts?: number;
    firstConfirmedAt?: number;
}
