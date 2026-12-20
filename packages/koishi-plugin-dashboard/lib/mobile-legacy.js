"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.readLegacyBinding = readLegacyBinding;
/**
 * MODULE: 只读检查旧手机客户端的授权名额。
 * 职责：核对受限 SSH 命令、当前名额文件和同一把 Android RSA 公钥。
 * 边界：只访问管理员明确配置的位置，无缓存，不读私钥，不修改旧文件。
 */
const node_fs_1 = require("node:fs");
const node_crypto_1 = require("node:crypto");
const node_path_1 = require("node:path");
const mobile_identity_1 = require("./mobile-identity");
const slots = [
    { marker: ' lianboard-private-android', file: 'device.id', tag: '' },
    { marker: ' lianboard-private-android-partner', file: 'partner.id', tag: ' partner' },
];
// 仅接收管理员或服务账号持有、其他账号不能写的普通文件，不跟随符号链接。
function readLegacyFile(file, maximum) {
    const entry = (0, node_fs_1.lstatSync)(file);
    if (!entry.isFile())
        throw new Error('旧设备授权文件无效');
    const fd = (0, node_fs_1.openSync)(file, node_fs_1.constants.O_RDONLY | (node_fs_1.constants.O_NOFOLLOW || 0));
    try {
        const stat = (0, node_fs_1.fstatSync)(fd);
        if (!stat.isFile() || stat.dev !== entry.dev || stat.ino !== entry.ino || stat.size > maximum ||
            (process.platform !== 'win32' && ((stat.mode & 0o022) !== 0 || (stat.uid !== 0 && stat.uid !== process.getuid?.())))) {
            throw new Error('旧设备授权文件不可用');
        }
        return (0, node_fs_1.readFileSync)(fd, 'utf8');
    }
    finally {
        (0, node_fs_1.closeSync)(fd);
    }
}
// 与旧版 PhoneKey.packet 及登记工具使用的固定公钥编码一致，拒绝配对临时密钥。
function legacyKeyBlob(key) {
    if (key.asymmetricKeyType !== 'rsa' || key.asymmetricKeyDetails?.modulusLength !== 2048 ||
        key.asymmetricKeyDetails.publicExponent !== 65537n)
        return;
    const { n } = key.export({ format: 'jwk' });
    if (!n)
        return;
    const modulus = Buffer.from(n, 'base64url');
    if (modulus.length !== 256 || modulus[0] < 128 || !(modulus[255] & 1))
        return;
    // ssh-rsa、65537 和带前导零的正整数模数，均有四字节大端长度前缀。
    const prefix = Buffer.from('000000077373682d727361000000030100010000010100', 'hex');
    return Buffer.concat([prefix, modulus]).toString('base64');
}
// 每次检查都从原始授权与名额文件交叉取证，拒绝未绑定、重复、过期或已换机的行。
function readLegacyBinding(key) {
    const directory = process.env.DASHBOARD_LEGACY_MOBILE_DIR;
    const keys = process.env.DASHBOARD_LEGACY_AUTHORIZED_KEYS;
    const origin = process.env.DASHBOARD_MOBILE_PUBLIC_ORIGIN;
    if (!directory || !keys || !origin || !(0, node_path_1.isAbsolute)(directory) || !(0, node_path_1.isAbsolute)(keys))
        return;
    const blob = legacyKeyBlob(key);
    if (!blob)
        return;
    const dir = (0, node_path_1.resolve)(directory);
    const address = (0, mobile_identity_1.normalizeServerAddress)(origin);
    const rows = readLegacyFile(keys, 1024 * 1024).split(/\r?\n/);
    const candidates = rows.filter(row => row.includes(' ' + blob + ' ') || row.endsWith(' ' + blob));
    if (candidates.length !== 1)
        return;
    const line = candidates[0];
    const slot = slots.find(item => line.endsWith(item.marker));
    if (!slot || rows.filter(row => row.endsWith(slot.marker)).length !== 1)
        return;
    const token = readLegacyFile((0, node_path_1.join)(dir, slot.file), 64).trim();
    if (!/^[a-f0-9]{32}$/.test(token))
        return;
    const entry = (0, node_path_1.join)(dir, 'entry.sh').split('\\').join('/');
    const expected = 'restrict,command="' + entry + ' device ' + token + slot.tag + '" ssh-rsa ' + blob + slot.marker;
    if (line !== expected)
        return;
    // 旧名额的随机代号从不写入设备列表、日志或客户端响应。
    return { address, binding: (0, node_crypto_1.createHash)('sha256').update(line).digest('hex') };
}
