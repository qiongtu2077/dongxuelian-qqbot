"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.observeSend = observeSend;
exports.hasSendReceipt = hasSendReceipt;
exports.traceSendResult = traceSendResult;
exports.traceSendFailure = traceSendFailure;
/**
 * MODULE: 发送回执的追踪判定。
 * 只观察 Koishi 会话与 OneBot 直发结果，不保留消息编号、抛错原文或请求参数。
 * 不重试、不修改回复结果，不持有跨请求状态。
 */
const context_1 = require("./context");
// 观察实际提交并原样返回结果，保留同步抛错、原有 Promise 和现有重试边界。
function observeSend(send, kind, part = 1, internal = false) {
    if (!(0, context_1.currentMessageTrace)())
        return send();
    (0, context_1.traceEvent)('send.submit', { kind, part });
    let result;
    try {
        result = send();
    }
    catch (error) {
        traceSendFailure(error, kind, part);
        throw error;
    }
    // 当前适配器返回 Promise，独立观察回执，不将后续写历史或轮次取消算成协议拒绝。
    if (result instanceof Promise) {
        void result.then(receipt => traceSendResult(receipt, kind, part, internal), error => traceSendFailure(error, kind, part));
    }
    else {
        traceSendResult(result, kind, part, internal);
    }
    return result;
}
// Koishi 返回消息编号数组，也可能吞掉异常后返回空数组。OneBot 直发返回单个数字编号。
function hasSendReceipt(receipt, internal = false) {
    if (internal) {
        const id = typeof receipt === 'object' && receipt !== null && 'message_id' in receipt ? receipt.message_id : receipt;
        return Number.isSafeInteger(id) || (typeof id === 'string' && /^-?\d{1,20}$/.test(id));
    }
    return Array.isArray(receipt) && receipt.some(id => typeof id === 'string' && !['', 'undefined', 'null'].includes(id.trim()));
}
// 仅将获得真实编号的提交记为已确认。
function traceSendResult(receipt, kind, part = 1, internal = false) {
    if (hasSendReceipt(receipt, internal))
        (0, context_1.traceEvent)('send.confirmed', { kind, part });
    else
        (0, context_1.traceEvent)('send.unknown', { kind, part, reason: 'no_receipt' });
}
// 仅协议明确返回非零错误码才判定拒绝。断线、超时等不能推断平台是否已接收。
function traceSendFailure(error, kind, part = 1) {
    const failure = error;
    // OneBot SenderError 将协议 retcode 保存到 code，url 为本次请求的动作名。
    const internal = failure?.url === 'send_group_msg' || failure?.url === 'send_private_msg';
    const retcode = internal ? failure.code : failure?.retcode;
    if (Number.isInteger(retcode) && retcode !== 0)
        (0, context_1.traceEvent)('send.rejected', { kind, part, reason: 'protocol_rejected' });
    else
        (0, context_1.traceEvent)('send.unknown', { kind, part, reason: 'transport_error' });
}
