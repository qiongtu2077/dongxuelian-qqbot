"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.readInterruptedProcesses = readInterruptedProcesses;
exports.recordProcessOwner = recordProcessOwner;
// MODULE: 只以已登记进程确实不存在为异常退出证据，不将心跳延迟或权限拒绝当作停止。
const node_crypto_1 = require("node:crypto");
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
const { DATA_DIR } = require('../../core/constants');
const root = (0, node_path_1.join)(DATA_DIR, 'message-trace');
const file = (0, node_path_1.join)(root, 'process.json');
const observations = (0, node_path_1.join)(root, 'interrupted.json');
const ttl = 3 * 86400000;
function readState(path) {
    if (!(0, node_fs_1.statSync)(path, { throwIfNoEntry: false }))
        return undefined;
    if ((0, node_fs_1.statSync)(path).size > 1024 * 1024)
        throw new Error('process_state_too_large');
    return JSON.parse((0, node_fs_1.readFileSync)(path, 'utf8'));
}
function writeProcessState(path, value) {
    (0, node_fs_1.mkdirSync)(root, { recursive: true, mode: 0o700 });
    const temp = path + '.' + (0, node_crypto_1.randomBytes)(6).toString('hex') + '.tmp';
    try {
        (0, node_fs_1.writeFileSync)(temp, JSON.stringify(value), { flag: 'wx', mode: 0o600 });
        (0, node_fs_1.renameSync)(temp, path);
    }
    finally {
        (0, node_fs_1.rmSync)(temp, { force: true });
    }
}
function owner() {
    const value = readState(file);
    if (value && (!Number.isSafeInteger(value.pid) || value.pid < 1 || !Number.isSafeInteger(value.at) ||
        !/^[a-f0-9]{32}$/.test(value.id) || typeof value.disposed !== 'boolean'))
        throw new Error('process_state_invalid');
    return value;
}
function readInterruptedProcesses(now) {
    const raw = readState(observations);
    if (raw && (!Array.isArray(raw) || raw.some(row => !Number.isSafeInteger(row.at) || !/^[a-f0-9]{32}$/.test(row.id))))
        throw new Error('process_exit_invalid');
    const previous = (raw || []).filter(row => row.at > now - ttl);
    const current = owner();
    if (current && !current.disposed && !previous.some(row => row.id === current.id)) {
        try {
            process.kill(current.pid, 0);
        }
        catch (error) {
            if (error.code === 'ESRCH') {
                previous.push({ id: current.id, at: now });
                if (previous.length > 1000)
                    previous.shift();
                writeProcessState(observations, previous);
            }
        }
    }
    return previous;
}
function recordProcessOwner(id, at, disposed) {
    if (disposed) {
        const current = owner();
        if (current?.pid === process.pid)
            writeProcessState(file, { ...current, disposed: true });
    }
    else {
        readInterruptedProcesses(at);
        writeProcessState(file, { pid: process.pid, id, at, disposed: false });
    }
}
