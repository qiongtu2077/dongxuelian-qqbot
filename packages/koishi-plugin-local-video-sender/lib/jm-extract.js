"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.JM_TRIGGER_PATTERN = void 0;
exports.resolveJmLimits = resolveJmLimits;
exports.getJmWorkdir = getJmWorkdir;
exports.parseJmTrigger = parseJmTrigger;
exports.isJmPrivateSession = isJmPrivateSession;
exports.describeJmError = describeJmError;
exports.extractJmToPdf = extractJmToPdf;
exports.handleJmExtractInput = handleJmExtractInput;
exports.cleanupJmWorkspace = cleanupJmWorkspace;
exports.clearJmRuntimeState = clearJmRuntimeState;
/**
 * MODULE: 私聊 JM 编号提取 PDF。
 * 职责: 识别私聊 jm 编号指令，校验权限，下载章节图片生成 PDF 并发送给触发用户。
 * 边界: 不注册指令、不写入菜单；不修改允许名单；群聊和未授权用户一律放行。
 * 状态: 同一进程同时只执行一个提取任务，任务文件写入独立临时目录并在结束后删除。
 */
const fs = require('fs/promises');
const path = require('path');
const { pathToFileURL } = require('url');
const { h } = require('koishi');
const { createJmClient, JmApiError } = require('./jm-api-client');
const { getJmStripCount, renderJmPage } = require('./jm-page-image');
const { createJmPdfWriter } = require('./jm-pdf-writer');
const { isJmExtractionAllowed } = require('./jm-allowlist');
// 仅当整条消息就是 jm 加 6–7 位数字时才视为提取指令；jm 与数字之间不允许空白或其他符号。
exports.JM_TRIGGER_PATTERN = /^\s*jm(\d{6,7})\s*$/i;
const DEFAULT_MAX_PAGES = 300;
const DEFAULT_IMAGE_CONCURRENCY = 6;
const MAX_IMAGE_CONCURRENCY = 8;
const MAX_SKIP_RATIO = 0.05;
const JOB_TIMEOUT_MS = 20 * 60 * 1000;
const JOB_DIR_PATTERN = /^\d{13}-\d{6,7}$/;
let activeJob = null;
function getErrorMessage(error) {
    return error instanceof Error ? error.message : String(error || '未知错误');
}
function parsePositiveInt(value, fallback, min, max) {
    const parsed = Number(value);
    return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}
// 读取单次提取的页数上限和图片并发数，可通过环境变量调整并限定在安全范围内。
function resolveJmLimits() {
    return {
        maxPages: parsePositiveInt(process.env.JM_MAX_PAGES, DEFAULT_MAX_PAGES, 1, 2000),
        concurrency: parsePositiveInt(process.env.JM_IMAGE_CONCURRENCY, DEFAULT_IMAGE_CONCURRENCY, 1, MAX_IMAGE_CONCURRENCY),
    };
}
// 任务目录默认放在视频下载工作目录下，与视频缓存共用同一磁盘。
function getJmWorkdir() {
    const root = process.env.JM_WORKDIR || path.join(process.env.BILI_WORKDIR || '/root/koishi-bili-downloads', 'jm-pdf');
    return path.resolve(root);
}
function parseJmTrigger(content) {
    const match = String(content || '').match(exports.JM_TRIGGER_PATTERN);
    return match ? match[1] : '';
}
// 只在私聊会话触发；带群号的会话即使标记为直连也不处理。
function isJmPrivateSession(session) {
    const direct = session.isDirect === true || String(session.channelId || '').startsWith('private:');
    return direct && !session.guildId;
}
// 把内部错误转换成不泄露接口细节的用户提示。
function describeJmError(error, signal) {
    if (signal?.aborted)
        return '提取超时，请稍后再试';
    if (error instanceof JmApiError) {
        if (error.code === 'not-found')
            return '未找到该编号，请确认是正确的禁漫编号';
        if (error.code === 'blocked')
            return '禁漫拒绝当前服务器访问，暂时无法提取';
        return '禁漫接口暂时不可用，请稍后再试';
    }
    if (error && typeof error === 'object' && error.code === 'PARTICIPATION_DISABLED')
        return '私聊总开关已关闭，无法发送文件';
    return '处理过程中出现异常，请稍后再试';
}
async function sendText(session, logger, text) {
    try {
        await session.send(text);
    }
    catch (error) {
        logger.warn(`jm message send failed: ${getErrorMessage(error)}`);
    }
}
function canTrigger(ctx, userId) {
    try {
        return isJmExtractionAllowed(userId);
    }
    catch (error) {
        ctx.logger('jm').warn(`jm allowlist unreadable: ${getErrorMessage(error)}`);
        return false;
    }
}
function throwIfAborted(signal) {
    if (signal.aborted)
        throw signal.reason instanceof Error ? signal.reason : new Error('job aborted');
}
// 下载章节图片并逐页写入 PDF；少量失败页面会跳过，超过阈值则整体失败。
async function extractJmToPdf(options) {
    const { client, id, pdfPath, limits, signal, logger, onPlan } = options;
    const album = await client.getAlbum(id);
    // 传入章节编号时只提取该章节，传入本子编号时按章节顺序提取整本。
    const chapterIds = album.seriesId && album.seriesId !== album.id ? [album.id] : album.chapters.map(chapter => chapter.id);
    const scrambleId = Number(await client.getScrambleId(chapterIds[0])) || 0;
    const tasks = [];
    let truncated = false;
    for (const chapterId of chapterIds) {
        throwIfAborted(signal);
        const images = await client.getChapterImages(chapterId);
        for (const fileName of images) {
            if (tasks.length >= limits.maxPages) {
                truncated = true;
                break;
            }
            tasks.push({ chapterId, fileName });
        }
        if (truncated)
            break;
    }
    if (!tasks.length)
        throw new JmApiError('not-found', '该内容没有可提取的页面');
    if (onPlan)
        await onPlan({ pages: tasks.length, truncated });
    const writer = await createJmPdfWriter(pdfPath);
    try {
        let skipped = 0;
        const maxSkipped = Math.max(2, Math.ceil(tasks.length * MAX_SKIP_RATIO));
        for (let start = 0; start < tasks.length; start += limits.concurrency) {
            throwIfAborted(signal);
            const batch = tasks.slice(start, start + limits.concurrency);
            const pages = await Promise.all(batch.map(async (task) => {
                try {
                    const source = await client.downloadImage(task.chapterId, task.fileName, signal);
                    return await renderJmPage(source, getJmStripCount(scrambleId, Number(task.chapterId), task.fileName));
                }
                catch (error) {
                    if (signal.aborted)
                        throw error;
                    logger.warn(`jm page failed chapter=${task.chapterId} file=${task.fileName}: ${getErrorMessage(error)}`);
                    return null;
                }
            }));
            for (const page of pages) {
                if (page)
                    await writer.addPage(page);
                else
                    skipped += 1;
            }
            if (skipped > maxSkipped)
                throw new JmApiError('unavailable', '过多页面下载失败');
        }
        const summary = await writer.finish();
        return { pages: summary.pages, skipped, bytes: summary.bytes, truncated };
    }
    catch (error) {
        await writer.close();
        throw error;
    }
}
// 私聊 jm 指令的中间件入口：未命中、群聊或未授权时原样放行，不暴露功能存在。
async function handleJmExtractInput(ctx, session, next, deps = {}) {
    const id = parseJmTrigger(session.content || '');
    if (!id)
        return next();
    const logger = ctx.logger('jm');
    if (!isJmPrivateSession(session) || !canTrigger(ctx, session.userId))
        return next();
    if (activeJob) {
        await sendText(session, logger, '正在处理另一个提取任务，请稍后再试');
        return undefined;
    }
    const userId = String(session.userId ?? '');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('job timeout')), JOB_TIMEOUT_MS);
    timer.unref?.();
    activeJob = { userId };
    const jobDir = path.join(getJmWorkdir(), `${Date.now()}-${id}`);
    const pdfPath = path.join(jobDir, `JM${id}.pdf`);
    try {
        await fs.mkdir(jobDir, { recursive: true });
        const result = await extractJmToPdf({
            client: deps.client || createJmClient(),
            id,
            pdfPath,
            limits: deps.limits || resolveJmLimits(),
            signal: controller.signal,
            logger,
            onPlan: plan => sendText(session, logger, plan.truncated
                ? `正在提取 JM${id}：内容超过单次上限 ${plan.pages} 页，本次只输出前 ${plan.pages} 页，请稍候…`
                : `正在提取 JM${id}（共 ${plan.pages} 页），请稍候…`),
        });
        logger.info?.(`jm extract finished id=${id} pages=${result.pages} skipped=${result.skipped} bytes=${result.bytes}`);
        await session.send(h.file(pathToFileURL(pdfPath).href, { title: `JM${id}.pdf` }));
        return undefined;
    }
    catch (error) {
        logger.warn(`jm extract failed id=${id}: ${getErrorMessage(error)}`);
        await sendText(session, logger, `提取失败：${describeJmError(error, controller.signal)}`);
        return undefined;
    }
    finally {
        clearTimeout(timer);
        activeJob = null;
        await fs.rm(jobDir, { recursive: true, force: true }).catch(() => undefined);
    }
}
// 启动时清理上次异常退出遗留的任务目录，只删除符合任务目录命名的条目。
async function cleanupJmWorkspace(logger) {
    const workdir = getJmWorkdir();
    let entries;
    try {
        entries = await fs.readdir(workdir);
    }
    catch (error) {
        if (error.code !== 'ENOENT')
            logger.warn(`jm workspace cleanup failed: ${getErrorMessage(error)}`);
        return;
    }
    for (const entry of entries) {
        if (!JOB_DIR_PATTERN.test(entry))
            continue;
        await fs.rm(path.join(workdir, entry), { recursive: true, force: true }).catch(error => logger.warn(`jm workspace cleanup failed: ${getErrorMessage(error)}`));
    }
}
// 释放进行中任务的占用记录，供插件卸载和测试隔离使用。
function clearJmRuntimeState() {
    activeJob = null;
}
