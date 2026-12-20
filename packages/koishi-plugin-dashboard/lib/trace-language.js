"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.reasonLabels = exports.eventLabels = exports.triggerLabels = exports.typeLabels = exports.statusLabels = void 0;
exports.describeReason = describeReason;
exports.describeTraceEvent = describeTraceEvent;
exports.presentTrace = presentTrace;
const management_runtime_1 = require("koishi-plugin-dongxuelian-ai/lib/public/management-runtime");
const traces = (0, management_runtime_1.loadManagementModule)('diagnostics.messageTrace');
exports.statusLabels = {
    processing: '处理中', replied: '已回复', command: '指令处理完成', skipped: '正常跳过', blocked: '规则拦截',
    deferred: '暂缓处理', cancelled: '已取消', recovered: '已自动恢复', partial: '部分成功', failed: '回复失败',
    send_failed: '发送失败', unknown: '结果未知', handoff: '已交给其他功能处理',
};
exports.typeLabels = { text: '文本', image: '图片', audio: '语音', file: '文件', quote: '引用', forward: '转发' };
exports.triggerLabels = { mention: '提及机器人', nickname: '昵称触发', quote: '引用机器人', private: '私聊', random: '随机回复', repeat: '复读', command: '指令' };
exports.eventLabels = {
    'message.received': '收到用户消息', 'message.classified': '识别消息类型', 'message.trigger': '满足触发条件',
    'rule.skip': '正常跳过', 'rule.block': '规则拦截', 'rule.defer': '暂缓处理', 'rule.cancel': '取消处理',
    'command.handled': '指令处理完成', 'route.handoff': '移交其他功能', 'route.next': '进入后续插件',
    'resource.task': '关联资源任务', 'media.task': '关联媒体任务', 'media.cache': '复用媒体结果',
    'queue.accepted': '进入队列', 'queue.started': '开始执行', 'queue.rejected': '队列拒绝',
    'queue.cleanup': '等待任务退出', 'queue.released': '释放频道', 'turn.exited': '业务退出',
    'turn.cancelled': '轮次取消', 'turn.extended': '延长文字备用时限', 'turn.settled': '队列结算',
    'turn.finished': '处理结束', 'turn.quarantined': '清理超时，频道已隔离',
    'stage.start': '阶段开始', 'stage.end': '阶段结束', 'model.attempt': '请求模型', 'model.success': '模型返回结果',
    'model.failure': '模型请求失败', 'model.empty': '模型未返回可见内容', 'model.fallback': '切换备用模型',
    'reply.notice': '生成失败提示', 'reply.empty': '没有可用回复', 'reply.failed': '生成回复失败',
    'send.submit': '提交发送', 'send.confirmed': '协议确认', 'send.rejected': '协议拒绝',
    'send.unknown': '发送结果未知', 'send.throttled': '回复被限频', 'send.blocked': '发送受限',
};
exports.reasonLabels = {
    received: '已收到消息，正在判定', queued: '正在等待前面的消息', running: '正在处理消息',
    not_triggered: '未满足回复条件', no_content: '没有可处理的内容', random_miss: '本次未命中随机回复',
    random_cooldown: '随机回复冷却中', random_muted: '已暂停随机回复', random_delay: '等待后续发言再决定是否回复',
    random_replaced: '新消息替换了等待中的随机回复', new_message: '已有更新的消息', explicit_interaction: '明确交互优先',
    stale_random: '随机回复已过时', sticker: '表情消息未触发回复', no_media: '没有可用的媒体内容',
    no_usable_content: '消息内容无法用于回复', vision_skipped: '已跳过识图', maintenance: '机器人正在维护',
    blacklist: '发送者命中黑名单', admin_required: '指令需要管理员权限', resource_notice: '资源紧张，暂时限制处理',
    resource_rejected: '当前资源策略拒绝了任务', resource_changed: '资源状态变化', silent_drop: '当前策略要求静默',
    defer: '当前策略暂不接收此任务', restricted: '平台限制发送', muted: '账号被禁言', throttle: '当前会话回复过于频繁',
    handled: '指令已处理，不等于平台已确认发送', reserved_command: '已移交专用指令插件', daily_report: '已移交日报功能',
    agent: '已移交工作助手', other_plugin: '已移交其他功能', downstream_unobserved: '后续插件处理结果未观测',
    queue_full: '队列已满，未能入队', queue_timeout: '排队超过等待时限', run_timeout: '本轮处理超过允许时间',
    cleanup_failed: '原任务未按时退出', disposed: '机器人已卸载或重载', restart: '重启前未收到最终处理结果',
    tracking_disabled: '管理员关闭了追踪', revoked: '处理资格已撤销', cancelled: '本次处理已取消',
    middleware_error: '处理消息时出错', media_failed: '媒体内容处理失败', quota_exhausted: '可用模型额度不足',
    empty_response: '模型没有返回有效回复', chat_failed: '未能生成正常回复', execution_failed: '执行未完成',
    fallback_confirmed: '备用模型接管，正常回复已获协议确认', protocol_confirmed: '正常回复已获协议确认',
    part_rejected: '部分回复已确认，其余部分被协议拒绝', protocol_rejected: '协议明确拒绝发送',
    send_result_unknown: '已提交回复，无法确认发送结果', no_receipt: '未返回有效消息编号',
    cancel_pending: '取消时仍有未确认的发送', transport_error: '传输中断，无法确认结果', no_result_evidence: '未观测到最终结果',
    completed: '处理完成', failed: '执行失败', CANCELLED: '请求已取消', TIMEOUT: '模型请求超时',
    NETWORK_ERROR: '模型网络请求失败', EMPTY_RESPONSE: '模型没有返回有效回复', OUTPUT_TRUNCATED: '模型输出被截断',
    INVALID_RESPONSE: '模型返回格式不正确', HTTP_401: '模型服务未通过身份验证', HTTP_402: '模型服务额度不足',
    HTTP_403: '模型服务拒绝访问', HTTP_429: '模型服务请求过于频繁', HTTP_500: '模型服务内部错误',
    HTTP_502: '模型网关响应异常', HTTP_503: '模型服务暂不可用', HTTP_504: '模型网关超时', HTTP_ERROR: '模型服务返回错误',
};
const targets = { ...exports.triggerLabels, github: 'GitHub 查询', bot: '机器人指令', admin: '管理员指令',
    maintenance_status: '维护状态', resource_status: '资源状态', file: '文件', image: '图片', voice: '语音' };
const kinds = { reply: '正常回复', notice: '提示', command: '指令' };
function describeReason(reason) {
    return Object.prototype.hasOwnProperty.call(exports.reasonLabels, reason) ? exports.reasonLabels[reason] : '原因暂未确定';
}
function describeTraceEvent(event) {
    const label = exports.eventLabels[event.code] || '未识别的事件';
    const target = event.target && Object.prototype.hasOwnProperty.call(targets, event.target) ? targets[event.target] : '';
    const reason = event.reason ? describeReason(event.reason) : '';
    const kind = event.kind ? kinds[event.kind] + (event.part ? `第 ${event.part} 段` : '') : '';
    return { ...event, label, detail: [target, kind, event.model, reason].filter(Boolean).join(' · ') };
}
function presentTrace(row, groups, detail) {
    const { events, ...summary } = row;
    const group = !row.direct && row.channelId && Object.prototype.hasOwnProperty.call(groups, row.channelId) ? groups[row.channelId] : '';
    const types = row.messageTypes?.map(name => exports.typeLabels[name]).filter(Boolean) || [];
    return { ...summary, statusLabel: exports.statusLabels[row.status], reasonLabel: describeReason(row.reason),
        channelLabel: row.direct ? '私聊' : group || (row.channelId ? `群 ${row.channelId}` : '会话未记录'),
        triggerLabel: exports.triggerLabels[row.trigger] || '未记录触发', typeLabels: types,
        elapsedMs: Math.max(0, row.updatedAt - row.at),
        events: detail ? events.map(describeTraceEvent).sort((a, b) => a.at - b.at) : undefined };
}
