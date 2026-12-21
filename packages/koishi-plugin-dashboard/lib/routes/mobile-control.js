"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.routes = void 0;
exports.hostCpu = hostCpu;
exports.connectionEvidence = connectionEvidence;
const node_crypto_1 = require("node:crypto");
const node_fs_1 = require("node:fs");
const node_os_1 = require("node:os");
const node_path_1 = require("node:path");
const management_runtime_1 = require("koishi-plugin-dongxuelian-ai/lib/public/management-runtime");
const mobile_auth_1 = require("../mobile-auth");
const mobile_state_1 = require("../mobile-state");
const protocol_runtime_1 = require("../protocol-runtime");
const snowluma_client_1 = require("../snowluma-client");
const participation_1 = require("./participation");
const bot = require("./bot");
const { DATA_DIR } = require('../paths');
const { requireAdmin } = require('../auth');
const { collectBody, json } = require('../utils');
const policy = (0, management_runtime_1.loadManagementModule)('core.participationPolicy');
const { recordRuntime } = (0, management_runtime_1.loadManagementModule)('diagnostics.runtimeEvents');
const maintenance = (0, node_path_1.join)(DATA_DIR, 'ai-paused.txt');
const throttle = (0, node_path_1.join)(DATA_DIR, 'ai-throttle-config.json');
const botUnit = 'lian-koishi.service';
const executing = new Set();
// --- 进程、账号与主机采样 --- //
/** 使用两次主机累计时间的差值，不将系统负载或进程 CPU 时间当作利用率。 */
function sampleCpu() {
    return (0, node_os_1.cpus)().reduce((sum, cpu) => {
        sum.idle += cpu.times.idle;
        sum.total += Object.values(cpu.times).reduce((a, b) => a + b, 0);
        return sum;
    }, { idle: 0, total: 0 });
}
let previous = sampleCpu();
let sampledAt = Date.now();
let percent = null;
/** 同一秒的客户端共享样本。 */
function hostCpu() {
    const now = Date.now();
    if (now - sampledAt >= 1000) {
        const next = sampleCpu();
        const total = next.total - previous.total;
        const idle = next.idle - previous.idle;
        percent = total > 0 && idle >= 0 && idle <= total ? Math.round(1000 * (1 - idle / total)) / 10 : null;
        previous = next;
        sampledAt = now;
    }
    return { percent, sampledAt };
}
/** 状态证据过期后不继续显示在线。机器人的当前进程必须仍存在。 */
function connectionEvidence(now) {
    const qq = bot.readKoishiSelfId();
    const unknown = { masked: qq ? '••••' + qq.slice(-3) : '', adapter: 'unknown', account: 'unknown', uptimeMs: null };
    try {
        const row = JSON.parse((0, node_fs_1.readFileSync)((0, node_path_1.join)(DATA_DIR, 'bot-connection.json'), 'utf8'));
        if (!Number.isSafeInteger(row.pid) || row.pid <= 0 || !Number.isSafeInteger(row.at) || row.at > now ||
            now - row.at > 75000 || !Number.isSafeInteger(row.startedAt) || row.startedAt > row.at ||
            !['connected', 'connecting', 'offline', 'unknown'].includes(row.adapter) ||
            !['unknown', 'online', 'offline', 'mismatch'].includes(row.account))
            return unknown;
        process.kill(row.pid, 0);
        return { masked: /^••••\d{1,3}$/.test(row.masked) ? row.masked : unknown.masked,
            adapter: row.adapter, account: row.account, uptimeMs: now - row.startedAt };
    }
    catch {
        return unknown;
    }
}
// --- 配置快照和签收事务 --- //
/** 读取与网页共享的配置，损坏文件不当作默认设置覆盖。 */
function settings() {
    const maxPerMinute = (0, node_fs_1.existsSync)(throttle) ? JSON.parse((0, node_fs_1.readFileSync)(throttle, 'utf8')).maxPerMinute : 20;
    if (!Number.isFinite(maxPerMinute) || maxPerMinute < 1)
        throw new Error('无效频率');
    return { enabled: (0, node_fs_1.existsSync)(maintenance) && !!(0, node_fs_1.readFileSync)(maintenance, 'utf8'), maxPerMinute,
        policy: policy.readParticipationPolicy(), provider: (0, protocol_runtime_1.selectedProtocol)(), selfId: bot.readKoishiSelfId() };
}
/** 版本包括当前配置和最后一次已受理操作，防止两台设备依据同一旧页面连续提交。 */
function digest(value) {
    return (0, node_crypto_1.createHash)('sha256').update(JSON.stringify(value)).digest('hex');
}
/** 请求只接受具有明确语义的目标值，禁止隐式翻转。 */
function validate(body) {
    if (!body || typeof body.id !== 'string' || !mobile_state_1.controlId.test(body.id) ||
        typeof body.revision !== 'string' || !/^[a-f0-9]{64}$/.test(body.revision) || !mobile_state_1.controlActions.includes(body.action))
        return false;
    switch (body.action) {
        case 'rate': return typeof body.value === 'number' && Number.isSafeInteger(body.value) && body.value > 0;
        case 'protocol': return body.value === 'sl' || body.value === 'napcat';
        case 'group': return typeof body.groupId === 'string' && policy.GROUP_ID_PATTERN.test(body.groupId) && typeof body.value === 'boolean';
        case 'private':
        case 'maintenance': return typeof body.value === 'boolean';
        default: return body.value === undefined;
    }
}
/** 失去执行进程后，查询和下一次提交都应看到未知结果。 */
function reconcile(row) {
    if (row.state !== 'running')
        return;
    if (row.owner === process.pid) {
        if (executing.has(row.id))
            return;
    }
    else {
        try {
            process.kill(row.owner, 0);
            return;
        }
        catch (error) {
            if (error.code !== 'ESRCH')
                throw error;
        }
    }
    row.state = 'unknown';
    row.steps.push('未能保存最终结果，请核对实际状态');
}
/** 仅向发起设备返回结果和固定说明，不回显内部错误。 */
function view(row) {
    reconcile(row);
    const { id, action, state, steps, at } = row;
    return { id, action, state, steps, at };
}
/** 跨进程互斥由设备注册表事务保证。控制台重启后只标记结果未知，不补发。 */
function reserve(body, actor, source) {
    if (!validate(body))
        throw new RangeError();
    return (0, mobile_state_1.updateMobileRegistry)(data => {
        if (!data.devices.some(d => d.id === actor && !d.revokedAt))
            throw new RangeError();
        const rows = data.controls ?? (data.controls = []);
        const hash = digest([body.action, body.value, body.groupId, body.revision]);
        const old = rows.find(r => r.id === body.id);
        if (old)
            return old.actor === actor && old.digest === hash ? { previous: old } : { error: 'OPERATION_CONFLICT' };
        const last = rows[rows.length - 1];
        if (last)
            reconcile(last);
        if (last?.state === 'running')
            return { error: 'CONTROL_BUSY' };
        const config = settings();
        if (digest([config, last?.id]) !== body.revision)
            return { error: 'CONFIG_CHANGED' };
        if (body.action === 'group' && !Object.prototype.hasOwnProperty.call(config.policy.groups, body.groupId))
            throw new RangeError();
        const row = { id: body.id, digest: hash, action: body.action, actor, owner: process.pid, at: Date.now(), state: 'running', steps: ['设备与配置版本已核对'] };
        rows.push(row);
        data.controls = rows.slice(-128);
        data.audits.push({ at: row.at, source, event: 'control.accepted.' + body.action, actorId: actor, ok: true });
        return { accepted: row };
    });
}
/** 仅写入固定配置文件，同目录替换后由调用方回读。 */
function replace(file, text) {
    const tmp = file + '.' + (0, node_crypto_1.randomUUID)();
    (0, node_fs_1.writeFileSync)(tmp, text, { mode: 0o600, flag: 'wx' });
    (0, node_fs_1.renameSync)(tmp, file);
}
/** 使用已有参与事务和协议锁。服务命令仅作用于项目已安装的 systemd 单元。 */
async function execute(body) {
    const { action, value, groupId } = body;
    switch (action) {
        case 'maintenance':
            if (value)
                replace(maintenance, '优化中，别急');
            else if ((0, node_fs_1.existsSync)(maintenance))
                (0, node_fs_1.unlinkSync)(maintenance);
            if (settings().enabled !== value)
                throw new Error();
            recordRuntime(value ? 'maintenance.enabled' : 'maintenance.disabled', 'maintenance');
            break;
        case 'rate':
            replace(throttle, JSON.stringify({ maxPerMinute: value }));
            if (settings().maxPerMinute !== value)
                throw new Error();
            recordRuntime('config.saved', 'throttle');
            break;
        case 'private':
        case 'group':
            (0, participation_1.saveParticipationUpdate)({ kind: action, groupId, enabled: value });
            break;
        case 'protocol':
        case 'protocolRestart': {
            const target = action === 'protocolRestart' ? (0, protocol_runtime_1.selectedProtocol)() : value;
            (0, snowluma_client_1.clearSlSession)();
            const status = await (0, protocol_runtime_1.switchProtocol)(target);
            if (status.selected !== target || status[target]?.state !== 'active')
                throw new Error();
            recordRuntime('protocol.switched', target);
            return ['协议服务已启动', '请另行核对扫码登录与账号'];
        }
        case 'connect': {
            if ((0, protocol_runtime_1.selectedProtocol)() !== 'sl')
                throw new Error();
            const result = await (0, protocol_runtime_1.withProtocolLock)(snowluma_client_1.connectSlAccount);
            if (!result.connected)
                throw new Error();
            return ['已核对 SnowLuma 账号', '机器人连接已恢复'];
        }
        default:
            await (0, protocol_runtime_1.withProtocolLock)(async () => {
                const before = await (0, protocol_runtime_1.serviceState)(botUnit);
                if (before.state === 'missing' || (action === 'start' && before.state === 'active'))
                    throw new Error();
                await (0, protocol_runtime_1.systemctl)(action, botUnit);
                const after = await (0, protocol_runtime_1.serviceState)(botUnit);
                if (after.state !== (action === 'stop' ? 'inactive' : 'active'))
                    throw new Error();
            });
            return ['服务命令已返回', action === 'stop' ? '已确认服务停止' : '已确认进程启动，账号需单独核对'];
    }
    return ['配置已写入', '回读一致'];
}
/** 无论手机是否已断线，完成后更新原编号的结果。 */
async function complete(body, source) {
    let steps;
    let ok = true;
    try {
        steps = await execute(body);
    }
    catch {
        ok = false;
        steps = [body.action === 'connect' ? '未确认连接，请核对扫码账号及机器人进程' :
                ['start', 'stop', 'restart', 'protocol', 'protocolRestart'].includes(body.action) ?
                    '服务操作未确认，请核对受管服务、运行权限和原始日志' : '保存或回读失败，请刷新检查配置'];
    }
    (0, mobile_state_1.updateMobileRegistry)(data => {
        const row = data.controls.find(item => item.id === body.id);
        row.state = ok ? 'confirmed' : 'failed';
        row.steps.push(...steps);
        data.audits.push({ at: Date.now(), source, event: 'control.' + row.state + '.' + row.action, actorId: row.actor, ok });
    });
}
// --- 路由与权限 --- //
/** 每次读取或收齐写入正文后重新检查设备和管理员权限。 */
function control(req, res, _path, url) {
    res.setHeader('Cache-Control', 'no-store');
    /** 在受理后立即响应，执行结果由设备按编号拉取。 */
    function handle(text) {
        try {
            const actor = (0, mobile_auth_1.mobileSession)(req)?.device.id;
            if (!actor)
                return json(res, { ok: false, code: 'DEVICE_REQUIRED' }, 403);
            if (!requireAdmin(req, res, 'verified'))
                return;
            if (text === undefined) {
                const rows = (0, mobile_state_1.readMobileRegistry)().controls || [];
                const id = url.searchParams.get('id');
                const own = rows.filter(r => r.actor === actor && (!id || r.id === id));
                const last = rows[rows.length - 1];
                const config = settings();
                const { selfId, ...publicConfig } = config;
                return json(res, { ok: true, ...publicConfig, revision: digest([config, last?.id]), groups: (0, participation_1.readSavedGroupNames)(),
                    operation: own.length ? view(own[own.length - 1]) : null, managed: process.platform === 'linux' });
            }
            const body = JSON.parse(text);
            const source = (0, mobile_auth_1.mobileSource)(req);
            const result = reserve(body, actor, source);
            if (result.error)
                return json(res, { ok: false, code: result.error }, 409);
            if (result.accepted) {
                executing.add(body.id);
                void complete(body, source).catch(() => console.error('控制台操作结果保存失败，请核对设备记录'))
                    .finally(() => executing.delete(body.id));
            }
            json(res, { ok: true, operation: view(result.previous || result.accepted) }, 202);
        }
        catch (error) {
            if (error instanceof SyntaxError || error instanceof RangeError)
                return json(res, { ok: false, code: 'INVALID_CONTROL' }, 400);
            json(res, { ok: false, code: 'CONTROL_UNAVAILABLE' }, 503);
        }
    }
    if (req.method === 'GET')
        handle();
    else
        collectBody(req, res, handle, { maxBytes: 2048 });
}
exports.routes = {
    'GET /dashboard/api/mobile/control': control,
    'POST /dashboard/api/mobile/control': control,
};
