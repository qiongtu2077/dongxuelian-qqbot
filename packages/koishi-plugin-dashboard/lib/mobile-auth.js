"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MobileAuthError = void 0;
exports.mobileSource = mobileSource;
exports.recordMobileLogin = recordMobileLogin;
exports.mobileLoginLimited = mobileLoginLimited;
exports.beginMobileMigration = beginMobileMigration;
exports.authorizeMobileMigration = authorizeMobileMigration;
exports.createPairing = createPairing;
exports.cancelPairing = cancelPairing;
exports.manualPairingInfo = manualPairingInfo;
exports.pairDevice = pairDevice;
exports.deviceChallenge = deviceChallenge;
exports.authenticateDevice = authenticateDevice;
exports.mobileSession = mobileSession;
exports.elevateMobileSession = elevateMobileSession;
exports.closeMobileSession = closeMobileSession;
exports.revokeMobileDevice = revokeMobileDevice;
// MODULE: 单次设备配对、挑战和短期会话；私钥永远留在客户端，失败时不回显提交材料。
const node_crypto_1 = require("node:crypto");
const mobile_transport_1 = require("./mobile-transport");
const mobile_identity_1 = require("./mobile-identity");
const mobile_legacy_1 = require("./mobile-legacy");
const mobile_state_1 = require("./mobile-state");
class MobileAuthError extends Error {
    // 仅对外返回指定的状态与安全说明。
    constructor(code, message, status = 400) {
        super(message);
        this.code = code;
        this.status = status;
    }
}
exports.MobileAuthError = MobileAuthError;
const challenges = new Map();
// 与日常登录分开，服务重启即丢弃未签名的迁移挑战。
const migrationChallenges = new Map();
// 将凭据或规范公钥编码映射为固定长度摘要。
const hash = (text) => (0, node_crypto_1.createHash)('sha256').update(text).digest('hex');
// 为配对、登录挑战和会话分别生成新的随机值。
const nonce = () => (0, node_crypto_1.randomBytes)(32).toString('base64url');
const DAY = 86400000;
const cookieName = 'lian_device';
// --- 来源、限频与审计 --- //
// 只从实际套接字读取来源地址，忽略代理声明。
function mobileSource(req) { return String(req.socket?.remoteAddress || '').slice(0, 64); }
// 审计只记动作、来源和授权标识，不记录提交的认证材料。
function audit(data, event, source, ok, deviceId, actorId) {
    data.audits.push({ at: Date.now(), event, source, ok, deviceId, actorId });
    if (data.audits.length > 1000)
        data.audits.shift();
}
// 持久记录登录结果，并按来源更新五分钟失败窗口与十五分钟锁定。
function recordMobileLogin(event, source, ok, deviceId) {
    (0, mobile_state_1.updateMobileRegistry)(data => {
        audit(data, event, source, ok, deviceId);
        const key = hash(source);
        if (ok) {
            delete data.failures[key];
            return;
        }
        const now = Date.now();
        const item = data.failures[key] || { first: now, count: 0, until: 0 };
        if (now - item.first > 300000 && !item.until) {
            item.first = now;
            item.count = 0;
        }
        item.count++;
        if (item.count >= 10)
            item.until = now + 900000;
        if (!data.failures[key] && Object.keys(data.failures).length >= 1000)
            delete data.failures[Object.keys(data.failures)[0]];
        data.failures[key] = item;
    });
}
// 在处理凭据之前判定当前来源是否仍在锁定期。
function mobileLoginLimited(source) {
    return ((0, mobile_state_1.readMobileRegistry)().failures[hash(source)]?.until || 0) > Date.now();
}
// --- 输入及签名校验 --- //
// 抛出可安全交给路由层的认证错误。
function rejectMobileAuth(code, message, status = 400) { throw new MobileAuthError(code, message, status); }
// 限制设备名与版本的显示长度，排除控制字符。
function shortText(value, fallback) {
    if (value === undefined)
        return fallback;
    if (typeof value !== 'string' || !value.trim() || value.length > 80 || /[\u0000-\u001f\u007f<>]/.test(value))
        rejectMobileAuth('INVALID_DEVICE', '设备信息无效');
    return value.trim();
}
// 设备编号按规范 SPKI 计算，禁止同一公钥追加无关字节后换一个设备身份。
function publicKey(value) {
    if (typeof value !== 'string' || value.length > 2048 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value))
        rejectMobileAuth('INVALID_KEY', '设备公钥无效');
    const der = Buffer.from(value, 'base64');
    if (der.toString('base64') !== value)
        rejectMobileAuth('INVALID_KEY', '设备公钥编码无效');
    let key;
    try {
        key = (0, node_crypto_1.createPublicKey)({ key: der, format: 'der', type: 'spki' });
    }
    catch {
        return rejectMobileAuth('INVALID_KEY', '设备公钥格式无效');
    }
    if (!key.export({ type: 'spki', format: 'der' }).equals(der))
        rejectMobileAuth('INVALID_KEY', '设备公钥编码不规范');
    const details = key.asymmetricKeyDetails;
    if (!(key.asymmetricKeyType === 'ec' && details?.namedCurve === 'prime256v1') &&
        !(key.asymmetricKeyType === 'rsa' && [2048, 3072, 4096].includes(details?.modulusLength || 0)))
        rejectMobileAuth('INVALID_KEY', '只支持 P-256 或 RSA-2048/3072/4096');
    return { key, text: value, id: hash(value) };
}
// 对指定用途的原始签名材料核验证明，拒绝非标准编码。
function proof(key, message, value) {
    if (typeof value !== 'string' || value.length > 1024 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value))
        return false;
    const signature = Buffer.from(value, 'base64');
    return signature.toString('base64') === value && (0, node_crypto_1.verify)('sha256', Buffer.from(message), key, signature);
}
// --- 旧设备迁移 --- //
// 只向旧隧道提供已绑定设备的迁移挑战，过期、撤销和重新绑定均需重新取证。
function beginMobileMigration(input) {
    const device = publicKey(input.publicKey);
    const legacy = (0, mobile_legacy_1.readLegacyBinding)(device.key);
    if (!legacy)
        rejectMobileAuth('LEGACY_UNAVAILABLE', '旧设备未绑定或未开启迁移', 403);
    const identity = (0, mobile_identity_1.publicMobileIdentity)();
    if ((0, mobile_state_1.readMobileRegistry)().devices.some(row => row.id === device.id || row.legacy === legacy.binding)) {
        rejectMobileAuth('MIGRATION_CLOSED', '该设备已登记或已撤销，不能重新迁移', 409);
    }
    const now = Date.now();
    for (const [id, row] of migrationChallenges)
        if (row.expiresAt <= now)
            migrationChallenges.delete(id);
    if (migrationChallenges.size >= 64)
        rejectMobileAuth('CHALLENGE_BUSY', '迁移请求过多，请稍后重试', 429);
    const challenge = { ...identity, address: legacy.address, id: (0, node_crypto_1.randomBytes)(16).toString('hex'), deviceId: device.id,
        nonce: nonce(), expiresAt: now + 60000, purpose: 'migration' };
    migrationChallenges.set(challenge.id, { ...challenge, binding: legacy.binding });
    return challenge;
}
// 旧手机核对完整指纹后证明仍持有原私钥。一次性资格仅保存摘要，重复申请替代旧的待用资格。
function authorizeMobileMigration(input) {
    const row = typeof input.challengeId === 'string' ? migrationChallenges.get(input.challengeId) : undefined;
    if (!row)
        rejectMobileAuth('CHALLENGE_INVALID', '迁移挑战无效', 401);
    migrationChallenges.delete(row.id);
    if (row.expiresAt <= Date.now())
        rejectMobileAuth('CHALLENGE_INVALID', '迁移挑战已过期', 401);
    const identity = (0, mobile_identity_1.publicMobileIdentity)();
    const device = publicKey(input.publicKey);
    const material = JSON.stringify([1, 'lianboard', 'migration', row.instanceId, row.deviceId, row.id, row.nonce, row.expiresAt, row.fingerprint, row.address]);
    if (device.id !== row.deviceId || input.confirmFingerprint !== true || input.fingerprint !== row.fingerprint ||
        identity.instanceId !== row.instanceId || identity.fingerprint !== row.fingerprint ||
        !proof(device.key, material, input.signature))
        rejectMobileAuth('PROOF_INVALID', '迁移证明或证书核对无效', 401);
    const id = (0, node_crypto_1.randomBytes)(16).toString('hex'), code = nonce(), now = Date.now(), expiresAt = now + 120000;
    (0, mobile_state_1.updateMobileRegistry)(data => {
        const grant = (0, mobile_legacy_1.readLegacyBinding)(device.key);
        if (!grant || grant.binding !== row.binding || grant.address !== row.address ||
            data.devices.some(item => item.id === device.id || item.legacy === row.binding)) {
            rejectMobileAuth('MIGRATION_CLOSED', '旧授权已变化或迁移已结束', 409);
        }
        data.pairings = data.pairings.filter(item => !item.legacy || item.keyHash !== device.id);
        // 证书、实例或配置地址在签发后变化，原资格不能跨环境消费。
        const legacy = hash(JSON.stringify([row.binding, row.instanceId, row.fingerprint, row.address]));
        data.pairings.push({ id, hash: hash(code), createdAt: now, expiresAt, keyHash: device.id, legacy });
        audit(data, 'migration.authorized', 'ssh', true, device.id);
    });
    return { ...identity, address: row.address, pairingId: id, code, expiresAt, purpose: 'migrate' };
}
// --- 配对与登录 --- //
// 普通管理员配对码与迁移资格使用不同的签名用途和名额。
function createPairing(address, name, source) {
    const identity = (0, mobile_identity_1.publicMobileIdentity)();
    const origin = (0, mobile_identity_1.normalizeServerAddress)(address);
    const label = shortText(name, identity.name);
    const id = (0, node_crypto_1.randomBytes)(16).toString('hex'), code = nonce(), expiresAt = Date.now() + 600000;
    (0, mobile_state_1.updateMobileRegistry)(data => {
        if (data.pairings.filter(item => !item.legacy && !item.cancelled && !item.deviceId).length >= 10)
            rejectMobileAuth('PAIRING_LIMIT', '最多保留十个待用配对码', 409);
        data.pairings.push({ id, hash: hash(code), createdAt: Date.now(), expiresAt });
        audit(data, 'pairing.created', source, true);
    });
    return { ...identity, name: label, address: origin, pairingId: id, code, expiresAt };
}
// 取消尚未被设备消费的单次配对码。
function cancelPairing(id, source) {
    (0, mobile_state_1.updateMobileRegistry)(data => {
        const pair = data.pairings.find(item => item.id === id);
        if (!pair || pair.deviceId)
            rejectMobileAuth('PAIRING_GONE', '配对码已失效或已被使用', 409);
        pair.cancelled = true;
        audit(data, 'pairing.cancelled', source, true);
    });
}
// 每台设备按签名用途分别轮换会话，重新登录时不继承管理员复核。
function issueSession(data, device, source, tools = false) {
    const token = nonce(), expiresAt = Date.now() + (tools ? 15 * 60000 : DAY);
    // 原生客户端与内置工具各保留一个会话，后台通知续期不应打断工具写入。
    data.sessions = data.sessions.filter(row => row.deviceId !== device.id || !!row.tools !== tools);
    const scope = tools ? { tools: true } : {};
    data.sessions.push({ hash: hash(token), deviceId: device.id, expiresAt, adminUntil: 0, ...scope });
    device.lastSeen = Date.now();
    device.source = source;
    audit(data, 'device.authenticated', source, true, device.id);
    return { token, expiresAt, deviceId: device.id, instanceId: (0, mobile_identity_1.getMobileIdentity)().instanceId, protocol: 1, ...scope };
}
// 扫码、粘贴和手输均在核对实例及完整指纹后才接收配对凭据。
function confirmedIdentity(input) {
    const identity = (0, mobile_identity_1.getMobileIdentity)();
    if (input.protocol !== 1)
        rejectMobileAuth('CLIENT_UPGRADE_REQUIRED', '请升级客户端至支持协议 1 的版本', 426);
    if (input.instanceId !== identity.instanceId)
        rejectMobileAuth('INSTANCE_MISMATCH', '服务器实例不一致，请重新配对', 409);
    if (input.confirmFingerprint !== true || input.fingerprint !== identity.fingerprint)
        rejectMobileAuth('FINGERPRINT_MISMATCH', '请先从可信页面核对完整证书指纹', 409);
    return identity;
}
// 手输只需要地址和一次性码，向持码者返回生成同一份签名所需的精确编号和时间。
function manualPairingInfo(input) {
    const { instanceId, fingerprint } = confirmedIdentity(input);
    if (typeof input.code !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(input.code)) {
        rejectMobileAuth('PAIRING_INVALID', '配对码无效、过期或已取消', 401);
    }
    const digest = Buffer.from(hash(input.code));
    const pair = (0, mobile_state_1.readMobileRegistry)().pairings.find(item => !item.legacy && !item.cancelled && !item.deviceId &&
        item.expiresAt > Date.now() && (0, node_crypto_1.timingSafeEqual)(Buffer.from(item.hash), digest));
    if (!pair)
        rejectMobileAuth('PAIRING_INVALID', '配对码无效、过期或已取消', 401);
    return { protocol: 1, instanceId, fingerprint, pairingId: pair.id, expiresAt: pair.expiresAt };
}
// 在同一事务内核对证明、复查旧授权、消费资格并登记，回包丢失不重复签发会话。
function pairDevice(input, source, purpose = 'pair') {
    const identity = confirmedIdentity(input);
    const deviceKey = publicKey(input.publicKey);
    const name = shortText(input.name, 'Android 设备'), version = shortText(input.version, '未知');
    return (0, mobile_state_1.updateMobileRegistry)(data => {
        const pair = data.pairings.find(item => item.id === input.pairingId);
        if (!pair || pair.cancelled || Boolean(pair.legacy) !== (purpose === 'migrate') || typeof input.code !== 'string' || input.code.length > 100 ||
            !(0, node_crypto_1.timingSafeEqual)(Buffer.from(pair.hash), Buffer.from(hash(input.code))))
            rejectMobileAuth('PAIRING_INVALID', '配对码无效、过期或已取消', 401);
        const material = JSON.stringify([1, 'lianboard', purpose, identity.instanceId, pair.id, pair.expiresAt, identity.fingerprint, deviceKey.id, input.code]);
        if (!proof(deviceKey.key, material, input.signature))
            rejectMobileAuth('PROOF_INVALID', '设备签名未通过验证', 401);
        let binding;
        if (purpose === 'migrate') {
            if (pair.keyHash !== deviceKey.id)
                rejectMobileAuth('PROOF_INVALID', '迁移设备不匹配', 401);
            const grant = (0, mobile_legacy_1.readLegacyBinding)(deviceKey.key);
            if (!grant || hash(JSON.stringify([grant.binding, identity.instanceId, identity.fingerprint, grant.address])) !== pair.legacy) {
                rejectMobileAuth('MIGRATION_CLOSED', '旧授权或服务器身份已变化', 409);
            }
            binding = grant.binding;
        }
        let device = data.devices.find(row => row.id === deviceKey.id);
        if (pair.deviceId) {
            if (pair.deviceId !== deviceKey.id || pair.keyHash !== deviceKey.id || !device || device.revokedAt)
                rejectMobileAuth('PAIRING_USED', '配对码已使用', 409);
            // 丢失原响应时只返回已登记事实，必须通过新的随机挑战证明仍持有私钥。
            return { deviceId: device.id, instanceId: identity.instanceId, protocol: 1, recover: true };
        }
        if (device || (binding && data.devices.some(item => item.legacy === binding)))
            rejectMobileAuth('DEVICE_EXISTS', '该设备已经登记，请使用设备登录或生成新密钥', 409);
        if (data.devices.filter(row => !row.revokedAt).length >= data.maxDevices)
            rejectMobileAuth('DEVICE_LIMIT', '已达到设备数量上限', 409);
        device = { id: deviceKey.id, key: deviceKey.text, name, version, source, boundAt: Date.now(), lastSeen: 0 };
        if (binding) {
            device.legacy = binding;
            audit(data, 'migration.completed', source, true, device.id);
        }
        data.devices.push(device);
        pair.deviceId = device.id;
        pair.keyHash = device.id;
        return issueSession(data, device, source);
    });
}
// 只为注册表中的有效设备签发一次性登录挑战。
function deviceChallenge(input) {
    const identity = (0, mobile_identity_1.getMobileIdentity)();
    if (input.instanceId !== identity.instanceId)
        rejectMobileAuth('INSTANCE_MISMATCH', '服务器实例不一致', 409);
    const now = Date.now();
    for (const [id, row] of challenges)
        if (row.expiresAt <= now)
            challenges.delete(id);
    const device = (0, mobile_state_1.readMobileRegistry)().devices.find(row => row.id === input.deviceId && !row.revokedAt);
    if (!device)
        rejectMobileAuth('DEVICE_REVOKED', '设备未授权或已经撤销', 401);
    if (challenges.size >= 512)
        rejectMobileAuth('CHALLENGE_BUSY', '登录请求过多，请稍后重试', 429);
    const row = { id: (0, node_crypto_1.randomBytes)(16).toString('hex'), nonce: nonce(), expiresAt: now + 60000, deviceId: device.id,
        instanceId: identity.instanceId, fingerprint: identity.fingerprint };
    const purpose = input.purpose === 'tools' ? 'tools' : 'login';
    challenges.set(row.id, { ...row, purpose });
    return { ...row, protocol: 1, purpose };
}
// 先消费一次性挑战，再在登记事务中核对签名和最新撤销状态。
function authenticateDevice(input, source) {
    const row = typeof input.challengeId === 'string' ? challenges.get(input.challengeId) : undefined;
    if (row)
        challenges.delete(row.id);
    if (!row || row.expiresAt <= Date.now())
        rejectMobileAuth('CHALLENGE_INVALID', '登录挑战已过期或已使用', 401);
    const identity = (0, mobile_identity_1.getMobileIdentity)();
    if (input.instanceId !== row.instanceId || input.deviceId !== row.deviceId || identity.instanceId !== row.instanceId || identity.fingerprint !== row.fingerprint)
        rejectMobileAuth('IDENTITY_MISMATCH', '设备、实例或证书已变化', 401);
    return (0, mobile_state_1.updateMobileRegistry)(data => {
        const device = data.devices.find(item => item.id === row.deviceId && !item.revokedAt);
        if (!device)
            rejectMobileAuth('DEVICE_REVOKED', '设备已经撤销', 401);
        // 用途由一次性挑战决定并纳入签名，旧版登录证明不能转为工具权限。
        const material = JSON.stringify([1, 'lianboard', row.purpose, row.instanceId, row.deviceId, row.id, row.nonce, row.expiresAt, row.fingerprint]);
        if (!proof(publicKey(device.key).key, material, input.signature))
            rejectMobileAuth('PROOF_INVALID', '登录签名无效', 401);
        device.version = shortText(input.version, device.version);
        return issueSession(data, device, source, row.purpose === 'tools');
    });
}
// --- 会话使用与撤销 --- //
// 从授权头或设备 Cookie 取回凭据，尊重仅口令模式。
function requestSessionToken(req) {
    const bearer = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(String(req.headers.authorization || ''));
    if (bearer)
        return bearer[1];
    if (req.headers['x-dashboard-password-only'] !== undefined)
        return '';
    const cookie = String(req.headers.cookie || '').split(';').map(item => item.trim()).find(item => item.startsWith(cookieName + '='));
    return cookie?.slice(cookieName.length + 1) || '';
}
// 每次检查会话和公钥授权，只按分钟更新最近访问记录。
function mobileSession(req) {
    if (!(0, mobile_transport_1.isMobileRequest)(req))
        return null;
    const token = requestSessionToken(req);
    if (!/^[A-Za-z0-9_-]{43}$/.test(token))
        return null;
    const data = (0, mobile_state_1.readMobileRegistry)();
    const session = data.sessions.find(row => row.hash === hash(token) && row.expiresAt > Date.now());
    if (!session)
        return null;
    // 工具会话仅供已核对证书的原生传输层使用，不接受网页 Cookie。
    if (session.tools && req.headers.authorization !== 'Bearer ' + token)
        return null;
    const device = data.devices.find(row => row.id === session.deviceId && !row.revokedAt);
    if (device && Date.now() - device.lastSeen >= 60000) {
        (0, mobile_state_1.updateMobileRegistry)(current => {
            const latest = current.devices.find(row => row.id === device.id && !row.revokedAt);
            if (latest) {
                latest.lastSeen = Date.now();
                latest.source = mobileSource(req);
            }
        });
    }
    // 记录实际通过验证的凭据来源。无效授权头回落到网页 Cookie 时不能取得应用权限。
    return device ? { device, session, instanceId: (0, mobile_identity_1.getMobileIdentity)().instanceId,
        viaBearer: req.headers.authorization === 'Bearer ' + token } : null;
}
// 只给刚通过复核的设备会话写入限时授权及复核时的凭据标记。
function elevateMobileSession(req, adminStamp) {
    const authorized = mobileSession(req);
    if (!authorized)
        rejectMobileAuth('DEVICE_REVOKED', '设备授权已失效', 401);
    (0, mobile_state_1.updateMobileRegistry)(data => {
        const session = data.sessions.find(row => row.hash === authorized.session.hash);
        const device = data.devices.find(row => row.id === authorized.device.id && !row.revokedAt);
        if (!session || !device)
            rejectMobileAuth('DEVICE_REVOKED', '设备授权已失效', 401);
        session.adminUntil = Math.min(session.expiresAt, Date.now() + 15 * 60000);
        session.adminStamp = adminStamp;
        audit(data, 'device.admin_verified', mobileSource(req), true, device.id);
    });
}
// 删除当前会话，设备下次仍可使用已登记的公钥登录。
function closeMobileSession(req) {
    const token = requestSessionToken(req);
    if (token)
        (0, mobile_state_1.updateMobileRegistry)(data => { data.sessions = data.sessions.filter(row => row.hash !== hash(token)); });
}
// 记录实际操作设备与目标，清理旧资格并通知仍在使用该身份的连接。
function revokeMobileDevice(id, source, actorId) {
    (0, mobile_state_1.updateMobileRegistry)(data => {
        const device = data.devices.find(row => row.id === id);
        if (!device)
            rejectMobileAuth('DEVICE_MISSING', '设备不存在', 404);
        device.revokedAt = Date.now();
        data.sessions = data.sessions.filter(row => row.deviceId !== device.id);
        data.pairings = data.pairings.filter(row => row.deviceId !== device.id && row.keyHash !== device.id);
        audit(data, 'device.revoked', source, true, device.id, actorId);
    });
    (0, mobile_transport_1.signalMobileRevoked)(String(id));
}
