"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.controlId = exports.controlActions = exports.MOBILE_ROOT = void 0;
exports.readMobileRegistry = readMobileRegistry;
exports.updateMobileRegistry = updateMobileRegistry;
// MODULE: 通用设备认证持久层，仅在私有数据目录内原子更新，事务不进行异步等待。
const node_fs_1 = require("node:fs");
const node_crypto_1 = require("node:crypto");
const node_path_1 = require("node:path");
const { DATA_DIR } = require('./paths');
exports.MOBILE_ROOT = (0, node_path_1.join)(DATA_DIR, 'lianboard-devices');
const file = (0, node_path_1.join)(exports.MOBILE_ROOT, 'registry.json');
const lock = (0, node_path_1.join)(exports.MOBILE_ROOT, 'registry.lock');
exports.controlActions = ['start', 'stop', 'restart', 'maintenance', 'rate', 'private', 'group', 'protocol', 'protocolRestart', 'connect'];
exports.controlId = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
// --- 持久化授权边界 --- //
const registryLimit = 1024 * 1024;
const digestPattern = /^[0-9a-f]{64}$/;
// 仅读取符合当前版本契约的授权。避免用字符串时间、重复会话或丢失的撤销标志放行请求。
function checkRegistry(data) {
    if (data?.version !== 1 || !Array.isArray(data.devices) || !Array.isArray(data.pairings) || !Array.isArray(data.sessions) ||
        !Array.isArray(data.audits) || !data.failures || typeof data.failures !== 'object' || Array.isArray(data.failures) ||
        !Number.isInteger(data.maxDevices) || data.maxDevices < 1 || data.maxDevices > 100)
        throw new Error('设备记录格式无效');
    const identities = new Set();
    for (const device of data.devices) {
        if (!device || typeof device.key !== 'string' || (0, node_crypto_1.createHash)('sha256').update(device.key).digest('hex') !== device.id ||
            identities.has(device.id) || !Number.isSafeInteger(device.boundAt) || !Number.isSafeInteger(device.lastSeen) ||
            (device.revokedAt !== undefined && (!Number.isSafeInteger(device.revokedAt) || device.revokedAt <= 0)) ||
            (device.legacy !== undefined && !digestPattern.test(device.legacy)))
            throw new Error('设备身份记录无效');
        identities.add(device.id);
    }
    // 旧设备没有控制记录。拒绝损坏或重复的回执，以免将重放误当新命令。
    if (data.controls !== undefined) {
        if (!Array.isArray(data.controls) || data.controls.length > 128)
            throw new Error('控制记录格式无效');
        const ids = new Set();
        for (const row of data.controls) {
            if (!row || !exports.controlId.test(row.id) || ids.has(row.id) || !exports.controlActions.includes(row.action) ||
                !digestPattern.test(row.actor) || !digestPattern.test(row.digest) || !Number.isSafeInteger(row.at) ||
                !Number.isSafeInteger(row.owner) || row.owner <= 0 || !['running', 'confirmed', 'failed', 'unknown'].includes(row.state) ||
                !Array.isArray(row.steps) || !row.steps.every(step => typeof step === 'string'))
                throw new Error('控制回执无效');
            ids.add(row.id);
        }
    }
    const sessions = new Set();
    for (const session of data.sessions) {
        if (!session || !identities.has(session.deviceId) || !digestPattern.test(session.hash) || sessions.has(session.hash) ||
            !Number.isSafeInteger(session.expiresAt) || !Number.isSafeInteger(session.adminUntil) ||
            session.adminUntil < 0 || session.adminUntil > session.expiresAt ||
            (session.tools !== undefined && session.tools !== true) ||
            (session.adminStamp !== undefined && !digestPattern.test(session.adminStamp)))
            throw new Error('设备会话记录无效');
        sessions.add(session.hash);
    }
    for (const pair of data.pairings) {
        if (!pair || !/^[a-f0-9]{32}$/.test(pair.id) || !digestPattern.test(pair.hash) ||
            !Number.isSafeInteger(pair.expiresAt) || !Number.isSafeInteger(pair.createdAt) ||
            (pair.cancelled !== undefined && typeof pair.cancelled !== 'boolean') ||
            (pair.deviceId !== undefined && (!identities.has(pair.deviceId) || pair.keyHash !== pair.deviceId)) ||
            (pair.legacy !== undefined && (!digestPattern.test(pair.legacy) || !pair.keyHash || !digestPattern.test(pair.keyHash))) ||
            (pair.keyHash !== undefined && !pair.legacy && !pair.deviceId))
            throw new Error('配对记录无效');
    }
    for (const [key, item] of Object.entries(data.failures)) {
        if (!digestPattern.test(key) || !item || ![item.first, item.count, item.until].every(Number.isSafeInteger) ||
            item.count < 1 || item.until < 0)
            throw new Error('设备登录锁定记录无效');
    }
}
// 注册表不存在时使用初始状态，已存在但无法读取的文件绝不当成空目录。
function readMobileRegistry() {
    const stat = (0, node_fs_1.lstatSync)(file, { throwIfNoEntry: false });
    if (!stat)
        return { version: 1, maxDevices: 10, devices: [], pairings: [], sessions: [], audits: [], failures: {} };
    if (!stat.isFile() || stat.size > registryLimit)
        throw new Error('设备记录路径或容量无效');
    let data;
    try {
        data = JSON.parse((0, node_fs_1.readFileSync)(file, 'utf8'));
    }
    catch {
        throw new Error('设备记录无法读取');
    }
    checkRegistry(data);
    return data;
}
// 只发布下次仍可读取的完整快照；磁盘故障、超过上限或更新冲突均保留原注册表。
function updateMobileRegistry(fn) {
    (0, node_fs_1.mkdirSync)(exports.MOBILE_ROOT, { recursive: true, mode: 0o700 });
    try {
        (0, node_fs_1.mkdirSync)(lock, { mode: 0o700 });
    }
    catch {
        throw new Error('设备记录正在更新，请稍后重试；异常退出后检查 registry.lock');
    }
    const temporary = file + '.' + (0, node_crypto_1.randomBytes)(8).toString('hex') + '.tmp';
    try {
        (0, node_fs_1.writeFileSync)((0, node_path_1.join)(lock, 'owner.json'), JSON.stringify({ pid: process.pid, at: Date.now() }), { mode: 0o600, flag: 'wx' });
        const data = readMobileRegistry();
        const now = Date.now();
        data.pairings = data.pairings.filter(item => item.expiresAt > now);
        data.sessions = data.sessions.filter(item => item.expiresAt > now && data.devices.some(device => device.id === item.deviceId && !device.revokedAt));
        data.audits = data.audits.filter(item => item.at > now - 30 * 86400000).slice(-999);
        for (const key of Object.keys(data.failures))
            if (Math.max(data.failures[key].until, data.failures[key].first + 300000) <= now)
                delete data.failures[key];
        const result = fn(data);
        checkRegistry(data);
        const content = JSON.stringify(data);
        if (Buffer.byteLength(content) > registryLimit)
            throw new Error('设备记录超过容量上限');
        (0, node_fs_1.writeFileSync)(temporary, content, { flag: 'wx', mode: 0o600 });
        (0, node_fs_1.renameSync)(temporary, file);
        return result;
    }
    finally {
        (0, node_fs_1.rmSync)(temporary, { force: true });
        (0, node_fs_1.rmSync)(lock, { recursive: true, force: true });
    }
}
