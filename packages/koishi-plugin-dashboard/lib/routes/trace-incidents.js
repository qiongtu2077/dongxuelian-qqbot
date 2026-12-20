"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.routes = void 0;
exports.reminderRoutes = reminderRoutes;
const trace_signals_1 = require("../trace-signals");
const trace_incidents_1 = require("../trace-incidents");
const trace_receipts_1 = require("../trace-receipts");
const mobile_auth_1 = require("../mobile-auth");
const trace_query_1 = require("./trace-query");
const participation_1 = require("./participation");
const { requireAdmin } = require('../auth');
const { json, collectBody } = require('../utils');
const validId = /^[0-9a-f]{24}$/;
const route = '/dashboard/api/message-trace/';
function problem(res, error) {
    if (error instanceof RangeError || error instanceof SyntaxError)
        return json(res, { ok: false, message: '请检查筛选条件或异常编号。' }, 400);
    return json(res, { ok: false, incomplete: true, message: '异常记录暂不可用，请检查数据目录或查看原始日志。' }, 503);
}
function pageOf(items, params) {
    const text = params.get('page') ?? '1';
    if (!/^[1-9]\d{0,4}$/.test(text))
        throw new RangeError();
    const page = Number(text);
    return { items: items.slice((page - 1) * 50, page * 50), total: items.length, page, limit: 50 };
}
function names() {
    try {
        return (0, participation_1.readSavedGroupNames)();
    }
    catch {
        return {};
    }
}
async function read(req, res, path, url) {
    if (!requireAdmin(req, res))
        return;
    res.setHeader?.('Cache-Control', 'no-store');
    try {
        const { now, incidents, activity, timeZone, incomplete, daily } = await (0, trace_incidents_1.readIncidentEvidence)();
        const params = url.searchParams;
        const window = (0, trace_query_1.timeRange)(params, now);
        const info = { ok: true, timeZone, incomplete, window, categories: trace_signals_1.categories };
        const category = params.get('category');
        if (category && !Object.prototype.hasOwnProperty.call(trace_signals_1.categories, category))
            throw new RangeError();
        if (path === route + 'activity') {
            const rows = activity.filter(row => row.at >= window.from && row.at < window.to && (!category || row.category === category));
            const page = pageOf(rows, params);
            return json(res, { ...info, ...page, items: page.items.map(({ id, code, category, title, reason, impact, action, objectLabel, at, traceId }) => ({ id, code, category, title, reason, impact, action, objectLabel, at, traceId })) });
        }
        const known = (0, trace_receipts_1.knownIncidents)(incidents);
        if (path === route + 'incident') {
            const id = params.get('id') || '';
            if (!validId.test(id))
                throw new RangeError();
            const item = incidents.find(entry => entry.id === id);
            if (!item)
                return json(res, { ok: false, message: '未找到异常，关联明细可能已超过三天或因容量限制被清理。' }, 404);
            const labels = names();
            const groups = Array.from(item.groups, ([id, count]) => ({ id, count, name: labels[id] || `群 ${id}` })).sort((a, b) => b.count - a.count);
            return json(res, { ...info, item: (0, trace_incidents_1.incidentHeader)(item, known.has(id)), ...pageOf(groups, params) });
        }
        const base = incidents.filter(item => !category || item.category === category);
        const { items, stats } = (0, trace_incidents_1.incidentStats)(base, Math.min(window.to - 1, Math.max(window.from, now - 3 * 86400000)), window.to);
        const filter = params.get('filter') || 'all';
        if (!['all', 'pending', 'recovered', 'unknown', 'known'].includes(filter))
            throw new RangeError();
        const rows = items.filter(item => filter === 'all' || (filter === 'known' && known.has(item.id)) ||
            (filter === 'pending' && item.needsAction) || (filter === 'recovered' && ['service', 'fallback'].includes(item.state)) ||
            (filter === 'unknown' && item.state === 'unknown'));
        const page = pageOf(rows, params);
        return json(res, { ...info, ...page, items: page.items.map(item => (0, trace_incidents_1.incidentHeader)(item, known.has(item.id))), stats, daily });
    }
    catch (error) {
        problem(res, error);
    }
}
function acknowledge(req, res) {
    if (!requireAdmin(req, res))
        return;
    collectBody(req, res, async (text) => {
        try {
            const id = JSON.parse(text)?.id;
            if (typeof id !== 'string' || !validId.test(id))
                throw new RangeError();
            const { incidents } = await (0, trace_incidents_1.readIncidentEvidence)();
            const item = incidents.find(row => row.id === id);
            if (!item)
                return json(res, { ok: false, message: '异常不存在或已清理。' }, 404);
            (0, trace_receipts_1.markKnown)(item);
            json(res, { ok: true, item: (0, trace_incidents_1.incidentHeader)(item, true) });
        }
        catch (error) {
            problem(res, error);
        }
    }, { maxBytes: 1024 });
}
function reminderRoutes(identify) {
    async function handle(req, res, text) {
        const denied = () => json(res, { ok: false, code: 'DEVICE_REQUIRED', message: '需要有效的设备授权。' }, 403);
        try {
            res.setHeader?.('Cache-Control', 'no-store');
            const device = identify(req);
            if (!device)
                return denied();
            const { incidents, incomplete } = await (0, trace_incidents_1.readIncidentEvidence)();
            const current = identify(req);
            if (!current || device.instanceId !== current.instanceId || device.deviceId !== current.deviceId)
                return denied();
            if (text === undefined)
                return json(res, { ok: true, incomplete, ...(0, trace_receipts_1.pendingReminders)(device, incidents) });
            const ids = JSON.parse(text)?.ids;
            if (!Array.isArray(ids) || !ids.length || ids.length > 50 || new Set(ids).size !== ids.length || ids.some(id => typeof id !== 'string' || !validId.test(id)))
                throw new RangeError();
            json(res, { ok: true, ...(0, trace_receipts_1.confirmReminders)(device, incidents, ids) });
        }
        catch (error) {
            problem(res, error);
        }
    }
    return {
        'GET /dashboard/api/message-trace/reminders': (req, res) => handle(req, res),
        'POST /dashboard/api/message-trace/reminders/confirm': (req, res) => collectBody(req, res, body => handle(req, res, body), { maxBytes: 2048 }),
    };
}
exports.routes = {
    'GET /dashboard/api/message-trace/activity': read,
    'GET /dashboard/api/message-trace/incidents': read,
    'GET /dashboard/api/message-trace/incident': read,
    'POST /dashboard/api/message-trace/known': acknowledge,
    ...reminderRoutes(req => {
        const identity = (0, mobile_auth_1.mobileSession)(req);
        return identity ? { deviceId: identity.device.id, instanceId: identity.instanceId } : null;
    }),
};
