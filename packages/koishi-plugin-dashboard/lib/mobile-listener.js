"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.authorizePublicEntry = authorizePublicEntry;
exports.createMobileListener = createMobileListener;
exports.startMobileListener = startMobileListener;
// MODULE: 新 HTTPS 入口不继承本机、SSH 或可信代理免密；公开静态登录壳与最小配对协议。
const node_https_1 = require("node:https");
const mobile_identity_1 = require("./mobile-identity");
const mobile_transport_1 = require("./mobile-transport");
const mobile_auth_1 = require("./mobile-auth");
const { validateToken } = require('./auth');
const { json } = require('./utils');
const anonymous = new Set(['GET /dashboard/api/auth/session', 'POST /dashboard/api/login', 'GET /dashboard/api/mobile/info',
    'POST /dashboard/api/mobile/pairing-info', 'POST /dashboard/api/mobile/pair', 'POST /dashboard/api/mobile/migrate',
    'POST /dashboard/api/mobile/challenge', 'POST /dashboard/api/mobile/authenticate']);
// 先标明真实入口，未认证请求仅能访问登录静态资源和指定的认证接口。
function authorizePublicEntry(req, res) {
    (0, mobile_transport_1.markMobileRequest)(req);
    let path;
    try {
        path = new URL(req.url || '/', 'https://localhost').pathname;
    }
    catch {
        json(res, { ok: false }, 400);
        return false;
    }
    const key = `${req.method} ${path}`;
    if (path === '/dashboard/api/auth/reset-password') {
        json(res, { ok: false, message: '密码恢复只允许本机入口' }, 403);
        return false;
    }
    if (anonymous.has(key))
        return true;
    if (req.method === 'GET' && (path === '/' || path === '/dashboard' || path === '/dashboard/' || path === '/dashboard/index.html' ||
        path.startsWith('/dashboard/assets/') || path.startsWith('/dashboard/backgrounds/')))
        return true;
    try {
        const device = (0, mobile_auth_1.mobileSession)(req);
        if (device) {
            if (!path.endsWith('/mobile/unbind') && !path.endsWith('/mobile/revoke')) {
                const off = (0, mobile_transport_1.onMobileRevoked)(device.device.id, () => res.destroy());
                res.once('close', off);
            }
            return true;
        }
        if (validateToken((0, mobile_transport_1.dashboardRequestToken)(req)))
            return true;
        json(res, { ok: false, code: 'AUTH_REQUIRED', message: '需要登录或配对设备' }, 401);
    }
    catch {
        json(res, { ok: false, message: '设备认证暂不可用' }, 503);
    }
    return false;
}
// 使用独立的加密监听器，禁止缓存认证响应。
function createMobileListener(handler) {
    const { key, cert } = (0, mobile_identity_1.ensureMobileIdentity)();
    const server = (0, node_https_1.createServer)({ key, cert, minVersion: 'TLSv1.2' }, (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Referrer-Policy', 'no-referrer');
        if (authorizePublicEntry(req, res))
            handler(req, res);
    });
    server.on('upgrade', req => (0, mobile_transport_1.markMobileRequest)(req));
    return server;
}
// 可选入口初始化失败时保留原控制台与修复通道，绝不回落为新的明文监听。
function startMobileListener(handler) {
    if (process.env.DASHBOARD_HTTPS_ENABLED !== '1')
        return;
    const port = Number(process.env.DASHBOARD_HTTPS_PORT || 443);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        console.error('[dashboard] HTTPS 入口已停用，DASHBOARD_HTTPS_PORT 必须为有效端口');
        return;
    }
    let server;
    try {
        server = createMobileListener(handler);
    }
    catch {
        console.error('[dashboard] HTTPS 入口已停用，请检查证书、外部地址、OpenSSL 和设备目录权限');
        return;
    }
    server.on('error', error => console.error('[dashboard] HTTPS 入口启动失败', error.code || 'UNKNOWN'));
    server.listen(port, process.env.DASHBOARD_HTTPS_HOST || '0.0.0.0', () => console.log(`[dashboard] HTTPS 设备入口端口 ${port}，首次绑定须核对证书指纹`));
    return server;
}
