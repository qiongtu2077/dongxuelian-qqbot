'use strict';
const trusted_access_1 = require("../trusted-access");
const mobile_transport_1 = require("../mobile-transport");
const mobile_auth_1 = require("../mobile-auth");
const fs = require('fs');
const { json, log, collectBody, getRemoteAddress, writeFileSyncSafe, } = require('../utils');
const { isLocalAuthBypass, isLoginRateLimited, recordLoginFailure, clearLoginFails, getAccessPasswordRecord, getAdminPassword, createToken, createAdminToken, validateToken, validateAdminToken, requireAdmin, getResetToken, generateResetToken, resetDashboardCredentials, rotateSessionSecret, mobileAdminStamp, hasMobileAdmin, safeCompare, verifyPassword, hashPassword, removeLegacyAccessPasswordAfterUpgrade, } = require('../auth');
const { ADMIN_PWD_FILE, ACCESS_PWD_FILE, LEGACY_ACCESS_PWD_FILE } = require('../paths');
function parseBody(body) {
    const parsed = JSON.parse(body);
    return parsed && typeof parsed === 'object' ? parsed : {};
}
// 设备注册表损坏时拒绝公网口令校验，不绕过持久锁定，也不妨碍本机恢复入口。
function rejectMobileLogin(req, res, ip) {
    if (!(0, mobile_transport_1.isMobileRequest)(req))
        return false;
    try {
        if (!(0, mobile_auth_1.mobileLoginLimited)(ip))
            return false;
        json(res, { ok: false, code: 'LOGIN_LOCKED', message: '连续验证失败，请稍后再试' }, 429);
    }
    catch {
        json(res, { ok: false, code: 'DEVICE_STORE_UNAVAILABLE', message: '设备认证暂不可用' }, 503);
    }
    return true;
}
// Handles access-password login and returns a normal dashboard token.
function handleLogin(req, res) {
    const loginIp = getRemoteAddress(req);
    if (rejectMobileLogin(req, res, loginIp))
        return;
    if (!isLocalAuthBypass(req) && isLoginRateLimited(loginIp)) {
        return json(res, { ok: false, message: 'too many login attempts; please try again later' }, 429);
    }
    collectBody(req, res, (body) => {
        try {
            const { password: rawPassword } = parseBody(body);
            const password = String(rawPassword || '');
            const accessRecord = getAccessPasswordRecord();
            const stored = accessRecord.value;
            if (!stored && !isLocalAuthBypass(req)) {
                log('login rejected: access password is not configured');
                return json(res, { ok: false, message: 'access password is not configured' }, 503);
            }
            if (isLocalAuthBypass(req)) {
                clearLoginFails(loginIp);
                return json(res, { ok: true, token: createToken() });
            }
            verifyPassword(password, stored, ACCESS_PWD_FILE).then((match) => {
                if (match) {
                    return removeLegacyAccessPasswordAfterUpgrade(accessRecord, password).then(() => {
                        clearLoginFails(loginIp);
                        const token = createToken();
                        if ((0, mobile_transport_1.isMobileRequest)(req)) {
                            (0, mobile_auth_1.recordMobileLogin)('web.login', loginIp, true);
                            res.setHeader('Set-Cookie', `lian_web=${token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=604800`);
                        }
                        return json(res, { ok: true, token });
                    });
                }
                recordLoginFailure(loginIp);
                if ((0, mobile_transport_1.isMobileRequest)(req))
                    (0, mobile_auth_1.recordMobileLogin)('web.login', loginIp, false);
                log('login failed');
                return json(res, { ok: false, message: 'password is incorrect' }, 401);
            }).catch(() => {
                return json(res, { ok: false, message: 'internal authentication error' }, 500);
            });
        }
        catch {
            return json(res, { ok: false, message: 'invalid request' }, 400);
        }
    });
}
// Verifies the admin password after normal access-token authentication.
function handleAdminVerify(req, res) {
    const loginIp = getRemoteAddress(req);
    if (isLocalAuthBypass(req))
        return json(res, { ok: true, token: createAdminToken() });
    if (rejectMobileLogin(req, res, loginIp))
        return;
    if (isLoginRateLimited(loginIp)) {
        return json(res, { ok: false, message: 'too many authentication attempts; please try again later' }, 429);
    }
    collectBody(req, res, (body) => {
        try {
            const { password: rawPassword } = parseBody(body);
            const password = String(rawPassword || '');
            const stored = getAdminPassword();
            const initialDevice = (0, mobile_auth_1.mobileSession)(req);
            // 异步校验期间若发生改密，旧密码不得取得新一轮管理员权限。
            const stamp = initialDevice ? mobileAdminStamp(initialDevice.session) : '';
            verifyPassword(password, stored, ADMIN_PWD_FILE).then((match) => {
                if (initialDevice && (0, mobile_auth_1.mobileSession)(req)?.session.hash !== initialDevice.session.hash) {
                    return json(res, { ok: false, code: 'DEVICE_REVOKED', message: '设备授权已经失效' }, 401);
                }
                if (match) {
                    clearLoginFails(loginIp);
                    if ((0, mobile_transport_1.isMobileRequest)(req)) {
                        const device = (0, mobile_auth_1.mobileSession)(req);
                        if (device) {
                            if (!safeCompare(stamp, mobileAdminStamp(device.session))) {
                                return json(res, { ok: false, code: 'ADMIN_REQUIRED', message: '凭据已变更，请重新验证管理员密码' }, 403);
                            }
                            (0, mobile_auth_1.elevateMobileSession)(req, stamp);
                            (0, mobile_auth_1.recordMobileLogin)('device.admin', loginIp, true, device.device.id);
                            return json(res, { ok: true, device: true, expiresAt: Math.min(device.session.expiresAt, Date.now() + 15 * 60000) });
                        }
                        (0, mobile_auth_1.recordMobileLogin)('web.admin', loginIp, true);
                    }
                    return json(res, { ok: true, token: createAdminToken() });
                }
                recordLoginFailure(loginIp);
                if ((0, mobile_transport_1.isMobileRequest)(req))
                    (0, mobile_auth_1.recordMobileLogin)('admin.failed', loginIp, false);
                return json(res, { ok: false, message: 'admin password is incorrect', code: 'ADMIN_PASSWORD_INCORRECT' }, 403);
            }).catch(() => {
                return json(res, { ok: false, message: 'internal authentication error' }, 500);
            });
        }
        catch {
            return json(res, { ok: false, message: 'invalid request' }, 400);
        }
    });
}
// Changes access/admin passwords and rotates token signing secrets.
function handleChangePassword(req, res) {
    if (isLocalAuthBypass(req)) {
        return json(res, { ok: false, message: 'password login is disabled in local deployer mode', code: 'AUTH_DISABLED_LOCAL' }, 400);
    }
    if (!requireAdmin(req, res))
        return;
    collectBody(req, res, (body) => {
        try {
            const { type, oldPassword, newPassword } = parseBody(body);
            if (!newPassword || newPassword.length < 3) {
                return json(res, { ok: false, message: 'new password must be at least 3 characters' }, 400);
            }
            if (!/^[A-Za-z0-9_~!@#$%^&*()\-+=\[\]{}<>,.?/|\\:;"'`]+$/.test(newPassword)) {
                return json(res, { ok: false, message: 'password contains unsupported characters' }, 400);
            }
            if (type === 'admin') {
                const stored = getAdminPassword();
                verifyPassword(String(oldPassword || ''), stored, ADMIN_PWD_FILE).then(async (match) => {
                    if (!match) {
                        return json(res, { ok: false, message: 'current admin password is incorrect', code: 'CURRENT_ADMIN_PASSWORD_INCORRECT' }, 403);
                    }
                    const hash = await hashPassword(newPassword);
                    writeFileSyncSafe(ADMIN_PWD_FILE, hash);
                    rotateSessionSecret();
                    return json(res, { ok: true, message: 'admin password updated' });
                }).catch(() => {
                    return json(res, { ok: false, message: 'internal authentication error' }, 500);
                });
            }
            else if (type === 'access') {
                hashPassword(newPassword).then((hash) => {
                    writeFileSyncSafe(ACCESS_PWD_FILE, hash);
                    rotateSessionSecret();
                    return json(res, { ok: true, message: 'access password updated; please log in again' });
                }).catch(() => {
                    return json(res, { ok: false, message: 'internal authentication error' }, 500);
                });
            }
            else {
                return json(res, { ok: false, message: 'invalid password type' }, 400);
            }
        }
        catch {
            return json(res, { ok: false, message: 'invalid request' }, 400);
        }
    });
}
// Resets password files using the filesystem reset token.
function handleResetPassword(req, res) {
    if ((0, mobile_transport_1.isMobileRequest)(req))
        return json(res, { ok: false, message: '密码恢复只允许本机入口' }, 403);
    if (isLocalAuthBypass(req)) {
        return json(res, { ok: false, message: 'password login is disabled in local deployer mode', code: 'AUTH_DISABLED_LOCAL' }, 400);
    }
    collectBody(req, res, (body) => {
        try {
            const { resetToken } = parseBody(body);
            const stored = getResetToken();
            const inputToken = String(resetToken || '').trim();
            const storedToken = String(stored || '').trim();
            if (!storedToken || !inputToken || !safeCompare(inputToken, storedToken)) {
                return json(res, { ok: false, message: 'reset token is invalid' }, 403);
            }
            try {
                fs.unlinkSync(ACCESS_PWD_FILE);
            }
            catch { /* non-critical: reset cleanup best effort */ }
            try {
                fs.unlinkSync(ADMIN_PWD_FILE);
            }
            catch { /* non-critical: reset cleanup best effort */ }
            try {
                fs.unlinkSync(LEGACY_ACCESS_PWD_FILE);
            }
            catch { /* non-critical: reset cleanup best effort */ }
            resetDashboardCredentials();
            generateResetToken();
            return json(res, { ok: true, message: 'passwords were reset to new random values; read the dashboard password files on the server' });
        }
        catch {
            return json(res, { ok: false, message: 'invalid request' }, 400);
        }
    });
}
// Enforces normal access-token authentication for dashboard API routes.
function authMiddleware(req, res, pathname) {
    if ((0, mobile_transport_1.isMobileRequest)(req)) {
        try {
            if ((0, mobile_auth_1.mobileSession)(req) || validateToken((0, mobile_transport_1.dashboardRequestToken)(req)))
                return true;
            json(res, { ok: false, code: 'AUTH_REQUIRED', message: '需要登录或配对设备' }, 401);
        }
        catch {
            json(res, { ok: false, message: '设备认证暂不可用' }, 503);
        }
        return false;
    }
    // 已登录的受信来源可以提交管理员密码，仍由 handleAdminVerify 校验、限频和签发令牌。
    if (req.method === 'POST' && pathname === '/dashboard/api/admin/verify' &&
        (0, trusted_access_1.hasTrustedDashboardAccess)(req, '/dashboard/api/auth/session'))
        return true;
    const isPublicGalleryImage = pathname.startsWith('/dashboard/api/gallery/image/') && req.method === 'GET';
    const isPublicReleaseStatus = pathname === '/dashboard/api/release-status' && req.method === 'GET';
    if (pathname.startsWith('/dashboard/api/') && !isPublicGalleryImage && !isPublicReleaseStatus && !isLocalAuthBypass(req) && !(0, trusted_access_1.hasTrustedDashboardAccess)(req, pathname)) {
        const authHeader = String(req.headers['authorization'] || '');
        const token = authHeader.replace(/^Bearer\s+/i, '');
        if (!validateToken(token)) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, message: 'login required', code: 'AUTH_REQUIRED' }));
            return false;
        }
    }
    return true;
}
/** 返回实际请求已经具有的权限，不签发凭据，不泄露配置或客户地址。 */
function handleSession(req, res) {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
        const local = isLocalAuthBypass(req);
        const source = (0, trusted_access_1.hasTrustedDashboardAccess)(req, '/dashboard/api/auth/session');
        const device = (0, mobile_auth_1.mobileSession)(req);
        const access = !!(local || source || device || validateToken((0, mobile_transport_1.dashboardRequestToken)(req)));
        const tools = !!device?.session.tools;
        const admin = device ? tools || hasMobileAdmin(device.session) : access && !!(local || source || validateAdminToken(req.headers['x-admin-token']));
        const mode = device ? 'device' : local ? 'local' : source ? 'source' : access ? 'password' : 'anonymous';
        json(res, { ok: true, access, admin, mode, ...(tools ? { tools: true } : {}), ...((0, mobile_transport_1.isMobileRequest)(req) ? { secureEntry: true } : {}) });
    }
    catch {
        json(res, { ok: false, message: '设备认证暂不可用' }, 503);
    }
}
const routes = {
    'GET /dashboard/api/auth/session': handleSession,
    'POST /dashboard/api/login': handleLogin,
    'POST /dashboard/api/admin/verify': handleAdminVerify,
    'PUT /dashboard/api/auth/password': handleChangePassword,
    'POST /dashboard/api/auth/reset-password': handleResetPassword,
};
module.exports = { routes, authMiddleware: authMiddleware };
