"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.RUNTIME_CODES = void 0;
exports.eventKey = eventKey;
exports.recordRuntime = recordRuntime;
exports.observeMedia = observeMedia;
exports.readRuntimeEvents = readRuntimeEvents;
// MODULE: 低频系统状态变化只记录固定编号和有限对象，不接收日志、正文或错误原文。
const node_crypto_1 = require("node:crypto");
const node_fs_1 = require("node:fs");
const promises_1 = require("node:fs/promises");
const node_path_1 = require("node:path");
const process_state_1 = require("./process-state");
const { DATA_DIR } = require('../../core/constants');
exports.RUNTIME_CODES = Object.freeze({
    'service.ready': 'service', 'service.disposed': 'service', 'service.start_failed': 'service', 'service.stop_failed': 'service',
    'service.interrupted': 'service',
    'protocol.online': 'protocol', 'protocol.offline': 'protocol', 'protocol.connecting': 'protocol', 'protocol.stopped': 'protocol',
    'protocol.switched': 'protocol', 'protocol.switch_failed': 'protocol',
    'resource.critical': 'resource', 'resource.available': 'resource',
    'media.failed': 'media', 'media.available': 'media',
    'config.saved': 'config', 'config.failed': 'config', 'config.invalid': 'config', 'config.valid': 'config',
    'maintenance.enabled': 'config', 'maintenance.disabled': 'config',
    'push.report': 'message', 'push.report_notice': 'message', 'push.report_unknown': 'message',
    'push.reminder': 'message', 'push.reminder_failed': 'message',
});
const subjects = ['bot', 'onebot', 'napcat', 'sl', 'settings', 'trace', 'participation', 'memory', 'image', 'voice', 'file', 'report', 'reminder', 'throttle', 'maintenance'];
const root = (0, node_path_1.join)(DATA_DIR, 'message-trace');
const DAY = 86400000;
const LIMIT = 512 * 1024;
let cleanedDay = -1;
let writeFailed = false;
const mediaFailures = new Set();
function publishedName(day) { return `runtime-${day}.jsonl`; }
function prune(day) {
    if (cleanedDay === day)
        return;
    for (const name of (0, node_fs_1.readdirSync)(root)) {
        const match = /^runtime-(\d{1,8})\.jsonl$/.exec(name);
        if (match && Number(match[1]) < day - 3)
            (0, node_fs_1.unlinkSync)((0, node_path_1.join)(root, name));
    }
    cleanedDay = day;
}
function eventKey(value) {
    return (0, node_crypto_1.createHash)('sha256').update(value).digest('hex').slice(0, 24);
}
// 不同进程只追加单行，清理仅移除完全过期的分片。记录失败不得影响操作结果。
function recordRuntime(code, subject, account, taskId) {
    try {
        if (!Object.prototype.hasOwnProperty.call(exports.RUNTIME_CODES, code) || !subjects.includes(subject))
            return;
        const at = Date.now();
        const day = Math.floor(at / DAY);
        (0, node_fs_1.mkdirSync)(root, { recursive: true, mode: 0o700 });
        prune(day);
        const file = (0, node_path_1.join)(root, publishedName(day));
        if (((0, node_fs_1.statSync)(file, { throwIfNoEntry: false })?.size ?? 0) >= LIMIT)
            return;
        const row = { id: (0, node_crypto_1.randomBytes)(16).toString('hex'), code, at, subject };
        if (code === 'service.ready' || code === 'service.disposed')
            (0, process_state_1.recordProcessOwner)(row.id, at, code === 'service.disposed');
        if (account)
            row.account = eventKey(account);
        if (taskId)
            row.taskKey = eventKey(taskId);
        (0, node_fs_1.appendFileSync)(file, JSON.stringify(row) + '\n', { mode: 0o600 });
    }
    catch {
        writeFailed = true;
    }
}
function observeMedia(event, kind, taskId) {
    const subject = kind === 'media_voice_transcription' ? 'voice' : kind === 'media_file_analysis' ? 'file' : 'image';
    const id = typeof taskId === 'string' ? taskId : undefined;
    if (event === 'media_task_failed') {
        mediaFailures.add(subject);
        recordRuntime('media.failed', subject, undefined, id);
    }
    else if (event === 'media_task_done' && mediaFailures.delete(subject)) {
        recordRuntime('media.available', subject, undefined, id);
    }
}
async function readRuntimeEvents(now = Date.now()) {
    const rows = [];
    let incomplete = writeFailed;
    try {
        for (const { id, at } of (0, process_state_1.readInterruptedProcesses)(now))
            rows.push({ id, at, code: 'service.interrupted', subject: 'bot' });
    }
    catch {
        incomplete = true;
    }
    const day = Math.floor(now / DAY);
    for (let d = day - 3; d <= day; d++) {
        const file = (0, node_path_1.join)(root, publishedName(d));
        try {
            const size = (await (0, promises_1.stat)(file)).size;
            if (size >= LIMIT)
                incomplete = true;
            if (size > LIMIT + 4096)
                continue;
            const lines = (await (0, promises_1.readFile)(file, 'utf8')).split('\n');
            if (lines.pop())
                incomplete = true;
            for (const line of lines) {
                try {
                    const { id, code, at, subject, account, taskKey } = JSON.parse(line);
                    if (!Number.isSafeInteger(at) || Math.floor(at / DAY) !== d || !/^[a-f0-9]{32}$/.test(id) || !subjects.includes(subject) ||
                        !Object.prototype.hasOwnProperty.call(exports.RUNTIME_CODES, code) || [account, taskKey].some(key => key !== undefined && !/^[a-f0-9]{24}$/.test(key))) {
                        incomplete = true;
                        continue;
                    }
                    if (at > now - 3 * DAY && at <= now)
                        rows.push({ id, code, at, subject, account, taskKey });
                }
                catch {
                    incomplete = true;
                }
            }
        }
        catch (error) {
            if (error.code !== 'ENOENT')
                incomplete = true;
        }
    }
    return { rows, incomplete };
}
