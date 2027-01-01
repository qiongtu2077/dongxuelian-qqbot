'use strict';
const node_crypto_1 = require("node:crypto");
const mobile_auth_1 = require("../mobile-auth");
const management_runtime_1 = require("koishi-plugin-dongxuelian-ai/lib/public/management-runtime");
const { recordRuntime } = (0, management_runtime_1.loadManagementModule)('diagnostics.runtimeEvents');
const fs = require('fs');
const path = require('path');
const { exec, execSync } = require('child_process');
const { json, collectBody, log, readFileSyncSafe, writeFileSyncSafe, shellQuote, getErrorMessage } = require('../utils');
const { requireAdmin } = require('../auth');
const { KOISHI_DIR, KOISHI_PID_FILE, DATA_DIR } = require('../paths');
const { checkPortState, resolveKoishiListenPort } = require('../tools');
const { resolveNapcatWebuiListenPort, resolveNapcatOnebotListenPort, getLinuxNapcatQQExecutable, getNapcatToken } = require('../napcat');
const { readLoggingConfig, writeLoggingConfig, getFilteredLogEntries } = require('../logging');
const { waitKoishiPortFree } = require('../deploy-state');
const { restartNapcatService } = require('../napcat-service');
const { assertNapcatSelected } = require('../protocol-runtime');
function parseJsonObject(body) {
    const data = JSON.parse(body || '{}');
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
}
function stopKoishiProcesses() {
    let pid = 0;
    try {
        const raw = String(fs.readFileSync(KOISHI_PID_FILE, 'utf8') || '').trim().split(/\r?\n/, 2)[0] || '';
        pid = parseInt(raw, 10);
    }
    catch { /* non-critical: stale pid fallback */ }
    if (!(Number.isFinite(pid) && pid > 0))
        pid = 0;
    if (pid > 0) {
        if (process.platform === 'win32') {
            try {
                execSync(`taskkill /PID ${pid} /F /T`, { timeout: 8000, stdio: 'ignore' });
            }
            catch { /* non-critical: process may already be stopped */ }
        }
        else {
            try {
                process.kill(pid, 'SIGTERM');
            }
            catch {
                try {
                    execSync(`/bin/sh -lc 'kill -TERM ${pid} 2>/dev/null; kill -KILL ${pid} 2>/dev/null || true'`, { timeout: 4000, stdio: 'ignore' });
                }
                catch { /* non-critical: process may already be stopped */ }
            }
        }
        try {
            fs.unlinkSync(KOISHI_PID_FILE);
        }
        catch { /* non-critical: stale pid cleanup */ }
        waitKoishiPortFree();
        return;
    }
    if (process.platform === 'win32') {
        const { commandQuote } = require('../utils');
        const dirLit = commandQuote(path.resolve(KOISHI_DIR));
        execSync(`powershell -NoProfile -Command "$d=${dirLit}; Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.CommandLine.Contains([string]$d) -and ($_.CommandLine -match 'koishi') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"`, { timeout: 8000, stdio: 'ignore' });
        waitKoishiPortFree();
        return;
    }
    execSync("pkill -9 -f 'koishi/lib/worker' 2>/dev/null || true", { timeout: 5000 });
    execSync("pkill -9 -f 'node.*koishi start' 2>/dev/null || true", { timeout: 5000 });
    waitKoishiPortFree();
}
function getLegacyNapcatStatus() {
    const webuiPort = resolveNapcatWebuiListenPort();
    const onebotPort = resolveNapcatOnebotListenPort();
    const webui = checkPortState(webuiPort);
    const onebot = checkPortState(onebotPort);
    let processLines = [];
    try {
        const output = execSync('ps -eo pid=,args=', { encoding: 'utf8', timeout: 3000 });
        processLines = output.split(/\r?\n/).map(line => line.trim()).filter(line => {
            if (!line)
                return false;
            if (/\/opt\/QQ\/qq(?:\s|$)/.test(line))
                return true;
            if (/\bxvfb-run\b/.test(line) && /\/opt\/QQ\/qq/.test(line))
                return true;
            if (/\bXvfb\b/.test(line))
                return true;
            if (/\bSCREEN\b/.test(line) && /\bnapcat\b/i.test(line))
                return true;
            return false;
        });
    }
    catch { /* non-critical: status probe fallback */ }
    const running = processLines.length > 0 || webui.status === 'occupied' || onebot.status === 'occupied';
    const login = onebot.status === 'occupied' ? 'online' : (webui.status === 'occupied' ? 'waiting-login' : 'offline');
    return {
        running, login,
        webui: webui.status === 'occupied', onebot: onebot.status === 'occupied',
        webuiPort, onebotPort,
        qqExecutable: getLinuxNapcatQQExecutable(),
        processes: processLines.slice(0, 12),
    };
}
function normalizeQqNumber(value) {
    return String(value || '').replace(/[^0-9]/g, '');
}
// 从当前 Koishi 配置读取账号，未配置或不可读时返回空字符串。
function readKoishiSelfId() {
    try {
        const yml = fs.readFileSync(path.join(KOISHI_DIR, 'koishi.yml'), 'utf8');
        const m = yml.match(/selfId:\s*['"]?(\d+)['"]?/);
        return m ? m[1] : '';
    }
    catch {
        return '';
    }
}
/** 只采信存活进程的新鲜心跳，登录昵称仅供已配对的原生设备读取。 */
function connectionEvidence(now, qq = readKoishiSelfId(), req) {
    const unknown = { masked: qq ? '••••' + qq.slice(-3) : '', adapter: 'unknown', account: 'unknown', uptimeMs: null };
    try {
        const row = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'bot-connection.json'), 'utf8'));
        if (!Number.isSafeInteger(row.pid) || row.pid <= 0 || !Number.isSafeInteger(row.at) || row.at > now ||
            now - row.at > 75000 || !Number.isSafeInteger(row.startedAt) || row.startedAt > row.at ||
            !['connected', 'connecting', 'offline', 'unknown'].includes(row.adapter) ||
            !['unknown', 'online', 'offline', 'mismatch'].includes(row.account))
            return unknown;
        process.kill(row.pid, 0);
        // 换号后即使末三位相同，也不能沿用旧账号的在线身份。旧心跳没有摘要，只保留原状态。
        const verified = !!qq && row.accountHash === (0, node_crypto_1.createHash)('sha256').update(`${row.at}:${qq}`).digest('hex');
        const account = row.account === 'online' && row.accountHash !== undefined && !verified ? 'mismatch' : row.account;
        // 网页登录和设备 Cookie 均无权获取昵称，响应也不携带校验摘要。
        const nickname = verified && row.adapter === 'connected' && account === 'online' &&
            typeof row.nickname === 'string' && req && (0, mobile_auth_1.mobileSession)(req)?.viaBearer ? row.nickname.trim() : '';
        return { masked: /^••••\d{1,3}$/.test(row.masked) ? row.masked : unknown.masked,
            adapter: row.adapter, account, uptimeMs: now - row.startedAt, ...(nickname ? { nickname } : {}) };
    }
    catch {
        return unknown;
    }
}
// Replaces a configuration file in its own directory while preserving its existing mode.
function writeConfigAtomic(filePath, content) {
    const nextPath = filePath + '.next';
    const mode = fs.statSync(filePath).mode & 0o777;
    fs.writeFileSync(nextPath, content, { encoding: 'utf8', mode });
    fs.renameSync(nextPath, filePath);
    fs.chmodSync(filePath, mode);
}
function resolveNapcatRestartQq() {
    for (const raw of [process.env.DASHBOARD_QQ_NUMBER, process.env.QQ_NUMBER, readKoishiSelfId()]) {
        const qq = normalizeQqNumber(raw);
        if (qq)
            return qq;
    }
    return '';
}
// --- Route Handlers ---
// 同一份账号快照用于在线状态和页面显示，避免重复读取配置。
function handleGetBotStatus(req, res) {
    const qq = readKoishiSelfId();
    const evidence = connectionEvidence(Date.now(), qq, req);
    try {
        let running = 0;
        if (process.platform === 'win32') {
            running = checkPortState(resolveKoishiListenPort()).status === 'occupied' ? 1 : 0;
        }
        else {
            const out = execSync("ps aux | grep 'koishi/lib/worker' | grep -v grep", { encoding: 'utf8', timeout: 3000 }).trim();
            running = out.split('\n').filter(Boolean).length;
        }
        return json(res, { running: running > 0 || evidence.uptimeMs !== null, workers: running, qq, evidence });
    }
    catch {
        return json(res, { running: evidence.uptimeMs !== null, workers: 0, qq, evidence });
    }
}
function handleGetLogging(req, res) {
    return json(res, { ok: true, config: readLoggingConfig() });
}
function handlePutLogging(req, res) {
    if (!requireAdmin(req, res))
        return;
    collectBody(req, res, (body) => {
        try {
            const data = parseJsonObject(body);
            const config = writeLoggingConfig(data);
            return json(res, { ok: true, config, message: config.enabled ? '调试日志已开启' : '调试日志已关闭' });
        }
        catch (e) {
            return json(res, { ok: false, message: getErrorMessage(e) }, 400);
        }
    });
}
function handlePostBotStart(req, res) {
    if (!requireAdmin(req, res))
        return;
    const restartScript = path.join(KOISHI_DIR, 'restart.sh');
    if (!fs.existsSync(restartScript)) {
        recordRuntime('service.start_failed', 'bot');
        return json(res, { ok: false, message: '启动脚本不存在，请检查部署目录' }, 400);
    }
    exec(`bash "${restartScript.replace(/\\/g, '/')}"`, { maxBuffer: 512 * 1024 }, (err) => {
        if (err) {
            recordRuntime('service.start_failed', 'bot');
            log('start bot failed: ' + err.message);
        }
    });
    return json(res, { ok: true, message: '启动命令已发送' });
}
function handlePostBotStop(req, res) {
    if (!requireAdmin(req, res))
        return;
    try {
        stopKoishiProcesses();
        return json(res, { ok: true, message: '已停止所有 koishi 进程' });
    }
    catch (e) {
        recordRuntime('service.stop_failed', 'bot');
        return json(res, { ok: false, message: getErrorMessage(e) });
    }
}
function handleGetMaintenance(req, res) {
    return json(res, { enabled: !!readFileSyncSafe(path.join(DATA_DIR, 'ai-paused.txt')) });
}
function handlePutMaintenance(req, res) {
    if (!requireAdmin(req, res))
        return;
    collectBody(req, res, (body) => {
        try {
            const { enabled } = parseJsonObject(body);
            const f = path.join(DATA_DIR, 'ai-paused.txt');
            if (enabled)
                writeFileSyncSafe(f, '优化中，别急');
            else
                try {
                    fs.unlinkSync(f);
                }
                catch { /* non-critical: stale token cleanup */ }
            if (fs.existsSync(f) === !!enabled)
                recordRuntime(enabled ? 'maintenance.enabled' : 'maintenance.disabled', 'maintenance');
            return json(res, { ok: true, message: enabled ? '维护模式已开启' : '维护模式已关闭' });
        }
        catch (e) {
            return json(res, { ok: false, message: getErrorMessage(e) }, 400);
        }
    });
}
function handleGetThrottle(req, res) {
    try {
        const raw = readFileSyncSafe(path.join(DATA_DIR, 'ai-throttle-config.json'));
        return json(res, JSON.parse(raw));
    }
    catch {
        return json(res, { maxPerMinute: 20 });
    }
}
function handlePutThrottle(req, res) {
    if (!requireAdmin(req, res))
        return;
    collectBody(req, res, (body) => {
        try {
            const data = parseJsonObject(body);
            if (typeof data.maxPerMinute !== 'number' || data.maxPerMinute < 1) {
                return json(res, { ok: false, message: 'maxPerMinute 必须 >= 1' }, 400);
            }
            const f = path.join(DATA_DIR, 'ai-throttle-config.json');
            fs.writeFileSync(f + '.tmp', JSON.stringify({ maxPerMinute: data.maxPerMinute }, null, 2), 'utf8');
            fs.renameSync(f + '.tmp', f);
            recordRuntime('config.saved', 'throttle');
            json(res, { ok: true, message: '节流配置已更新' });
        }
        catch (e) {
            json(res, { ok: false, message: getErrorMessage(e) }, 400);
        }
    });
}
function handleGetQqToken(req, res) {
    if (!requireAdmin(req, res))
        return;
    return json(res, { token: process.env.NAPCAT_TOKEN || getNapcatToken() });
}
function handleGetQqSshInfo(req, res) {
    if (!requireAdmin(req, res))
        return;
    return json(res, { host: process.env.DASHBOARD_SSH_HOST || '', user: process.env.DASHBOARD_SSH_USER || 'root', port: 22 });
}
function handleGetQqSelfId(req, res) {
    return json(res, { selfId: readKoishiSelfId() });
}
function handlePutQqSelfId(req, res) {
    if (!requireAdmin(req, res))
        return;
    collectBody(req, res, (body) => {
        try {
            const { selfId } = parseJsonObject(body);
            const nextSelfId = String(selfId || '');
            if (!nextSelfId || !/^\d+$/.test(nextSelfId))
                return json(res, { ok: false, message: '无效 QQ 号' }, 400);
            const ymlPath = path.join(KOISHI_DIR, 'koishi.yml');
            const restartScript = path.join(KOISHI_DIR, 'restart.sh');
            if (!fs.existsSync(restartScript))
                return json(res, { ok: false, message: '重启脚本不存在，配置未修改' }, 400);
            const previousYml = fs.readFileSync(ymlPath, 'utf8');
            if (!/selfId:\s*['\"]?\d+['\"]?/.test(previousYml))
                return json(res, { ok: false, message: 'koishi.yml 中未找到可更新的 selfId' }, 400);
            const nextYml = previousYml.replace(/(selfId:\s*['\"]?)\d+(['\"]?)/, '$1' + nextSelfId + '$2');
            writeConfigAtomic(ymlPath, nextYml);
            exec(`bash "${restartScript.replace(/\\/g, '/')}"`, { maxBuffer: 512 * 1024 }, (restartError) => {
                if (!restartError) {
                    return json(res, { ok: true, message: 'QQ 号已更新，机器人已通过重启健康检查', stages: { configWritten: true, restartStarted: true, onlineConfirmed: true, rolledBack: false } });
                }
                try {
                    writeConfigAtomic(ymlPath, previousYml);
                }
                catch (restoreError) {
                    return json(res, { ok: false, message: '机器人重启失败，且旧配置自动恢复失败', code: 'QQ_CONFIG_ROLLBACK_FAILED', stages: { configWritten: true, restartStarted: true, onlineConfirmed: false, rolledBack: false }, detail: getErrorMessage(restoreError) }, 500);
                }
                exec(`bash "${restartScript.replace(/\\/g, '/')}"`, { maxBuffer: 512 * 1024 }, (restoreRestartError) => {
                    return json(res, { ok: false, message: restoreRestartError ? '机器人重启失败；旧 QQ 配置已恢复，但旧配置重启也失败' : '机器人重启失败；旧 QQ 配置已恢复并重新上线', code: 'QQ_RESTART_FAILED', stages: { configWritten: true, restartStarted: true, onlineConfirmed: false, rolledBack: true, rollbackRestarted: !restoreRestartError } }, 500);
                });
            });
        }
        catch (e) {
            json(res, { ok: false, message: getErrorMessage(e) }, 400);
        }
    });
}
function handleGetNapcatStatus(req, res) {
    if (!requireAdmin(req, res))
        return;
    return json(res, getLegacyNapcatStatus());
}
// 重启受托管 NapCat，并恢复原本运行的机器人的实际 OneBot 连接。
function handlePostNapcatRestart(req, res) {
    if (!requireAdmin(req, res))
        return;
    try {
        assertNapcatSelected();
    }
    catch (error) {
        return json(res, { ok: false, code: 'PROTOCOL_CONFLICT', message: getErrorMessage(error) }, 409);
    }
    const qq = resolveNapcatRestartQq();
    if (!qq)
        return json(res, { ok: false, message: '未配置 QQ 号，请设置 DASHBOARD_QQ_NUMBER/QQ_NUMBER 或在 koishi.yml 写入 selfId' }, 400);
    const qqExecutable = getLinuxNapcatQQExecutable();
    const logFile = process.env.NAPCAT_LOG_FILE || '/root/napcat.log';
    const args = ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '-q', qq];
    const serviceName = process.env.NAPCAT_SERVICE_NAME;
    if (serviceName) {
        restartNapcatService(serviceName, resolveNapcatWebuiListenPort(), KOISHI_DIR, resolveNapcatOnebotListenPort()).then(({ botReconnected }) => {
            json(res, { ok: true, message: botReconnected ? 'NapCat 已重启，机器人 OneBot 连接已恢复' : 'NapCat 已重启，WebUI 健康检查通过（机器人保持停止）', botReconnected, qqExecutable, args });
        }).catch((error) => {
            json(res, { ok: false, code: 'NAPCAT_RESTART_FAILED', message: 'NapCat 重启失败', detail: getErrorMessage(error) }, 500);
        });
        return;
    }
    const inner = ['xvfb-run', '-a', qqExecutable].concat(args).map(shellQuote).join(' ') + ' >> ' + shellQuote(logFile) + ' 2>&1';
    const command = [
        'screen -S napcat -X quit 2>/dev/null || true',
        'sleep 2',
        'printf %s\\\\n ' + shellQuote('=== DASHBOARD NAPCAT RESTART ' + new Date().toISOString() + ' ===') + ' >> ' + shellQuote(logFile),
        'screen -dmS napcat bash -lc ' + shellQuote(inner),
    ].join('; ');
    exec(command, { maxBuffer: 512 * 1024 });
    return json(res, { ok: true, message: 'NapCat 重启命令已发送', qqExecutable, args });
}
function handleGetBotActivity(req, res, pathname, url) {
    if (!requireAdmin(req, res))
        return;
    try {
        return json(res, getFilteredLogEntries({
            limit: url.searchParams.get('limit'),
            levels: url.searchParams.get('levels'),
            module: url.searchParams.get('module'),
            q: url.searchParams.get('q'),
            errorsOnly: url.searchParams.get('errorsOnly'),
            since: url.searchParams.get('since'),
            filterKey: url.searchParams.get('filterKey'),
        }));
    }
    catch {
        return json(res, { entries: [], lines: [], total: 0 });
    }
}
const routes = {
    'GET /dashboard/api/bot/status': handleGetBotStatus,
    'GET /dashboard/api/bot/activity': handleGetBotActivity,
    'GET /dashboard/api/logging': handleGetLogging,
    'PUT /dashboard/api/logging': handlePutLogging,
    'POST /dashboard/api/bot/start': handlePostBotStart,
    'POST /dashboard/api/bot/stop': handlePostBotStop,
    'GET /dashboard/api/maintenance': handleGetMaintenance,
    'PUT /dashboard/api/maintenance': handlePutMaintenance,
    'GET /dashboard/api/throttle': handleGetThrottle,
    'PUT /dashboard/api/throttle': handlePutThrottle,
    'GET /dashboard/api/qq/token': handleGetQqToken,
    'GET /dashboard/api/qq/ssh-info': handleGetQqSshInfo,
    'GET /dashboard/api/qq/selfid': handleGetQqSelfId,
    'PUT /dashboard/api/qq/selfid': handlePutQqSelfId,
    'GET /dashboard/api/napcat/status': handleGetNapcatStatus,
    'POST /dashboard/api/napcat/restart': handlePostNapcatRestart,
};
module.exports = {
    routes,
    resolveKoishiListenPort,
    stopKoishiProcesses,
    getLegacyNapcatStatus,
    readKoishiSelfId,
    connectionEvidence,
    resolveNapcatRestartQq,
};
