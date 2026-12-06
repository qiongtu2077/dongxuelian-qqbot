"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.JmApiError = exports.JM_IMAGE_NAME_PATTERN = exports.JM_ID_PATTERN = void 0;
exports.md5Hex = md5Hex;
exports.getErrorMessage = getErrorMessage;
exports.asRecord = asRecord;
exports.toJmApiError = toJmApiError;
exports.assertJmId = assertJmId;
exports.httpStatusError = httpStatusError;
exports.decodeApiData = decodeApiData;
exports.parseJson = parseJson;
exports.createRequestSignal = createRequestSignal;
exports.readLimitedBytes = readLimitedBytes;
exports.collectCookies = collectCookies;
exports.parseImageHost = parseImageHost;
exports.parseChapters = parseChapters;
exports.parseScrambleId = parseScrambleId;
/**
 * MODULE: 禁漫接口客户端的纯函数支撑。
 * 职责: 提供请求签名、响应解密、限长读取、超时信号和数据解析等无状态工具。
 * 边界: 不发起网络请求、不保存会话状态、不接触图片和 PDF。
 */
const crypto = require('crypto');
exports.JM_ID_PATTERN = /^\d{4,10}$/;
exports.JM_IMAGE_NAME_PATTERN = /^[0-9A-Za-z_-]{1,32}\.[0-9A-Za-z]{1,5}$/;
const IMAGE_HOST_PATTERN = /^[a-z0-9.-]{1,120}$/i;
const SCRAMBLE_ID_PATTERN = /var scramble_id = (\d+);/;
const DATA_SECRET = '185Hcomic3PAPP7R';
class JmApiError extends Error {
    constructor(code, message) {
        super(message);
        this.name = 'JmApiError';
        this.code = code;
    }
}
exports.JmApiError = JmApiError;
function md5Hex(text) {
    return crypto.createHash('md5').update(text, 'utf8').digest('hex');
}
function getErrorMessage(error) {
    return error instanceof Error ? error.message : String(error || '未知错误');
}
function asRecord(value) {
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
}
function toJmApiError(error) {
    if (error instanceof JmApiError)
        return error;
    return new JmApiError('unavailable', `禁漫接口请求失败：${getErrorMessage(error)}`);
}
function assertJmId(value) {
    if (!exports.JM_ID_PATTERN.test(value))
        throw new JmApiError('invalid', 'JM 编号格式无效');
}
function httpStatusError(status) {
    return status === 403
        ? new JmApiError('blocked', '禁漫拒绝当前服务器的访问')
        : new JmApiError('unavailable', `禁漫接口响应异常（HTTP ${status}）`);
}
// 解密接口返回的 Base64 + AES-ECB 数据，密钥由请求时间戳派生。
function decodeApiData(data, ts) {
    try {
        if (typeof data !== 'string' || !data)
            throw new Error('empty data');
        const key = Buffer.from(md5Hex(`${ts}${DATA_SECRET}`), 'utf8');
        const decipher = crypto.createDecipheriv('aes-256-ecb', key, null);
        const decoded = Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]);
        return JSON.parse(decoded.toString('utf8'));
    }
    catch {
        throw new JmApiError('invalid', '禁漫接口数据解密失败');
    }
}
function parseJson(text) {
    try {
        return JSON.parse(text);
    }
    catch {
        throw new JmApiError('invalid', '禁漫接口返回的不是 JSON 数据');
    }
}
// 合并超时与外部取消信号，请求结束后释放计时器和监听。
function createRequestSignal(timeoutMs, outer) {
    const controller = new AbortController();
    const onOuterAbort = () => controller.abort(outer?.reason);
    const timer = setTimeout(() => controller.abort(new Error('request timeout')), timeoutMs);
    if (outer?.aborted)
        onOuterAbort();
    else
        outer?.addEventListener('abort', onOuterAbort, { once: true });
    return {
        signal: controller.signal,
        dispose: () => {
            clearTimeout(timer);
            outer?.removeEventListener('abort', onOuterAbort);
        },
    };
}
// 流式读取响应并限制字节数，防止异常响应占满内存。
async function readLimitedBytes(response, maxBytes) {
    const body = response.body;
    if (!body || typeof body.getReader !== 'function') {
        const buffer = Buffer.from(await response.arrayBuffer());
        if (buffer.length > maxBytes)
            throw new JmApiError('invalid', '响应数据过大');
        return buffer;
    }
    const reader = body.getReader();
    const chunks = [];
    let total = 0;
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done)
                break;
            if (!value)
                continue;
            total += value.byteLength;
            if (total > maxBytes) {
                await reader.cancel().catch(() => undefined);
                throw new JmApiError('invalid', '响应数据过大');
            }
            chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
        }
    }
    finally {
        try {
            reader.releaseLock?.();
        }
        catch { /* reader already released */ }
    }
    return Buffer.concat(chunks);
}
function collectCookies(response) {
    const lines = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [];
    return lines.map(line => line.split(';')[0].trim()).filter(pair => pair.includes('=')).join('; ');
}
// 只接受 https 主机名形式的图床地址，其他格式忽略。
function parseImageHost(value) {
    if (typeof value !== 'string' || !value.trim())
        return '';
    try {
        const host = new URL(value.trim()).host.toLowerCase();
        return IMAGE_HOST_PATTERN.test(host) ? host : '';
    }
    catch {
        return '';
    }
}
// 章节按 sort 升序并去重；没有章节的本子以自身 ID 作为唯一章节。
function parseChapters(value, albumId) {
    const seen = new Set();
    const chapters = [];
    if (Array.isArray(value)) {
        for (const item of value) {
            const record = asRecord(item);
            if (!record)
                continue;
            const id = String(record.id ?? '');
            if (!exports.JM_ID_PATTERN.test(id) || seen.has(id))
                continue;
            seen.add(id);
            chapters.push({ id, sort: Number(record.sort) || 0 });
        }
    }
    if (!chapters.length)
        chapters.push({ id: albumId, sort: 1 });
    return chapters.sort((a, b) => a.sort - b.sort || a.id.localeCompare(b.id));
}
// 从 /chapter_view_template 的页面脚本中读取 scramble_id。
function parseScrambleId(text, fallback) {
    const match = text.match(SCRAMBLE_ID_PATTERN);
    return match ? match[1] : fallback;
}
