"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.JM_IMAGE_DOMAINS = exports.JM_API_DOMAINS = exports.JmApiError = void 0;
exports.createJmClient = createJmClient;
/**
 * MODULE: 禁漫移动端接口客户端。
 * 职责: 提供本子详情、章节图片列表和图片下载，编排签名、Cookie、响应解密与域名轮换重试。
 * 边界: 不还原图片、不生成 PDF、不写磁盘、不发送消息；纯函数支撑见 jm-api-support。
 * 状态: 进程内缓存接口 Cookie 与图床域名，记录各域名失败次数用于轮换。
 */
const support = require('./jm-api-support');
exports.JmApiError = support.JmApiError;
exports.JM_API_DOMAINS = ['www.cdnutc.cc', 'www.cdngwc.net', 'www.cdngwc.club', 'www.cdnutc.club'];
exports.JM_IMAGE_DOMAINS = [
    'cdn-msp2.jmdanjonproxy.vip',
    'cdn-msp.jmdanjonproxy.vip',
    'cdn-msp.jmdanjonproxy.xyz',
    'cdn-msp12.jmapiproxy.xyz',
    'cdn-msp2.jmapiproxy3.cc',
    'cdn-msp.jmapiproxy3.cc',
    'cdn-msp.jmapiproxy1.cc',
    'cdn-msp.jmapiproxy2.cc',
];
const APP_VERSION = '2.1.14';
const API_TOKEN_SECRET = '185Hcomic3PAPP7R';
const SCRAMBLE_TOKEN_SECRET = '18comicAPPContent';
const USER_AGENT = 'Mozilla/5.0 (Linux; Android 9; V1938CT Build/PQ3A.190705.11211812; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/91.0.4472.114 Safari/537.36';
const API_TIMEOUT_MS = 20 * 1000;
const IMAGE_TIMEOUT_MS = 45 * 1000;
const COOKIE_MAX_AGE_MS = 30 * 60 * 1000;
const MAX_API_RESPONSE_BYTES = 4 * 1024 * 1024;
const MAX_IMAGE_BYTES = 30 * 1024 * 1024;
const MAX_DOMAIN_FAILURES = 50;
const DEFAULT_SCRAMBLE_ID = '220980';
// 创建禁漫客户端；依赖可注入以便测试，默认使用全局 fetch 和当前时间。
function createJmClient(options = {}) {
    const fetchImpl = options.fetchImpl || globalThis.fetch;
    const now = options.now || Date.now;
    const apiDomains = (options.apiDomains && options.apiDomains.length ? options.apiDomains : exports.JM_API_DOMAINS).slice();
    const imageDomains = (options.imageDomains && options.imageDomains.length ? options.imageDomains : exports.JM_IMAGE_DOMAINS).slice();
    const sleep = options.sleep || ((ms) => new Promise(resolve => setTimeout(resolve, ms)));
    const domainFailures = new Map();
    let rotation = 0;
    let session = null;
    // 在未尝试的域名中选择失败次数最少的节点，次数相同时轮询分摊请求。
    function pickDomain(candidates, exclude) {
        const available = candidates.filter(domain => !exclude.has(domain));
        const pool = available.length ? available : candidates;
        const start = rotation++ % pool.length;
        let chosen = pool[start];
        let best = domainFailures.get(chosen) || 0;
        for (let index = 1; index < pool.length; index += 1) {
            const domain = pool[(start + index) % pool.length];
            const failures = domainFailures.get(domain) || 0;
            if (failures < best) {
                chosen = domain;
                best = failures;
            }
        }
        return chosen;
    }
    function recordFailure(domain) {
        domainFailures.set(domain, Math.min(MAX_DOMAIN_FAILURES, (domainFailures.get(domain) || 0) + 1));
    }
    function recordSuccess(domain) {
        domainFailures.delete(domain);
    }
    async function sendText(url, headers, timeoutMs, maxBytes, signal) {
        const request = support.createRequestSignal(timeoutMs, signal);
        try {
            const response = await fetchImpl(url, { headers, signal: request.signal, redirect: 'manual' });
            return { response, text: (await support.readLimitedBytes(response, maxBytes)).toString('utf8') };
        }
        finally {
            request.dispose();
        }
    }
    function tokenHeaders(ts, secret, cookie) {
        const headers = {
            'user-agent': USER_AGENT,
            accept: 'application/json',
            token: support.md5Hex(`${ts}${secret}`),
            tokenparam: `${ts},${APP_VERSION}`,
        };
        if (cookie)
            headers.cookie = cookie;
        return headers;
    }
    // 移动端接口要求携带 Cookie，首次使用时通过 /setting 获取并缓存。
    async function ensureSession(signal) {
        if (session && now() - session.fetchedAt < COOKIE_MAX_AGE_MS)
            return session;
        const tried = new Set();
        let lastError = null;
        for (let attempt = 0; attempt < apiDomains.length; attempt += 1) {
            const domain = pickDomain(apiDomains, tried);
            tried.add(domain);
            const ts = String(Math.floor(now() / 1000));
            try {
                const result = await sendText(`https://${domain}/setting`, tokenHeaders(ts, API_TOKEN_SECRET, ''), API_TIMEOUT_MS, MAX_API_RESPONSE_BYTES, signal);
                if (result.response.status !== 200)
                    throw support.httpStatusError(result.response.status);
                const json = support.asRecord(support.parseJson(result.text));
                if (!json || json.code !== 200)
                    throw new support.JmApiError('invalid', '禁漫 /setting 接口返回异常');
                const setting = support.asRecord(support.decodeApiData(json.data, ts));
                session = { cookie: support.collectCookies(result.response), imageHost: support.parseImageHost(setting?.img_host), fetchedAt: now() };
                recordSuccess(domain);
                return session;
            }
            catch (error) {
                if (signal?.aborted)
                    throw error;
                lastError = error;
                recordFailure(domain);
            }
        }
        throw new support.JmApiError('unavailable', `禁漫接口暂时无法连接：${support.getErrorMessage(lastError)}`);
    }
    // 请求 JSON 接口并轮换域名；accept 抛出的 invalid 表示该域名数据不可用，需要换域名重试。
    async function callApi(path, query, accept, signal) {
        const current = await ensureSession(signal);
        const tried = new Set();
        let lastError = null;
        for (let attempt = 0; attempt < apiDomains.length; attempt += 1) {
            const domain = pickDomain(apiDomains, tried);
            tried.add(domain);
            const ts = String(Math.floor(now() / 1000));
            try {
                const result = await sendText(`https://${domain}${path}?${new URLSearchParams(query)}`, tokenHeaders(ts, API_TOKEN_SECRET, current.cookie), API_TIMEOUT_MS, MAX_API_RESPONSE_BYTES, signal);
                if (result.response.status !== 200)
                    throw support.httpStatusError(result.response.status);
                const json = support.asRecord(support.parseJson(result.text));
                if (!json || json.code !== 200)
                    throw new support.JmApiError('invalid', '禁漫接口返回异常状态');
                const data = accept(support.decodeApiData(json.data, ts));
                recordSuccess(domain);
                return data;
            }
            catch (error) {
                if (signal?.aborted)
                    throw error;
                lastError = error;
                if (error instanceof support.JmApiError && error.code === 'not-found')
                    throw error;
                recordFailure(domain);
                if (attempt < apiDomains.length - 1)
                    await sleep(200 * (attempt + 1));
            }
        }
        throw support.toJmApiError(lastError);
    }
    return {
        async getAlbum(id) {
            support.assertJmId(id);
            return callApi('/album', { id }, data => {
                const record = support.asRecord(data);
                if (!record || typeof record.name !== 'string')
                    throw new support.JmApiError('not-found', '未找到该编号对应的内容');
                const albumId = String(record.id ?? id);
                support.assertJmId(albumId);
                const seriesId = String(record.series_id ?? '');
                return { id: albumId, name: record.name.trim().slice(0, 200), seriesId: support.JM_ID_PATTERN.test(seriesId) ? seriesId : '', chapters: support.parseChapters(record.series, albumId) };
            });
        },
        // 个别域名会返回有标题但没有图片列表的残缺数据，按 invalid 处理以触发换域名重试。
        async getChapterImages(chapterId) {
            support.assertJmId(chapterId);
            return callApi('/chapter', { id: chapterId }, data => {
                const record = support.asRecord(data);
                if (!record || typeof record.name !== 'string')
                    throw new support.JmApiError('not-found', '未找到该章节');
                const images = Array.isArray(record.images) ? record.images.filter((item) => typeof item === 'string' && support.JM_IMAGE_NAME_PATTERN.test(item)) : [];
                if (!images.length)
                    throw new support.JmApiError('invalid', '章节图片列表为空');
                return images;
            });
        },
        async getScrambleId(chapterId) {
            support.assertJmId(chapterId);
            const current = await ensureSession();
            const tried = new Set();
            let lastError = null;
            for (let attempt = 0; attempt < apiDomains.length; attempt += 1) {
                const domain = pickDomain(apiDomains, tried);
                tried.add(domain);
                const ts = String(Math.floor(now() / 1000));
                // /chapter_view_template 使用另一把密钥，否则返回 403。
                const query = new URLSearchParams({ id: chapterId, mode: 'vertical', page: '0', app_img_shunt: '1', express: 'off', v: ts });
                try {
                    const result = await sendText(`https://${domain}/chapter_view_template?${query}`, tokenHeaders(ts, SCRAMBLE_TOKEN_SECRET, current.cookie), API_TIMEOUT_MS, MAX_API_RESPONSE_BYTES);
                    if (result.response.status !== 200)
                        throw support.httpStatusError(result.response.status);
                    recordSuccess(domain);
                    return support.parseScrambleId(result.text, DEFAULT_SCRAMBLE_ID);
                }
                catch (error) {
                    lastError = error;
                    recordFailure(domain);
                }
            }
            throw support.toJmApiError(lastError);
        },
        // 图床依次尝试 /setting 返回的域名和备用图床，只接受图片类型的响应。
        async downloadImage(chapterId, fileName, signal) {
            support.assertJmId(chapterId);
            if (!support.JM_IMAGE_NAME_PATTERN.test(fileName))
                throw new support.JmApiError('invalid', '图片文件名无效');
            const current = await ensureSession(signal);
            const hosts = [...new Set([current.imageHost, ...imageDomains].filter(Boolean))];
            const tried = new Set();
            let lastError = null;
            for (let attempt = 0; attempt < hosts.length; attempt += 1) {
                const host = pickDomain(hosts, tried);
                tried.add(host);
                const url = `https://${host}/media/photos/${chapterId}/${encodeURIComponent(fileName)}?v=${Math.floor(now() / 1000)}`;
                const headers = {
                    'user-agent': USER_AGENT,
                    accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
                    'x-requested-with': 'com.JMComic3.app',
                    referer: `https://${apiDomains[0]}/`,
                    'accept-language': 'zh-CN,zh;q=0.9,en-US;q=0.8,en;q=0.7',
                };
                const request = support.createRequestSignal(IMAGE_TIMEOUT_MS, signal);
                try {
                    const response = await fetchImpl(url, { headers, signal: request.signal, redirect: 'manual' });
                    const bytes = await support.readLimitedBytes(response, MAX_IMAGE_BYTES);
                    if (response.status !== 200)
                        throw support.httpStatusError(response.status);
                    const contentType = String(response.headers.get('content-type') || '').toLowerCase();
                    if (!contentType.startsWith('image/') || !bytes.length)
                        throw new support.JmApiError('invalid', '图床返回的不是图片数据');
                    recordSuccess(host);
                    return bytes;
                }
                catch (error) {
                    if (signal?.aborted)
                        throw error;
                    lastError = error;
                    recordFailure(host);
                }
                finally {
                    request.dispose();
                }
            }
            throw support.toJmApiError(lastError);
        },
    };
}
