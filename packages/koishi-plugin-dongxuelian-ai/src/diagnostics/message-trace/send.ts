/**
 * MODULE: 发送回执的追踪判定。
 * 只观察 Koishi 会话与 OneBot 直发结果，不保留消息编号、抛错原文或请求参数。
 * 不重试、不修改回复结果，不持有跨请求状态。
 */
import { currentMessageTrace, traceEvent } from './context'
import type { TraceFields } from './types'

type SendKind = NonNullable<TraceFields['kind']>

// 观察实际提交并原样返回结果，保留同步抛错、原有 Promise 和现有重试边界。
export function observeSend<T>(send: () => T, kind: SendKind, part = 1, internal = false): T {
  if (!currentMessageTrace()) return send()
  traceEvent('send.submit', { kind, part })
  let result: T
  try {
    result = send()
  } catch (error) {
    traceSendFailure(error, kind, part)
    throw error
  }
  // 当前适配器返回 Promise，独立观察回执，不将后续写历史或轮次取消算成协议拒绝。
  if (result instanceof Promise) {
    void result.then(receipt => traceSendResult(receipt, kind, part, internal), error => traceSendFailure(error, kind, part))
  } else {
    traceSendResult(result, kind, part, internal)
  }
  return result
}

// Koishi 返回消息编号数组，也可能吞掉异常后返回空数组。OneBot 直发返回单个数字编号。
export function hasSendReceipt(receipt: unknown, internal = false): boolean {
  if (internal) {
    const id = typeof receipt === 'object' && receipt !== null && 'message_id' in receipt ? receipt.message_id : receipt
    return Number.isSafeInteger(id) || (typeof id === 'string' && /^-?\d{1,20}$/.test(id))
  }
  return Array.isArray(receipt) && receipt.some(id => typeof id === 'string' && !['', 'undefined', 'null'].includes(id.trim()))
}

// 仅将获得真实编号的提交记为已确认。
export function traceSendResult(receipt: unknown, kind: SendKind, part = 1, internal = false): void {
  if (hasSendReceipt(receipt, internal)) traceEvent('send.confirmed', { kind, part })
  else traceEvent('send.unknown', { kind, part, reason: 'no_receipt' })
}

// 仅协议明确返回非零错误码才判定拒绝。断线、超时等不能推断平台是否已接收。
export function traceSendFailure(error: unknown, kind: SendKind, part = 1): void {
  const failure = error as { retcode?: number; url?: string; code?: number } | undefined
  // OneBot SenderError 将协议 retcode 保存到 code，url 为本次请求的动作名。
  const internal = failure?.url === 'send_group_msg' || failure?.url === 'send_private_msg'
  const retcode = internal ? failure.code : failure?.retcode
  if (Number.isInteger(retcode) && retcode !== 0) traceEvent('send.rejected', { kind, part, reason: 'protocol_rejected' })
  else traceEvent('send.unknown', { kind, part, reason: 'transport_error' })
}
