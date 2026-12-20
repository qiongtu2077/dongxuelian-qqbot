"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.finishTrace = finishTrace;
exports.applySendEvent = applySendEvent;
// 仅正常回复的协议确认参与成功计数。失败提示与指令不会使失败消息变成已回复。
function delivery(row) {
    const events = row.events.filter(event => event.kind === 'reply');
    const unknown = row.pendingSends || events.some(e => e.code === 'send.unknown');
    const confirmed = events.filter(e => e.code === 'send.confirmed');
    const rejected = events.filter(e => e.code === 'send.rejected');
    // 原有协议重试若最终成功，不把同一段此前的明确拒绝计作未发送段。
    const failed = new Set(rejected.map(e => e.part));
    for (const event of confirmed)
        failed.delete(event.part);
    row.replyParts = new Set(confirmed.map(e => e.part)).size;
    row.failedParts = failed.size;
    if (unknown)
        return ['unknown', 'send_result_unknown'];
    if (confirmed.length && failed.size)
        return ['partial', 'part_rejected'];
    if (failed.size)
        return ['send_failed', 'protocol_rejected'];
    if (!confirmed.length)
        return;
    row.firstConfirmedAt = confirmed[0].at;
    const recovered = row.events.some(e => e.code === 'model.success' && e.fallback &&
        (e.purpose === 'chat' || e.purpose === 'vision') &&
        row.events.some(f => (f.code === 'model.failure' || f.code === 'model.empty') && f.requestId === e.requestId));
    return recovered ? ['recovered', 'fallback_confirmed'] : ['replied', 'protocol_confirmed'];
}
// 取消优先沿用预算原因；队满在队列中也走取消，但属于明确拒绝。
function outcome(row) {
    const events = row.events;
    const handoff = events.find(e => e.code === 'route.handoff');
    if (handoff)
        return ['handoff', handoff.target || 'other_plugin'];
    if (events.some(e => e.code === 'queue.rejected' || e.reason === 'queue_full'))
        return ['failed', 'queue_full'];
    const cancelled = events.find(e => e.code === 'turn.cancelled' || e.code === 'rule.cancel');
    const sent = delivery(row);
    if (sent?.[0] === 'unknown')
        return sent;
    if (cancelled)
        return ['cancelled', cancelled.reason || 'cancelled'];
    if (events.some(e => e.code === 'reply.failed' && e.reason === 'middleware_error'))
        return ['failed', 'middleware_error'];
    const blocked = events.find(e => ['rule.block', 'send.throttled', 'send.blocked'].includes(e.code));
    if (blocked)
        return ['blocked', blocked.reason || 'policy'];
    if (events.some(e => e.code === 'command.handled'))
        return ['command', 'handled'];
    const failure = events.find(e => e.code === 'reply.notice' || e.code === 'reply.empty' || e.code === 'reply.failed');
    if (failure)
        return ['failed', failure.reason || 'reply_failed'];
    if (sent)
        return sent;
    const skip = events.find(e => e.code === 'rule.skip');
    if (skip)
        return ['skipped', skip.reason || 'not_triggered'];
    const downstream = events.find(e => e.code === 'route.next');
    if (downstream)
        return ['unknown', 'downstream_unobserved'];
    if (events.some(e => e.code === 'model.empty'))
        return ['failed', 'empty_response'];
    if (events.some(e => e.code === 'turn.settled' && e.reason === 'failed'))
        return ['failed', 'execution_failed'];
    return ['unknown', 'no_result_evidence'];
}
// 终态只从单条记录的证据产生，精简普通跳过记录，不保留正文和额外的阶段快照。
function finishTrace(row) {
    const [status, reason] = outcome(row);
    row.status = status;
    row.reason = reason;
    if (status === 'skipped') {
        delete row.preview;
        row.events = row.events.filter(e => e.module === 'policy' || e.code === 'message.trigger' || e.code === 'resource.task' || e.code === 'media.task');
    }
}
// 对单次提交进行计数。即使取消后才收到回执，已记录的未知也不被改判。
function applySendEvent(row, event) {
    if (event.kind !== 'reply')
        return;
    if (event.code === 'send.submit')
        row.pendingSends++;
    if (['send.confirmed', 'send.rejected', 'send.unknown'].includes(event.code))
        row.pendingSends = Math.max(0, row.pendingSends - 1);
}
