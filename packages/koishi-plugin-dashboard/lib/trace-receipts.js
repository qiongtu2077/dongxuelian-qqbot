"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.knownIncidents = knownIncidents;
exports.markKnown = markKnown;
exports.pendingReminders = pendingReminders;
exports.confirmReminders = confirmReminders;
exports.forgetReminders = forgetReminders;
// MODULE: 独立控制台进程原子保存全局知悉和设备提醒回执，不授予设备身份。
const node_fs_1 = require("node:fs");
const node_crypto_1 = require("node:crypto");
const node_path_1 = require("node:path");
const management_runtime_1 = require("koishi-plugin-dongxuelian-ai/lib/public/management-runtime");
const { DATA_DIR } = require('./paths');
const { eventKey } = (0, management_runtime_1.loadManagementModule)('diagnostics.runtimeEvents');
const dir = (0, node_path_1.join)(DATA_DIR, 'message-trace');
const ttl = 3 * 86400000;
function fileFor(device) {
    if (!device)
        return (0, node_path_1.join)(dir, 'known.json');
    return (0, node_path_1.join)(dir, `notified-${eventKey(JSON.stringify([device.instanceId, device.deviceId]))}.json`);
}
function load(device) {
    try {
        const state = JSON.parse((0, node_fs_1.readFileSync)(fileFor(device), 'utf8'));
        if (!Array.isArray(state.receipts) || state.receipts.some(entry => !Number.isSafeInteger(entry.at) || !Number.isSafeInteger(entry.lastAt) ||
            !/^[0-9a-f]{24}$/.test(entry.id) || !/^[0-9a-f]{24}$/.test(entry.key)))
            throw new Error('无效回执');
        state.receipts = state.receipts.filter(item => item.at > Date.now() - ttl);
        return state;
    }
    catch (error) {
        if (error.code === 'ENOENT')
            return { cursor: null, receipts: [] };
        throw error;
    }
}
// 最早一条明细轮转后组编号可能改变，保留的相同对象时间段仍认作同一组。
function matches(entry, item) {
    return entry.id === item.id || (entry.key === item.key && item.firstAt <= entry.lastAt && item.lastAt >= entry.lastAt);
}
function recorded(incidents, receipts) {
    const byKey = new Map();
    for (const entry of receipts) {
        const list = byKey.get(entry.key) || [];
        list.push(entry);
        byKey.set(entry.key, list);
    }
    return new Set(incidents.filter(item => byKey.get(item.key)?.some(entry => matches(entry, item))).map(item => item.id));
}
function save(items, device) {
    const state = load(device);
    let changed = false;
    for (const item of items) {
        const existing = state.receipts.find(entry => matches(entry, item));
        if (existing && existing.lastAt >= item.lastAt)
            continue;
        if (existing) {
            existing.lastAt = item.lastAt;
            existing.at = Date.now();
        }
        else
            state.receipts.push({ id: item.id, key: item.key, at: Date.now(), lastAt: item.lastAt });
        state.cursor = item.id;
        changed = true;
    }
    if (!changed)
        return state;
    (0, node_fs_1.mkdirSync)(dir, { recursive: true, mode: 0o700 });
    const file = fileFor(device);
    const tmp = file + '.' + (0, node_crypto_1.randomUUID)() + '.tmp';
    try {
        (0, node_fs_1.writeFileSync)(tmp, JSON.stringify(state), { mode: 0o600, flag: 'wx' });
        (0, node_fs_1.renameSync)(tmp, file);
    }
    finally {
        (0, node_fs_1.rmSync)(tmp, { force: true });
    }
    return state;
}
function knownIncidents(incidents) { return recorded(incidents, load().receipts); }
function markKnown(item) { save([item]); }
/** 同时返回本设备已签收且仍需处理的编号，供手机撤下已知悉或已恢复的通知。 */
function pendingReminders(device, incidents) {
    const known = knownIncidents(incidents);
    const { cursor, receipts } = load(device);
    const delivered = recorded(incidents, receipts);
    const pending = incidents.filter(item => item.needsAction && !known.has(item.id));
    const active = pending.filter(item => delivered.has(item.id)).map(item => item.id);
    const items = pending.filter(item => !delivered.has(item.id))
        .reverse().slice(0, 50).map(({ id, category, count }) => ({ id, category, count }));
    return { cursor, items, active };
}
function confirmReminders(device, incidents, ids) {
    const selected = incidents.filter(item => ids.includes(item.id)).reverse();
    if (selected.length !== ids.length)
        throw new RangeError('异常编号已过期');
    return { cursor: save(selected, device).cursor };
}
function forgetReminders(device) { (0, node_fs_1.rmSync)(fileFor(device), { force: true }); }
