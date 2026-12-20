"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.routes = void 0;
exports.timeRange = timeRange;
const management_runtime_1 = require("koishi-plugin-dongxuelian-ai/lib/public/management-runtime");
const trace_language_1 = require("../trace-language");
const participation_1 = require("./participation");
const trace_incidents_1 = require("../trace-incidents");
const trace_receipts_1 = require("../trace-receipts");
const { requireAdmin } = require('../auth');
const { json } = require('../utils');
const { queryMessageTraces, copyMessageTrace } = (0, management_runtime_1.loadManagementModule)('diagnostics.messageTrace');
const ranges = ['10m', '1h', 'today', 'yesterday', 'custom', 'all'];
const metrics = ['received', 'replied', 'failed', 'latency', 'unknown', 'partial'];
const retention = { skippedHours: 24, otherHours: 72, statisticsDays: 30, maxRecords: 30000, maxBytes: 100 * 1024 * 1024 };
const missing = '当前时间范围内未找到对应的消息接收记录。请检查账号在线状态、协议连接、消息参与设置及记录保留范围。';
const invalid = '请检查时间范围、页码和筛选条件。';
const traceId = /^(?:[a-f0-9]{32}|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/;
function choice(params, name, allowed) {
    const value = params.get(name);
    if (value === null)
        return undefined;
    if (!allowed.includes(value))
        throw new RangeError(invalid);
    return value;
}
function integer(params, name) {
    const value = params.get(name);
    if (value === null)
        return undefined;
    if (!/^\d{1,15}$/.test(value))
        throw new RangeError(invalid);
    return Number(value);
}
function timeRange(params, now) {
    const range = choice(params, 'range', ranges) || 'all';
    const snapshot = integer(params, 'snapshot') ?? now;
    if (snapshot > now)
        throw new RangeError(invalid);
    const today = new Date(snapshot);
    const start = today.setHours(0, 0, 0, 0);
    const previous = today.setDate(today.getDate() - 1);
    let from = 0, to = snapshot + 1;
    if (range === '10m')
        from = snapshot - 600000;
    if (range === '1h')
        from = snapshot - 3600000;
    if (range === 'today')
        from = start;
    if (range === 'yesterday') {
        from = previous;
        to = Math.min(start, to);
    }
    if (range === 'custom') {
        from = integer(params, 'from') ?? NaN;
        to = Math.min(integer(params, 'to') ?? NaN, to);
    }
    if (!(to > from))
        throw new RangeError(invalid);
    return { from, to, snapshot };
}
function parseQuery(params) {
    const session = choice(params, 'session', ['group', 'private']);
    const page = integer(params, 'page') ?? 1;
    const status = choice(params, 'status', Object.keys(trace_language_1.statusLabels));
    const metric = choice(params, 'metric', metrics);
    const showAll = choice(params, 'all', ['0', '1']) === '1';
    const query = { status, page, metric, includeSkipped: showAll || metric === 'received',
        direct: session ? session === 'private' : undefined,
        messageType: choice(params, 'messageType', Object.keys(trace_language_1.typeLabels)), trigger: choice(params, 'trigger', Object.keys(trace_language_1.triggerLabels)) };
    for (const name of ['channelId', 'sender', 'reason', 'taskId']) {
        const value = params.get(name)?.trim();
        if (value && (value.length > 128 || /[\u0000-\u001f]/.test(value)))
            throw new RangeError(invalid);
        if (value)
            query[name] = value;
    }
    if (page < 1 || page > 600)
        throw new RangeError(invalid);
    return query;
}
function groupLabels() {
    try {
        return (0, participation_1.readSavedGroupNames)();
    }
    catch {
        return {};
    }
}
async function list(params) {
    const now = Date.now();
    const window = timeRange(params, now);
    const query = parseQuery(params);
    if (params.has('incident')) {
        const id = params.get('incident') || '';
        if (!/^[a-f0-9]{24}$/.test(id))
            throw new RangeError(invalid);
        const { incidents } = await (0, trace_incidents_1.readIncidentEvidence)();
        query.ids = incidents.find(item => item.id === id)?.traceIds ?? new Set();
        query.includeSkipped = true;
    }
    const { daily, items, ...info } = await queryMessageTraces({ ...query, from: window.from, to: window.to });
    const groups = groupLabels();
    const day = new Intl.DateTimeFormat('sv-SE');
    const anonymousDays = daily.filter(item => item.day >= day.format(window.from) && item.day <= day.format(window.to - 1));
    return { ...info, items: items.map(row => (0, trace_language_1.presentTrace)(row, groups, false)), window, retention,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, anonymousDays: anonymousDays.map(({ day, anonymous }) => ({ day, anonymous })),
        message: items.length ? '' : missing, filters: { statusLabels: trace_language_1.statusLabels, triggerLabels: trace_language_1.triggerLabels, typeLabels: trace_language_1.typeLabels, reasonLabels: trace_language_1.reasonLabels } };
}
async function getTrace(req, res, pathname, url) {
    if (!requireAdmin(req, res))
        return;
    res.setHeader?.('Cache-Control', 'no-store');
    try {
        const params = url.searchParams;
        if (pathname.endsWith('/list'))
            return json(res, { ok: true, ...await list(params) });
        if (pathname.endsWith('/today')) {
            const { now, timeZone, today, lastReceivedAt, lastConfirmedAt, incomplete, dropped, removed, daily, incidents } = await (0, trace_incidents_1.readIncidentEvidence)();
            const known = (0, trace_receipts_1.knownIncidents)(incidents);
            const focus = incidents.filter(item => item.needsAction && !known.has(item.id))
                .sort((a, b) => Number(b.severity === 'high') - Number(a.severity === 'high')).slice(0, 3).map(item => (0, trace_incidents_1.incidentHeader)(item, false));
            return json(res, { ok: true, now, timeZone, today, lastReceivedAt, lastConfirmedAt, incomplete, dropped, removed, daily, focus, retention });
        }
        const id = params.get('id') || '';
        if (!traceId.test(id) || params.getAll('id').length !== 1)
            throw new RangeError(invalid);
        if (pathname.endsWith('/copy')) {
            const text = await copyMessageTrace(id);
            return text ? json(res, { ok: true, text }) : json(res, { ok: false, message: missing, retention }, 404);
        }
        const { items, incomplete, dropped, removed } = await queryMessageTraces({ id });
        const info = { incomplete, dropped, removed, retention };
        if (!items.length)
            return json(res, { ok: false, message: missing, ...info }, 404);
        const { incidents } = await (0, trace_incidents_1.readIncidentEvidence)();
        const related = incidents.filter(item => item.traceIds.has(id)).map(({ id, title, stateLabel }) => ({ id, title, stateLabel }));
        json(res, { ok: true, item: (0, trace_language_1.presentTrace)(items[0], groupLabels(), true), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, related, ...info });
    }
    catch (error) {
        if (error instanceof RangeError)
            return json(res, { ok: false, message: invalid }, 400);
        json(res, { ok: false, incomplete: true, message: '追踪暂时无法读取，可切换至原始日志。', retention }, 503);
    }
}
exports.routes = {
    'GET /dashboard/api/message-trace/list': getTrace,
    'GET /dashboard/api/message-trace/detail': getTrace,
    'GET /dashboard/api/message-trace/copy': getTrace,
    'GET /dashboard/api/message-trace/today': getTrace,
};
