"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getMobileIdentity = getMobileIdentity;
exports.ensureMobileIdentity = ensureMobileIdentity;
exports.normalizeServerAddress = normalizeServerAddress;
exports.publicMobileIdentity = publicMobileIdentity;
// MODULE: 服务器实例与自签名证书，现有材料损坏时拒绝重建，避免静默改变已核对的指纹。
const node_crypto_1 = require("node:crypto");
const node_fs_1 = require("node:fs");
const node_child_process_1 = require("node:child_process");
const node_net_1 = require("node:net");
const node_path_1 = require("node:path");
const mobile_state_1 = require("./mobile-state");
const directory = (0, node_path_1.join)(mobile_state_1.MOBILE_ROOT, 'identity');
// --- 服务器身份与首次签发 --- //
// 只接受管理员显式给出的外部主机，不信任请求头或配对表单作为证书签发来源。
function certificateNames() {
    const names = new Set(['DNS:localhost', 'IP:127.0.0.1', 'IP:::1']);
    const address = process.env.DASHBOARD_MOBILE_PUBLIC_ORIGIN;
    if (address) {
        const { hostname } = new URL(normalizeServerAddress(address));
        const host = hostname.startsWith('[') ? hostname.slice(1, -1) : hostname;
        if ((0, node_net_1.isIP)(host)) {
            if (host === '0.0.0.0' || host === '::')
                throw new Error('请指定实际访问地址');
            names.add('IP:' + host);
        }
        else {
            // 限制每个主机标签，防止通配符或分隔符改变 OpenSSL 扩展含义。
            const labels = host.split('.');
            if (host.length > 253 || labels.some(label => !/^[a-z0-9-]{1,63}$/.test(label) || label.startsWith('-') || label.endsWith('-'))) {
                throw new Error('移动端外部主机名无效');
            }
            names.add('DNS:' + host);
        }
    }
    return 'subjectAltName=' + [...names].join(',');
}
// 重用已签发的服务器身份，检查有效期、公私钥和自签名，错误时交由维护者处理。
function getMobileIdentity() {
    const identity = JSON.parse((0, node_fs_1.readFileSync)((0, node_path_1.join)(directory, 'instance.json'), 'utf8'));
    if (identity.version !== 1 || !/^[a-f0-9-]{36}$/.test(identity.instanceId) || typeof identity.name !== 'string' || identity.name.length > 80)
        throw new Error('服务器身份无效');
    const cert = (0, node_fs_1.readFileSync)((0, node_path_1.join)(directory, 'certificate.pem'), 'utf8');
    const key = (0, node_fs_1.readFileSync)((0, node_path_1.join)(directory, 'private.pem'), 'utf8');
    const certificate = new node_crypto_1.X509Certificate(cert);
    if (Date.now() < Date.parse(certificate.validFrom) || Date.now() >= Date.parse(certificate.validTo)) {
        throw new Error('服务器证书不在有效期内');
    }
    if (!certificate.checkPrivateKey((0, node_crypto_1.createPrivateKey)(key)))
        throw new Error('服务器证书与私钥不匹配');
    if (!certificate.verify((0, node_crypto_1.createPublicKey)(cert)))
        throw new Error('服务器证书不是有效的自签名证书');
    return { ...identity, cert, key, fingerprint: certificate.fingerprint256.replace(/:/g, '').toLowerCase(), validTo: certificate.validTo };
}
// 仅新环境生成证书。修改外部地址不会自动更换已有证书或实例。
function ensureMobileIdentity() {
    if ((0, node_fs_1.existsSync)(directory))
        return getMobileIdentity();
    if ((0, node_fs_1.existsSync)((0, node_path_1.join)(mobile_state_1.MOBILE_ROOT, 'registry.json')))
        throw new Error('设备记录已存在，拒绝在缺失实例身份时重新生成');
    const names = certificateNames();
    (0, node_fs_1.mkdirSync)(mobile_state_1.MOBILE_ROOT, { recursive: true, mode: 0o700 });
    const temp = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)(mobile_state_1.MOBILE_ROOT, '.identity-'));
    try {
        (0, node_fs_1.chmodSync)(temp, 0o700);
        const key = (0, node_crypto_1.generateKeyPairSync)('ec', { namedCurve: 'prime256v1', privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey;
        (0, node_fs_1.writeFileSync)((0, node_path_1.join)(temp, 'private.pem'), key, { mode: 0o600, flag: 'wx' });
        const env = { ...process.env, MSYS_NO_PATHCONV: '1' };
        try {
            (0, node_child_process_1.execFileSync)('openssl', ['req', '-x509', '-new', '-sha256', '-days', '3650', '-key', (0, node_path_1.join)(temp, 'private.pem'),
                '-out', (0, node_path_1.join)(temp, 'certificate.pem'), '-subj', '/CN=LianBoard Console',
                '-addext', 'basicConstraints=critical,CA:FALSE', '-addext', 'keyUsage=critical,digitalSignature',
                '-addext', 'extendedKeyUsage=serverAuth', '-addext', names], { timeout: 15000, windowsHide: true, stdio: 'pipe', env });
        }
        catch {
            throw new Error('无法生成证书，请确认已安装 OpenSSL 且数据目录可写');
        }
        (0, node_fs_1.chmodSync)((0, node_path_1.join)(temp, 'certificate.pem'), 0o600);
        const identity = { version: 1, instanceId: (0, node_crypto_1.randomUUID)(), name: '莲莲控制台', createdAt: Date.now() };
        (0, node_fs_1.writeFileSync)((0, node_path_1.join)(temp, 'instance.json'), JSON.stringify(identity), { mode: 0o600, flag: 'wx' });
        (0, node_fs_1.renameSync)(temp, directory);
        return getMobileIdentity();
    }
    finally {
        (0, node_fs_1.rmSync)(temp, { recursive: true, force: true });
    }
}
// --- 公开的服务器信息 --- //
// 限定为加密根地址或控制台地址，拒绝携带用户信息、参数或片段。
function normalizeServerAddress(input) {
    if (typeof input !== 'string' || input.length > 512)
        throw new RangeError('请输入 HTTPS 地址');
    const url = new URL(input);
    if (url.protocol !== 'https:' || !url.hostname || url.username || url.password || url.search || url.hash || !['/', '/dashboard', '/dashboard/'].includes(url.pathname))
        throw new RangeError('请输入无凭据、无参数的 HTTPS 根地址或控制台地址');
    return url.origin;
}
// 只发布实例与核对信息，私钥和内部存储路径不离开进程。
function publicMobileIdentity() {
    const { instanceId, name, fingerprint, validTo } = getMobileIdentity();
    return { protocol: 1, minClientProtocol: 1, instanceId, name, fingerprint, validTo };
}
