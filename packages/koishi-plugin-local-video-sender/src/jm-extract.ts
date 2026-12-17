/**
 * MODULE: 私聊 JM 编号提取 PDF。
 * 职责: 识别私聊 jm 编号指令，校验权限，下载章节图片生成 PDF 并发送给触发用户。
 * 边界: 不注册指令、不写入菜单；不修改允许名单；群聊和未授权用户一律放行。
 * 状态: 同一进程同时只执行一个提取任务，任务文件写入独立临时目录并在结束后删除。
 */
const fs = require('fs/promises') as typeof import('fs/promises')
const path = require('path') as typeof import('path')
const { pathToFileURL } = require('url') as typeof import('url')
const { h } = require('koishi')
const { createJmClient, JmApiError } = require('./jm-api-client') as typeof import('./jm-api-client')
const { getJmStripCount, renderJmPage } = require('./jm-page-image') as typeof import('./jm-page-image')
const { createJmPdfWriter, JmPdfSizeError } = require('./jm-pdf-writer') as typeof import('./jm-pdf-writer')
const { isJmExtractionAllowed } = require('./jm-allowlist') as typeof import('./jm-allowlist')

// 仅当整条消息就是 jm 加 6–7 位数字时才视为提取指令；jm 与数字之间不允许空白或其他符号。
export const JM_TRIGGER_PATTERN = /^\s*jm(\d{6,7})\s*$/i

const PAGE_RETRIES = 3
const DEFAULT_IMAGE_CONCURRENCY = 6
const MAX_IMAGE_CONCURRENCY = 8
const JOB_TIMEOUT_MS = 20 * 60 * 1000
const JOB_DIR_PATTERN = /^\d{13}-\d{6,7}$/

export interface JmLoggerLike {
  warn(...args: unknown[]): void
  info?(...args: unknown[]): void
}

export interface JmContextLike {
  logger(name: string): JmLoggerLike
}

export interface JmSessionLike {
  userId?: string | number
  guildId?: string | number
  channelId?: string | number
  isDirect?: boolean
  content?: string
  send(message: unknown): Promise<unknown>
}

export interface JmLimits {
  concurrency: number
  maxPdfBytes?: number
}

export interface JmExtractDependencies {
  client?: import('./jm-api-client').JmClient
  limits?: JmLimits
}

interface JmPageTask {
  chapterId: string
  fileName: string
  page: number
  filePath: string
}

export interface JmExtractPlan {
  pages: number
}

export interface JmExtractOptions {
  client: import('./jm-api-client').JmClient
  id: string
  pdfPath: string
  limits: JmLimits
  signal: AbortSignal
  logger: JmLoggerLike
  onPlan?: (plan: JmExtractPlan) => Promise<void> | void
}

export interface JmExtractResult {
  pages: number
  bytes: number
}

let activeJob: { userId: string } | null = null

// --- 任务设置与错误提示 --- //

class JmPageError extends Error {
  // 只提示失败的页码和重试次数，隐藏图床及本机路径。
  constructor(page: number) {
    super(`第 ${page} 页重试 ${PAGE_RETRIES} 次后仍然失败，已取消本次提取`)
  }
}

// 统一提取日志用的异常信息。
function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error || '未知错误')
}

// 校验下载并发配置。
function parsePositiveInt(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback
}

// 并发数只控制同时下载的原图数量，不限制整本页数。
export function resolveJmLimits(): JmLimits {
  return {
    concurrency: parsePositiveInt(process.env.JM_IMAGE_CONCURRENCY, DEFAULT_IMAGE_CONCURRENCY, 1, MAX_IMAGE_CONCURRENCY),
  }
}

// 任务目录默认放在视频下载工作目录下，与视频缓存共用同一磁盘。
export function getJmWorkdir(): string {
  const root = process.env.JM_WORKDIR || path.join(process.env.BILI_WORKDIR || '/root/koishi-bili-downloads', 'jm-pdf')
  return path.resolve(root)
}

export function parseJmTrigger(content: string): string {
  const match = String(content || '').match(JM_TRIGGER_PATTERN)
  return match ? match[1] : ''
}

// 只在私聊会话触发；带群号的会话即使标记为直连也不处理。
export function isJmPrivateSession(session: JmSessionLike): boolean {
  const direct = session.isDirect === true || String(session.channelId || '').startsWith('private:')
  return direct && !session.guildId
}

// 把内部错误转换成不泄露接口细节的用户提示。
export function describeJmError(error: unknown, signal?: AbortSignal): string {
  if (signal?.aborted) return '提取超时，请稍后再试'
  if (error instanceof JmPdfSizeError || error instanceof JmPageError) return error.message
  if (error instanceof JmApiError) {
    if (error.code === 'not-found') return '未找到该编号，请确认是正确的禁漫编号'
    if (error.code === 'blocked') return '禁漫拒绝当前服务器访问，暂时无法提取'
    return '禁漫接口暂时不可用，请稍后再试'
  }
  if (error && typeof error === 'object' && (error as { code?: unknown }).code === 'PARTICIPATION_DISABLED') return '私聊总开关已关闭，无法发送文件'
  return '处理过程中出现异常，请稍后再试'
}

async function sendText(session: JmSessionLike, logger: JmLoggerLike, text: string): Promise<void> {
  try {
    await session.send(text)
  } catch (error) {
    logger.warn(`jm message send failed: ${getErrorMessage(error)}`)
  }
}

function canTrigger(ctx: JmContextLike, userId: unknown): boolean {
  try {
    return isJmExtractionAllowed(userId)
  } catch (error) {
    ctx.logger('jm').warn(`jm allowlist unreadable: ${getErrorMessage(error)}`)
    return false
  }
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw signal.reason instanceof Error ? signal.reason : new Error('job aborted')
}

// --- PDF 提取与私聊发送 --- //

// 首次下载已在批次内并发执行，只有本页下载或解码失败时才换图床重试。
async function renderPageWithRetries(options: JmExtractOptions, task: JmPageTask, scrambleId: number, first: PromiseSettledResult<Buffer | string>) {
  const { client, signal, logger } = options
  const { page, filePath } = task
  const strips = getJmStripCount(scrambleId, Number(task.chapterId), task.fileName)
  for (let attempt = 0; ; attempt++) {
    throwIfAborted(signal)
    try {
      let source: Buffer | string
      if (attempt === 0) {
        if (first.status === 'rejected') throw first.reason
        source = first.value
      } else {
        source = await client.downloadImage(task.chapterId, task.fileName, signal, { filePath, attempt })
      }
      // 只读入当前一页，避免 sharp 缓存文件句柄导致 Windows 无法覆盖或删除原图。
      return await renderJmPage(typeof source === 'string' ? await fs.readFile(source) : source, strips)
    } catch (error) {
      throwIfAborted(signal)
      logger.warn(`jm page failed page=${page} attempt=${attempt + 1}: ${getErrorMessage(error)}`)
      if (attempt === PAGE_RETRIES) throw new JmPageError(page)
    }
  }
}

// 按章节顺序生成完整 PDF，任何一页失败或文件超限都中止整份提取。
export async function extractJmToPdf(options: JmExtractOptions): Promise<JmExtractResult> {
  const { client, id, pdfPath, limits, signal, onPlan } = options
  const album = await client.getAlbum(id)
  // 传入章节编号时只提取该章节，传入本子编号时按章节顺序提取整本。
  const chapterIds = album.seriesId && album.seriesId !== album.id ? [album.id] : album.chapters.map(chapter => chapter.id)
  const scrambleId = Number(await client.getScrambleId(chapterIds[0])) || 0
  const tasks: JmPageTask[] = []
  for (const chapterId of chapterIds) {
    throwIfAborted(signal)
    const images = await client.getChapterImages(chapterId)
    if (!images.length) throw new JmApiError('not-found', '该章节没有可提取的页面')
    for (const fileName of images) {
      const page = tasks.length + 1
      tasks.push({ chapterId, fileName, page, filePath: `${pdfPath}.${page}.img` })
    }
  }
  if (!tasks.length) throw new JmApiError('not-found', '该内容没有可提取的页面')
  if (onPlan) await onPlan({ pages: tasks.length })

  const writer = await createJmPdfWriter(pdfPath, limits.maxPdfBytes)
  try {
    for (let start = 0; start < tasks.length; start += limits.concurrency) {
      throwIfAborted(signal)
      const batch = tasks.slice(start, start + limits.concurrency)
      // 等整批下载结束再逐页解码，避免多张大图同时展开为 RGB 像素。
      const downloads = await Promise.allSettled(batch.map(task =>
        client.downloadImage(task.chapterId, task.fileName, signal, { filePath: task.filePath, attempt: 0 })))
      for (const [index, task] of batch.entries()) {
        const image = await renderPageWithRetries(options, task, scrambleId, downloads[index])
        throwIfAborted(signal)
        // 写入失败不能重试，否则会重复写入已经落盘的 PDF 对象。
        await writer.addPage(image)
        await fs.rm(task.filePath, { force: true })
      }
    }
    return await writer.finish()
  } catch (error) {
    await writer.close()
    throw error
  }
}

// 私聊 jm 指令的中间件入口：未命中、群聊或未授权时原样放行，不暴露功能存在。
export async function handleJmExtractInput(ctx: JmContextLike, session: JmSessionLike, next: () => unknown, deps: JmExtractDependencies = {}): Promise<unknown> {
  const id = parseJmTrigger(session.content || '')
  if (!id) return next()
  const logger = ctx.logger('jm')
  if (!isJmPrivateSession(session) || !canTrigger(ctx, session.userId)) return next()
  if (activeJob) {
    await sendText(session, logger, '正在处理另一个提取任务，请稍后再试')
    return undefined
  }

  const userId = String(session.userId ?? '')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error('job timeout')), JOB_TIMEOUT_MS)
  timer.unref?.()
  activeJob = { userId }
  const jobDir = path.join(getJmWorkdir(), `${Date.now()}-${id}`)
  const pdfPath = path.join(jobDir, `JM${id}.pdf`)
  try {
    await fs.mkdir(jobDir, { recursive: true })
    const result = await extractJmToPdf({
      client: deps.client || createJmClient(),
      id,
      pdfPath,
      limits: deps.limits || resolveJmLimits(),
      signal: controller.signal,
      logger,
      onPlan: plan => sendText(session, logger, `正在提取 JM${id}（共 ${plan.pages} 页），请稍候…`),
    })
    logger.info?.(`jm extract finished id=${id} pages=${result.pages} bytes=${result.bytes}`)
    await session.send(h.file(pathToFileURL(pdfPath).href, { title: `JM${id}.pdf` }))
    return undefined
  } catch (error) {
    logger.warn(`jm extract failed id=${id}: ${getErrorMessage(error)}`)
    await sendText(session, logger, `提取失败：${describeJmError(error, controller.signal)}`)
    return undefined
  } finally {
    clearTimeout(timer)
    activeJob = null
    await fs.rm(jobDir, { recursive: true, force: true }).catch(() => undefined)
  }
}

// 启动时清理上次异常退出遗留的任务目录，只删除符合任务目录命名的条目。
export async function cleanupJmWorkspace(logger: JmLoggerLike): Promise<void> {
  const workdir = getJmWorkdir()
  let entries: string[]
  try {
    entries = await fs.readdir(workdir)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') logger.warn(`jm workspace cleanup failed: ${getErrorMessage(error)}`)
    return
  }
  for (const entry of entries) {
    if (!JOB_DIR_PATTERN.test(entry)) continue
    await fs.rm(path.join(workdir, entry), { recursive: true, force: true }).catch(error => logger.warn(`jm workspace cleanup failed: ${getErrorMessage(error)}`))
  }
}

// 释放进行中任务的占用记录，供插件卸载和测试隔离使用。
export function clearJmRuntimeState(): void {
  activeJob = null
}
