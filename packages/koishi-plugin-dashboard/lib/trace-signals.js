"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.categories = void 0;
exports.describeRuntime = describeRuntime;
exports.collectSignals = collectSignals;
// MODULE: 仅从固定状态编号与请求证据生成中文动态和异常，不读取原始日志。
const management_runtime_1 = require("koishi-plugin-dongxuelian-ai/lib/public/management-runtime");
const trace_language_1 = require("./trace-language");
const { RUNTIME_CODES, readRuntimeEvents } = (0, management_runtime_1.loadManagementModule)('diagnostics.runtimeEvents');
const { queryTraceOverview } = (0, management_runtime_1.loadManagementModule)('diagnostics.messageTrace');
exports.categories = { service: '服务', protocol: '协议', model: '模型', message: '消息', resource: '资源', media: '媒体', config: '配置' };
const unknown = '原因暂未确定';
const templates = {
    'service.ready': ['机器人插件已就绪', '启动初始化完成', '可以接收协议分发的消息', '账号是否在线请看协议状态'],
    'service.disposed': ['机器人插件已卸载', unknown, '该实例已停止处理新消息', '若非计划内操作，请检查进程状态'],
    'service.interrupted': ['观测到机器人进程停止', '已登记进程不存在，未记录正常卸载', '机器人可能无法处理消息', '检查进程与系统退出日志；时间为首次发现时刻'],
    'service.start_failed': ['机器人启动失败', '启动脚本不可用或执行失败', '服务可能无法接收消息', '检查部署目录和进程启动日志'],
    'service.stop_failed': ['停止机器人失败', unknown, '进程可能仍在运行', '核对进程状态，避免重复启停'],
    'protocol.online': ['协议已上线', '适配器确认在线', '协议恢复消息收发能力', '无需操作'],
    'protocol.offline': ['协议离线', unknown, '可能收不到新消息或无法发送回复', '检查账号登录与协议连接'],
    'protocol.connecting': ['协议正在连接', '适配器发起连接', '尚未确认在线', '等待上线，长时间未连接请核对账号'],
    'protocol.stopped': ['协议已主动停止', '适配器执行了停止流程', '该连接不再收发消息', '按需重新启动协议'],
    'protocol.switched': ['协议服务已切换', '控制台完成服务切换', '新服务可能仍需登录', '核对账号和在线状态'],
    'protocol.switch_failed': ['协议切换失败', unknown, '目标服务未确认启动', '检查原服务是否恢复和目标服务日志'],
    'resource.critical': ['可用内存进入红档', '资源调度器报告内存紧张', '部分任务可能暂停或被拒绝', '检查当前内存和运行任务'],
    'resource.available': ['可用内存已退出红档', '资源调度器采样已离开红档', '仍可能有其他运行限制', '在资源中心核对当前策略'],
    'media.failed': ['媒体任务失败', unknown, '相应媒体内容可能无法使用', '检查媒体队列、来源和处理服务'],
    'media.available': ['媒体处理已有成功记录', '同类媒体任务随后处理完成', '不代表失败的历史任务已经补发', '按需复核原任务'],
    'config.saved': ['配置已保存', '配置文件写入成功', '相应配置已更新', '运行状态以实际回读为准'],
    'config.failed': ['配置保存失败', unknown, '新配置未确认生效', '检查目录权限和事务恢复结果'],
    'config.invalid': ['配置读取失败', '无法读取或校验配置', '受影响功能已暂停或拒绝处理', '检查配置格式、路径和权限'],
    'config.valid': ['配置读取恢复', '配置已重新通过校验', '相关功能恢复按配置判定', '无需操作'],
    'maintenance.enabled': ['已开启维护', '控制台写入维护标志', '正常交互受到限制', '维护结束后关闭维护模式'],
    'maintenance.disabled': ['已关闭维护', '维护标志已移除', '恢复正常参与判定', '无需操作'],
    'push.report': ['日报发送已确认', '所有分段取得协议回执', '本次日报投递完成', '无需操作'],
    'push.report_notice': ['日报失败提示已投递', '日报未生成，失败提示取得回执', '收到的是提示，不是完整日报', '查看日报任务记录'],
    'push.report_unknown': ['日报发送结果未知', '未取得完整回执', '部分内容可能已送达', '先核实原消息，不要重复发送'],
    'push.reminder': ['定时提醒已提交', '定时推送接口返回成功', '不代表对方已读', '无需操作'],
    'push.reminder_failed': ['定时提醒未完成', unknown, '该提醒可能未送达', '检查发送权限和任务记录'],
};
const subjects = { bot: '机器人', onebot: 'OneBot', napcat: 'NapCat', sl: 'SnowLuma', settings: '控制台配置',
    trace: '追踪设置', participation: '参与设置', memory: '资源策略', image: '图片', file: '文件', voice: '语音', report: '群聊日报', reminder: '定时提醒', throttle: '回复频率', maintenance: '维护模式' };
const fixes = {
    'service.ready': 'service.*', 'service.disposed': 'service.stop_failed', 'protocol.online': 'protocol.offline',
    'protocol.switched': 'protocol.switch_failed', 'resource.available': 'resource.critical', 'media.available': 'media.failed',
    'config.saved': 'config.failed', 'config.valid': 'config.invalid', 'push.report': 'push.report_unknown', 'push.reminder': 'push.reminder_failed',
};
const faults = new Set([...Object.values(fixes), 'service.start_failed', 'service.interrupted']);
function describeRuntime(row) {
    const [title, reason, impact, action] = templates[row.code];
    const uncertain = row.code === 'push.report_unknown';
    return { id: row.id, at: row.at, code: row.code, category: RUNTIME_CODES[row.code], object: row.subject + (row.account || ''),
        objectLabel: subjects[row.subject], title, reason, impact, action, runtime: true, resolves: fixes[row.code],
        fault: faults.has(row.code), failed: faults.has(row.code) && !uncertain, unknown: uncertain };
}
function messageFault(row) {
    const { id, at, updatedAt, status, reason, failed, group } = row;
    const base = { id, at: updatedAt || at, traceId: id, group, failed, reason: (0, trace_language_1.describeReason)(reason), fault: true };
    if (['queue_full', 'resource_rejected', 'resource_notice', 'cleanup_failed'].includes(reason)) {
        return { ...base, code: `resource.${reason}`, category: 'resource', object: group || 'private', objectLabel: group ? '群聊队列' : '私聊队列',
            title: reason === 'queue_full' ? '消息队列已满' : '资源策略限制处理', impact: '部分消息无法进入正常处理流程', action: '检查队列积压和资源限制' };
    }
    if (reason === 'media_failed')
        return { ...base, code: 'media.input_failed', category: 'media', object: 'input', objectLabel: '输入媒体',
            title: '媒体内容处理失败', impact: '未能生成正常回复', action: '检查关联消息的媒体处理阶段' };
    if (status === 'unknown' && reason !== 'send_result_unknown' && reason !== 'restart')
        return;
    if (!failed && status !== 'partial' && status !== 'unknown')
        return;
    const title = status === 'unknown' ? '回复送达结果未知' : status === 'partial' ? '回复仅部分成功' : status === 'send_failed' ? '回复发送失败' : '回复未完成';
    return { ...base, code: `message.${reason}`, category: 'message', object: 'reply', objectLabel: '消息回复', title,
        impact: status === 'unknown' ? '消息可能已经送达' : status === 'partial' ? '部分分段未送达' : '未确认完整的正常回复',
        unknown: status === 'unknown', action: status === 'unknown' ? '先核实协议回执，避免重复发送' : '查看关联消息的模型和发送记录' };
}
function modelSignals(row) {
    const signals = [];
    const events = row.signals || [];
    for (const [i, event] of events.entries()) {
        if (event.code !== 'model.failure' && event.code !== 'model.empty' && event.code !== 'model.success')
            continue;
        if (event.reason === 'CANCELLED')
            continue;
        const object = [event.provider, event.model].join(':');
        const objectLabel = [event.provider, event.model].filter(Boolean).join(' / ') || '未记录模型';
        const base = { id: `${row.id}-${i}`, at: event.at, object, objectLabel, traceId: row.id, group: row.group, category: 'model' };
        if (event.code === 'model.success') {
            if (event.model && event.provider)
                signals.push({ ...base, code: 'model.success', resolves: 'model.*', title: '', reason: '', impact: '', action: '' });
            if (event.fallback && row.status === 'recovered' && events.some(e => e.requestId === event.requestId && (e.code === 'model.failure' || e.code === 'model.empty'))) {
                signals.push({ ...base, id: `${base.id}-backup`, at: row.firstConfirmedAt ?? row.updatedAt, runtime: true, code: 'model.backup', title: '备用模型接管成功',
                    reason: '同一请求中的前序模型未成功', impact: '本次正常回复已获协议确认', action: '本次无需处理，频繁发生时检查主模型' });
            }
            continue;
        }
        const recovered = row.status === 'recovered' && !!event.requestId && events.slice(i + 1).some(e => e.requestId === event.requestId && e.code === 'model.success' && e.fallback);
        const code = event.reason || (event.code === 'model.empty' ? 'EMPTY_RESPONSE' : 'UNCLASSIFIED');
        const reason = (0, trace_language_1.describeReason)(code);
        signals.push({ ...base, code: `model.${code}`, fault: true, failed: row.failed, reason, title: reason === unknown ? '模型请求失败' : reason,
            impact: recovered ? '备用模型完成了本次回复' : row.failed ? '本次回复未完成' : '模型尝试未成功，最终结果请查看关联记录',
            action: '检查供应商状态、网络和备用模型配置', recoveredMs: recovered && row.firstConfirmedAt !== undefined ? row.firstConfirmedAt - row.at : undefined });
    }
    return signals;
}
function collectSignals(observations, events) {
    const signals = [];
    const tasks = new Map();
    const latest = new Map();
    for (const row of observations) {
        for (const key of row.taskKeys || [])
            if (!tasks.has(key))
                tasks.set(key, row);
        // 同一模型的成功仅用于判断此后是否恢复，无需为每条普通成功回复构建动态。
        const single = row.signals?.length === 1 ? row.signals[0] : undefined;
        if (single?.code === 'model.success' && row.status === 'replied') {
            const key = `${single.provider}:${single.model}`;
            if ((latest.get(key)?.signals?.[0].at ?? 0) < single.at)
                latest.set(key, row);
            continue;
        }
        const models = modelSignals(row);
        signals.push(...models);
        const failure = messageFault(row);
        if (failure && !(['chat_failed', 'empty_response', 'quota_exhausted'].includes(row.reason) && models.some(s => s.fault)))
            signals.push(failure);
    }
    for (const row of latest.values())
        signals.push(...modelSignals(row));
    for (const event of events) {
        const signal = describeRuntime(event);
        const trace = event.taskKey && tasks.get(event.taskKey);
        if (trace) {
            signal.traceId = trace.id;
            signal.group = trace.group;
        }
        signals.push(signal);
    }
    return signals.sort((a, b) => a.at - b.at);
}
