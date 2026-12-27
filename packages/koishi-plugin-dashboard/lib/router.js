'use strict';
const authRoutes = require("./routes/auth");
const galleryRoutes = require("./routes/gallery");
const configRoutes = require("./routes/config");
const agentRoutes = require("./routes/agent");
const settingsRoutes = require("./routes/settings");
const aiModelApiRoutes = require("./routes/ai-model-api");
const botRoutes = require("./routes/bot");
const deployRoutes = require("./routes/deploy");
const resourceRoutes = require("./routes/resource");
const participationRoutes = require("./routes/participation");
const protocolRoutes = require("./routes/protocol");
const jmAllowlistRoutes = require("./routes/jm-allowlist");
const messageTraceRoutes = require("./routes/message-trace");
const mobileRoutes = require("./routes/mobile");
const modules = [
    galleryRoutes, authRoutes, configRoutes, agentRoutes, settingsRoutes, aiModelApiRoutes,
    botRoutes, deployRoutes, resourceRoutes, participationRoutes, protocolRoutes,
    jmAllowlistRoutes, messageTraceRoutes, mobileRoutes,
];
const exactRoutes = new Map();
const prefixRoutes = [];
const regexRoutes = [];
for (const mod of modules) {
    for (const [key, handler] of Object.entries(mod.routes)) {
        // 同名路由曾导致用量查询被静默覆盖，注册时直接指出冲突。
        if (exactRoutes.has(key))
            throw new Error('Dashboard 路由重复注册 ' + key);
        exactRoutes.set(key, handler);
    }
    if (mod.prefixRoutes)
        prefixRoutes.push(...mod.prefixRoutes);
    if (mod.regexRoutes)
        regexRoutes.push(...mod.regexRoutes);
}
// --- 鉴权与分发 --- //
const preAuthKeys = new Set([
    'GET /dashboard/api/auth/session',
    'POST /dashboard/api/login',
    'POST /dashboard/api/auth/reset-password',
    'GET /dashboard/api/mobile/info',
    'POST /dashboard/api/mobile/pairing-info',
    'POST /dashboard/api/mobile/pair',
    'POST /dashboard/api/mobile/migrate',
    'POST /dashboard/api/mobile/challenge',
    'POST /dashboard/api/mobile/authenticate',
]);
// Dispatches an HTTP request to exact, prefix, or regex route handlers.
function dispatch(req, res, pathname, url) {
    const method = req.method;
    const key = method + ' ' + pathname;
    const handler = exactRoutes.get(key);
    // 只有已注册的公开入口可以跳过统一鉴权。
    const isPublic = handler && preAuthKeys.has(key);
    if (!isPublic && !authRoutes.authMiddleware(req, res, pathname))
        return true;
    if (handler) {
        handler(req, res, pathname, url);
        return true;
    }
    for (const pfx of prefixRoutes) {
        if (pfx.method !== method)
            continue;
        if (pathname.startsWith(pfx.prefix)) {
            pfx.handler(req, res, pathname, url);
            return true;
        }
    }
    for (const route of regexRoutes) {
        if (method !== route.method)
            continue;
        const match = pathname.match(route.pattern);
        if (match) {
            route.handler(req, res, match, pathname, url);
            return true;
        }
    }
    return false;
}
module.exports = { dispatch, exactRoutes, prefixRoutes, regexRoutes };
