"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.routes = void 0;
const mobile_auth_1 = require("../mobile-auth");
const mobile_identity_1 = require("../mobile-identity");
const mobile_state_1 = require("../mobile-state");
const mobile_transport_1 = require("../mobile-transport");
const trusted_access_1 = require("../trusted-access");
const trace_receipts_1 = require("../trace-receipts");
const mobile_control_1 = require("./mobile-control");
const { requireAdmin } = require('../auth');
const { json, collectBody, isLoopbackAddress } = require('../utils');
// --- 管理与登录的来源边界 --- //
// 仅可通过受信入口管理配对信息，签发和取消还需要管理员复核。
function trustedPairing(req, res) {
    if ((0, mobile_auth_1.mobileSession)(req)?.session.tools)
        return true;
    if ((0, mobile_transport_1.isMobileRequest)(req) || (!(0, trusted_access_1.isSshRequest)(req) && !isLoopbackAddress((0, mobile_auth_1.mobileSource)(req)))) {
        json(res, { ok: false, message: '请通过服务器本机或受信 SSH 通道管理配对码。', code: 'TRUSTED_PAIRING_REQUIRED' }, 403);
        return false;
    }
    return requireAdmin(req, res, req.method === 'GET' ? 'normal' : 'verified');
}
// 仅返回稳定的公开错误，避免回显认证材料和服务器文件路径。
function errorResponse(res, error) {
    if (error instanceof mobile_auth_1.MobileAuthError)
        return json(res, { ok: false, code: error.code, message: error.message }, error.status);
    if (error instanceof RangeError || error instanceof SyntaxError || error instanceof TypeError)
        return json(res, { ok: false, code: 'INVALID_REQUEST', message: '请求格式无效。' }, 400);
    json(res, { ok: false, code: 'DEVICE_STORE_UNAVAILABLE', message: '设备认证暂不可用，请检查数据目录和证书。' }, 503);
}
// 旧通道只负责取证，不在共享套接字上签发可用的 HTTPS 会话。
function migrationOperation(req, res, path) {
    res.setHeader('Cache-Control', 'no-store');
    if (!(0, trusted_access_1.isSshRequest)(req) || !(0, trusted_access_1.hasTrustedDashboardAccess)(req, path)) {
        return json(res, { ok: false, code: 'MIGRATION_TRANSPORT_REQUIRED', message: '迁移仅限旧设备的受信隧道' }, 403);
    }
    try {
        if ((0, mobile_auth_1.mobileLoginLimited)('ssh'))
            return json(res, { ok: false, code: 'LOGIN_LOCKED', message: '迁移失败次数过多，请稍后再试' }, 429);
    }
    catch (error) {
        return errorResponse(res, error);
    }
    collectBody(req, res, text => {
        try {
            const body = JSON.parse(text);
            if (!body || typeof body !== 'object' || Array.isArray(body))
                throw new TypeError();
            const result = path.endsWith('/challenge') ? (0, mobile_auth_1.beginMobileMigration)(body) : (0, mobile_auth_1.authorizeMobileMigration)(body);
            if (result.purpose === 'migrate')
                (0, mobile_auth_1.recordMobileLogin)('migration.proved', 'ssh', true);
            json(res, { ok: true, ...result });
        }
        catch (error) {
            try {
                (0, mobile_auth_1.recordMobileLogin)('migration.failed', 'ssh', false);
            }
            catch {
                return errorResponse(res, new Error());
            }
            errorResponse(res, error);
        }
    }, { maxBytes: 8192 });
}
// 公网入口只允许核对、单次兑换和登录，不允许为旧设备签发迁移资格。
function publicOperation(req, res, path) {
    res.setHeader?.('Cache-Control', 'no-store');
    if (!(0, mobile_transport_1.isMobileRequest)(req))
        return json(res, { ok: false, message: '请通过已核对指纹的 HTTPS 入口连接。' }, 403);
    const source = (0, mobile_auth_1.mobileSource)(req);
    try {
        if ((0, mobile_auth_1.mobileLoginLimited)(source))
            return json(res, { ok: false, code: 'LOGIN_LOCKED', message: '连续验证失败，请十五分钟后重试。' }, 429);
        if (path.endsWith('/info'))
            return json(res, { ok: true, ...(0, mobile_identity_1.publicMobileIdentity)() });
    }
    catch (error) {
        return errorResponse(res, error);
    }
    collectBody(req, res, text => {
        try {
            const body = JSON.parse(text);
            if (!body || typeof body !== 'object' || Array.isArray(body))
                throw new TypeError();
            if (path.endsWith('/pairing-info'))
                return json(res, { ok: true, ...(0, mobile_auth_1.manualPairingInfo)(body) });
            const result = path.endsWith('/pair') ? (0, mobile_auth_1.pairDevice)(body, source) :
                path.endsWith('/migrate') ? (0, mobile_auth_1.pairDevice)(body, source, 'migrate') :
                    path.endsWith('/challenge') ? (0, mobile_auth_1.deviceChallenge)(body) : (0, mobile_auth_1.authenticateDevice)(body, source);
            if ('token' in result) {
                (0, mobile_auth_1.recordMobileLogin)(path.endsWith('/pair') ? 'pairing.success' : 'login.success', source, true, result.deviceId);
                if (!result.tools)
                    res.setHeader?.('Set-Cookie', `lian_device=${result.token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=86400`);
            }
            json(res, { ok: true, ...result });
        }
        catch (error) {
            try {
                (0, mobile_auth_1.recordMobileLogin)('device.failed', source, false);
            }
            catch {
                return errorResponse(res, new Error());
            }
            errorResponse(res, error);
        }
    }, { maxBytes: 8192 });
}
// --- 设备管理 --- //
// 对管理端仅返回展示字段，不暴露设备公钥或旧授权摘要。
function deviceList(req, res) {
    if (!requireAdmin(req, res))
        return;
    res.setHeader?.('Cache-Control', 'no-store');
    try {
        const data = (0, mobile_state_1.readMobileRegistry)();
        const deviceSession = (0, mobile_auth_1.mobileSession)(req);
        const current = deviceSession?.device.id;
        json(res, { ok: true, maxDevices: data.maxDevices, canPair: !!deviceSession?.session.tools || (!(0, mobile_transport_1.isMobileRequest)(req) && ((0, trusted_access_1.isSshRequest)(req) || isLoopbackAddress((0, mobile_auth_1.mobileSource)(req)))),
            devices: data.devices.map(({ key, legacy, ...device }) => ({ ...device, current: device.id === current })),
            audits: data.audits.slice(-100).reverse() });
    }
    catch (error) {
        errorResponse(res, error);
    }
}
// 待用列表不含明文配对码，管理写入前重新核对会话，防止慢请求越过凭据轮换。
function managePairing(req, res) {
    if (!trustedPairing(req, res))
        return;
    res.setHeader?.('Cache-Control', 'no-store');
    try {
        (0, mobile_identity_1.ensureMobileIdentity)();
        if (req.method === 'GET') {
            const pending = (0, mobile_state_1.readMobileRegistry)().pairings.filter(item => !item.legacy && !item.cancelled && !item.deviceId && item.expiresAt > Date.now());
            return json(res, { ok: true, ...(0, mobile_identity_1.publicMobileIdentity)(), pairings: pending.map(({ id, createdAt, expiresAt }) => ({ id, createdAt, expiresAt })) });
        }
    }
    catch (error) {
        return errorResponse(res, error);
    }
    collectBody(req, res, text => {
        try {
            if (!trustedPairing(req, res))
                return;
            const body = JSON.parse(text);
            if (req.method === 'DELETE') {
                (0, mobile_auth_1.cancelPairing)(body?.id, (0, mobile_auth_1.mobileSource)(req));
                return json(res, { ok: true });
            }
            json(res, { ok: true, pairing: (0, mobile_auth_1.createPairing)(body?.address, body?.name, (0, mobile_auth_1.mobileSource)(req)) });
        }
        catch (error) {
            errorResponse(res, error);
        }
    }, { maxBytes: 2048 });
}
// 收齐请求体后核验当前身份，防止读取期间权限过期。本机解绑不接受其他设备编号。
function changeDevice(req, res, path) {
    collectBody(req, res, text => {
        try {
            const actorId = (0, mobile_auth_1.mobileSession)(req)?.device.id;
            const self = path.endsWith('/unbind');
            if (self && !actorId)
                return json(res, { ok: false, code: 'DEVICE_REQUIRED' }, 403);
            if (!self && !requireAdmin(req, res, 'verified'))
                return;
            const body = JSON.parse(text || '{}');
            if (path.endsWith('/policy')) {
                if (!Number.isInteger(body.maxDevices) || body.maxDevices < 1 || body.maxDevices > 100)
                    throw new RangeError();
                (0, mobile_state_1.updateMobileRegistry)(data => { data.maxDevices = body.maxDevices; data.audits.push({ at: Date.now(), source: (0, mobile_auth_1.mobileSource)(req), actorId, event: 'device.policy', ok: true }); });
            }
            else {
                const id = self ? actorId : body.id;
                if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id))
                    throw new RangeError();
                const instanceId = (0, mobile_identity_1.publicMobileIdentity)().instanceId;
                (0, mobile_auth_1.revokeMobileDevice)(id, (0, mobile_auth_1.mobileSource)(req), actorId);
                (0, trace_receipts_1.forgetReminders)({ instanceId, deviceId: id });
                if (self)
                    res.setHeader?.('Set-Cookie', 'lian_device=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0');
            }
            json(res, { ok: true });
        }
        catch (error) {
            errorResponse(res, error);
        }
    }, { maxBytes: 1024 });
}
// 退出会话不删除设备授权。
function logoutMobile(req, res) {
    if (!(0, mobile_transport_1.isMobileRequest)(req))
        return json(res, { ok: false }, 403);
    try {
        (0, mobile_auth_1.closeMobileSession)(req);
        res.setHeader('Set-Cookie', ['lian_web=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0', 'lian_device=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0']);
        json(res, { ok: true });
    }
    catch (error) {
        errorResponse(res, error);
    }
}
exports.routes = {
    ...mobile_control_1.routes,
    'POST /dashboard/api/mobile/logout': logoutMobile,
    'GET /dashboard/api/mobile/info': publicOperation,
    'POST /dashboard/api/mobile/pairing-info': publicOperation,
    'POST /dashboard/api/mobile/pair': publicOperation,
    'POST /dashboard/api/mobile/migrate': publicOperation,
    'POST /dashboard/api/mobile/migration/challenge': migrationOperation,
    'POST /dashboard/api/mobile/migration/authorize': migrationOperation,
    'POST /dashboard/api/mobile/challenge': publicOperation,
    'POST /dashboard/api/mobile/authenticate': publicOperation,
    'GET /dashboard/api/mobile/devices': deviceList,
    'POST /dashboard/api/mobile/revoke': changeDevice,
    'POST /dashboard/api/mobile/unbind': changeDevice,
    'PUT /dashboard/api/mobile/policy': changeDevice,
    'GET /dashboard/api/mobile/pairings': managePairing,
    'POST /dashboard/api/mobile/pairings': managePairing,
    'DELETE /dashboard/api/mobile/pairings': managePairing,
};
