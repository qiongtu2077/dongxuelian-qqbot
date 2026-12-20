"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.aggregateIncidents = aggregateIncidents;
exports.readIncidentEvidence = readIncidentEvidence;
exports.incidentHeader = incidentHeader;
exports.incidentStats = incidentStats;
// MODULE: 只按事件编号、对象和实际发生时间归并，不以知悉或静默推断恢复。
const management_runtime_1 = require("koishi-plugin-dongxuelian-ai/lib/public/management-runtime");
const trace_signals_1 = require("./trace-signals");
const { queryTraceOverview } = (0, management_runtime_1.loadManagementModule)('diagnostics.messageTrace');
const { readRuntimeEvents, eventKey } = (0, management_runtime_1.loadManagementModule)('diagnostics.runtimeEvents');
const gap = 30 * 60000;
const states = { service: '服务已恢复', fallback: '本次已恢复', quiet: '暂未再次发生', ongoing: '持续发生', open: '仍需处理', unknown: '结果未知', observed: '待观察' };
const settings = { service: 'control', protocol: 'control', model: 'ai-model-api', message: 'control', resource: 'resource', media: 'resource', config: 'settings' };
function summarizeIncident(cluster, now) {
    const { id, key, firstAt, lastAt, entries, resolvedAt } = cluster;
    const last = entries[entries.length - 1];
    const { category, code, objectLabel, title, reason, impact, action } = last;
    const traceIds = new Set();
    const groups = new Map();
    const failed = new Set();
    const recovered = new Map();
    let unknown = 0;
    for (const entry of entries) {
        const identity = entry.traceId || entry.id;
        if (entry.traceId)
            traceIds.add(entry.traceId);
        if (entry.group)
            groups.set(entry.group, (groups.get(entry.group) || 0) + 1);
        if (entry.failed)
            failed.add(identity);
        if (entry.unknown)
            unknown++;
        if (entry.recoveredMs !== undefined)
            recovered.set(identity, entry.recoveredMs);
    }
    const latestFailures = entries.some(entry => entry.failed && (!resolvedAt || entry.at > resolvedAt));
    const cleared = resolvedAt !== undefined && resolvedAt > lastAt;
    const fallback = !latestFailures && last.recoveredMs !== undefined;
    const repeat = entries.length > 1 && now - lastAt <= gap;
    const needsAction = !cleared && !fallback && !last.unknown && (latestFailures || (repeat && recovered.size < entries.length));
    const state = cleared ? 'service' : fallback ? 'fallback' : last.unknown ? 'unknown' : now - lastAt > gap ? 'quiet'
        : repeat ? 'ongoing' : needsAction ? 'open' : 'observed';
    const severity = !needsAction ? 'low' : category === 'service' || category === 'protocol' || failed.size >= 3 ? 'high' : 'medium';
    const recoveredMs = recovered.size ? Math.round([...recovered.values()].reduce((a, b) => a + b, 0) / recovered.size) : null;
    return { id, key, firstAt, lastAt, category, categoryLabel: trace_signals_1.categories[category], code, objectLabel, title, reason, impact, action,
        destination: settings[category], count: entries.length, failures: failed.size, recoveries: recovered.size, recoveredMs, unknown,
        resolvedAt: cleared ? resolvedAt : undefined, needsAction, state, stateLabel: states[state], severity, traceCount: traceIds.size,
        groups, traceIds, entries };
}
function aggregateIncidents(signals, now) {
    const current = new Map();
    const clusters = [];
    const recovered = new Map();
    for (const signal of signals) {
        if (signal.resolves)
            recovered.set(`${signal.resolves}|${signal.object}`, signal.at);
        if (!signal.fault)
            continue;
        const key = `${signal.code}|${signal.object}`;
        let group = current.get(key);
        if (!group || signal.at - group.lastAt > gap) {
            group = { id: eventKey(`${key}|${signal.id}`), key: eventKey(key), firstAt: signal.at, lastAt: signal.at, entries: [] };
            current.set(key, group);
            clusters.push(group);
        }
        group.entries.push(signal);
        group.lastAt = signal.at;
    }
    return clusters.map(group => {
        const signal = group.entries[0];
        const code = signal.category === 'model' ? 'model.*' : signal.code === 'service.interrupted' || signal.code === 'service.start_failed' ? 'service.*' : signal.code;
        group.resolvedAt = recovered.get(`${code}|${signal.object}`);
        return summarizeIncident(group, now);
    }).sort((a, b) => b.lastAt - a.lastAt || a.id.localeCompare(b.id));
}
async function loadEvidence() {
    const overview = await queryTraceOverview();
    const runtime = await readRuntimeEvents(overview.now);
    const signals = (0, trace_signals_1.collectSignals)(overview.observations, runtime.rows);
    const incidents = aggregateIncidents(signals, overview.now);
    const { now, timeZone, today, lastReceivedAt, lastConfirmedAt, dropped, removed, daily } = overview;
    return { now, timeZone, today, lastReceivedAt, lastConfirmedAt, dropped, removed, daily, incomplete: runtime.incomplete || overview.incomplete,
        incidents, activity: signals.filter(signal => signal.runtime).reverse() };
}
let inflight;
function readIncidentEvidence() {
    return inflight ?? (inflight = loadEvidence().finally(() => { inflight = undefined; }));
}
function incidentHeader(incident, known) {
    const { key, groups, traceIds, entries, ...header } = incident;
    return { ...header, known, groupCount: groups.size };
}
function incidentStats(incidents, from, to) {
    const groups = new Set();
    const classes = new Set();
    const items = incidents.filter(item => item.entries.some(e => e.at >= from && e.at < to));
    const bins = Array.from({ length: 12 }, (_, i) => ({ at: from + Math.floor(i * (to - from) / 12), count: 0 }));
    let count = 0, unknown = 0, recovered = 0, pending = 0;
    for (const item of items) {
        classes.add(item.category);
        if (item.needsAction)
            pending++;
        for (const event of item.entries) {
            if (event.at < from || event.at >= to)
                continue;
            if (event.group)
                groups.add(event.group);
            count++;
            if (event.unknown)
                unknown++;
            if (event.recoveredMs !== undefined)
                recovered++;
            bins[Math.min(11, Math.floor((event.at - from) * 12 / (to - from)))].count++;
        }
    }
    return { items, stats: { count, categories: classes.size, groups: groups.size, pending, unknown, recovered, bins } };
}
