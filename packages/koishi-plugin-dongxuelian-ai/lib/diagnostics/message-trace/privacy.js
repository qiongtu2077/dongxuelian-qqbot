"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.previewText = previewText;
exports.traceIdentifier = traceIdentifier;
exports.safeTraceEvent = safeTraceEvent;
exports.copyTraceSummary = copyTraceSummary;
/**
 * MODULE: 消息追踪写入前和单条复制时的字段白名单。
 * 仅处理当前用户的可展示短文本，禁止原始错误、任意子对象或媒体进入日志。
 */
const types_1 = require("./types");
const { redactSensitiveText } = require('../../core/redactor');
const privatePattern = /配对|密码|密钥|口令|令牌|验证码|授权码|私钥|凭证|访问码|一次性|系统提示|思考过程|bearer|token|cookie|secret|password|passwd|authorization|sessionid|api[ _-]?key|pair[ _-]?(?:code|token)|private[ _-]?key|sk-|data:|base64|https?:|\[CQ:|<|>|[a-z0-9+/=_-]{24}|\d{6}/i;
// 先检查完整短文本再截断，防止密钥跨越预览字符边界。长文本与标记消息一律不存预览。
function previewText(value) {
    if (typeof value !== 'string' || !value || value.length > 1024 || privatePattern.test(value))
        return undefined;
    const clean = redactSensitiveText(value);
    if (value !== clean)
        return undefined;
    return Array.from(clean.replace(/[\u0000-\u001f\u007f]/g, ' ').trim()).slice(0, 30).join('') || undefined;
}
// 只接收有长度限制的标识，不接受路径、带参数的地址或认证材料。
function traceIdentifier(value) {
    if (typeof value !== 'string' || !/^[\w.:-]{1,128}$/.test(value) || /sk-|secret|bearer|password|token|private.key/i.test(value))
        return undefined;
    return value;
}
// 按字段逐个复制已知值，不透传生命周期事件的会话标识或模型错误上下文。
function safeTraceEvent(code, fields, at = Date.now()) {
    const event = { code, module: types_1.TRACE_CODES[code], at };
    for (const key of ['elapsedMs', 'part', 'attempt', 'queueMs', 'runMs', 'preprocessMs', 'deadline']) {
        const value = fields[key];
        if (typeof value === 'number' && Number.isFinite(value))
            event[key] = value;
    }
    for (const key of ['reason', 'target', 'taskId', 'requestId', 'purpose', 'provider']) {
        const value = traceIdentifier(fields[key]);
        if (value)
            event[key] = value;
    }
    if (typeof fields.fallback === 'boolean')
        event.fallback = fields.fallback;
    if (fields.kind === 'reply' || fields.kind === 'notice' || fields.kind === 'command')
        event.kind = fields.kind;
    const model = fields.model;
    if (model && /^[\w.:/-]{1,100}$/.test(model) && !/sk-|https?:|secret|token|password/i.test(model))
        event.model = model;
    return event;
}
// 单条复制再次构造可分享字段，不包含用户、群、平台编号、预览或任务编号。
function copyTraceSummary(row) {
    const events = row.events.map(event => {
        const { code, module, at, kind, part, reason, attempt, elapsedMs, queueMs, runMs } = safeTraceEvent(event.code, event, event.at);
        return { code, module, at, kind, part, reason, attempt, elapsedMs, queueMs, runMs };
    });
    return JSON.stringify({ id: traceIdentifier(row.id), at: row.at, status: row.status, reason: traceIdentifier(row.reason), incomplete: row.incomplete, events });
}
