"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.onMobileRevoked = onMobileRevoked;
exports.signalMobileRevoked = signalMobileRevoked;
exports.markMobileRequest = markMobileRequest;
exports.isMobileRequest = isMobileRequest;
exports.dashboardRequestToken = dashboardRequestToken;
const publicRequests = new WeakSet();
const revocations = new Map();
// --- 设备撤销与在途请求 --- //
// 为进行中的请求订阅设备撤销，返回本请求的解绑函数。
function onMobileRevoked(deviceId, stop) {
    const subscribers = revocations.get(deviceId) || new Set();
    subscribers.add(stop);
    revocations.set(deviceId, subscribers);
    return () => { subscribers.delete(stop); if (!subscribers.size)
        revocations.delete(deviceId); };
}
// 移除设备订阅并立即通知现有连接关闭。
function signalMobileRevoked(deviceId) {
    const subscribers = revocations.get(deviceId);
    revocations.delete(deviceId);
    if (subscribers)
        for (const stop of subscribers)
            stop();
}
// --- 监听来源与网页凭据 --- //
// 由加密监听器标记实际进入该入口的请求。
function markMobileRequest(req) { publicRequests.add(req); }
// 从进程内来源记录判断请求，拒绝依赖外部请求头。
function isMobileRequest(req) { return publicRequests.has(req); }
// 读网页凭据，设备专用令牌由设备认证层独立处理。
function dashboardRequestToken(req) {
    const authorization = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (authorization || !isMobileRequest(req))
        return authorization;
    if (req.headers['x-dashboard-password-only'] !== undefined)
        return '';
    const cookie = String(req.headers.cookie || '').split(';').map(item => item.trim()).find(item => item.startsWith('lian_web='));
    return cookie?.slice(9) || '';
}
