"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.observeTurn = observeTurn;
const lifecycleCodes = {
    queued: 'queue.accepted', started: 'queue.started', text_fallback_extended: 'turn.extended',
    stage_start: 'stage.start', stage_end: 'stage.end', cancel: 'turn.cancelled',
    cleanup_failed: 'turn.quarantined', settled: 'turn.settled', finished: 'turn.finished',
    cleanup_start: 'queue.cleanup', request_exit: 'turn.exited', queue_release: 'queue.released',
};
// 原日志的 send_result 只表示调用返回，实际协议结果由具体发送点提供。
function observeTurn(turn, name, detail) {
    const trace = turn.trace;
    if (!trace)
        return;
    if (name === 'send_result_unknown') {
        if (trace.row.pendingSends)
            trace.event('send.unknown', { kind: 'reply', reason: 'cancel_pending' });
        return;
    }
    if (name === 'cancel' && turn.reason === 'queue_full')
        trace.event('queue.rejected', { reason: 'queue_full' });
    const code = lifecycleCodes[name];
    if (!code)
        return;
    const now = Date.now();
    trace.event(code, {
        target: typeof detail.stage === 'string' ? detail.stage : turn.stage,
        reason: typeof detail.result === 'string' ? detail.result : turn.reason,
        deadline: typeof detail.deadline === 'number' ? detail.deadline : turn.deadline,
        preprocessMs: turn.preprocessMs,
        queueMs: turn.queuedAt === null ? 0 : (turn.startedAt ?? now) - turn.queuedAt,
        runMs: turn.startedAt === null ? 0 : now - turn.startedAt,
    });
}
