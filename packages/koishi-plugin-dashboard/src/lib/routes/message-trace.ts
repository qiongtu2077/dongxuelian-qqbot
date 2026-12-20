/**
 * MODULE: 消息追踪的管理员开关。
 * 职责: 校验追踪与全局预览设置，在共享数据目录原子替换配置。
 * 边界: 不读取消息内容，不把预览确认标志写入文件。
 * 状态: 每次通过机器人公开契约读取，控制台不缓存配置。
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { routes as queryRoutes } from './trace-query'
import { routes as incidentRoutes } from './trace-incidents'
import { join } from 'node:path'
import { loadManagementModule } from 'koishi-plugin-dongxuelian-ai/lib/public/management-runtime'
const { requireAdmin } = require('../auth') as typeof import('../auth')
const { DATA_DIR } = require('../paths') as typeof import('../paths')
const { collectBody, json } = require('../utils') as typeof import('../utils')

const { TRACE_CONFIG_FILE, readMessageTraceConfig, isMessageTraceConfig } = loadManagementModule('diagnostics.messageTraceConfig')
const previewNotice = '开启后，所有已授权设备都能看到脱敏后的消息预览，请确认已了解此范围。'
const configFile = join(DATA_DIR, TRACE_CONFIG_FILE)
type TraceConfig = ReturnType<typeof readMessageTraceConfig>

// --- 共享配置 --- //

/** 读取异常时只向管理员报告安全状态，不把文件内容或路径发给客户端。 */
function readConfig(): TraceConfig | null {
  try { return readMessageTraceConfig(DATA_DIR) }
  catch { return null }
}

/** 同目录替换，避免先删旧文件使机器人在间隙误读为默认开启。 */
function saveConfig(config: TraceConfig): void {
  mkdirSync(DATA_DIR, { recursive: true })
  const temporary = configFile + '.' + randomUUID() + '.tmp'
  try {
    writeFileSync(temporary, JSON.stringify(config) + '\n', { flag: 'wx', mode: 0o600 })
    renameSync(temporary, configFile)
  } finally {
    rmSync(temporary, { force: true })
  }
}

// --- 管理员接口 --- //

/** 返回两个独立开关和全局预览说明，缺失配置使用机器人默认值。 */
function getConfig(req: IncomingMessage, res: ServerResponse): void {
  if (!requireAdmin(req, res)) return
  const config = readConfig()
  if (!config) return json(res, {
    ok: false, config: { enabled: false, preview: false }, previewNotice,
    message: '追踪配置无法读取或格式错误，已按关闭处理，请检查后重新保存。',
  }, 500)
  json(res, { ok: true, config, previewNotice })
}

/** 完整校验两个开关，只在预览从关闭变为开启时要求明确确认。 */
function putConfig(req: IncomingMessage, res: ServerResponse): void {
  if (!requireAdmin(req, res, 'verified')) return
  collectBody(req, res, text => {
    if (!requireAdmin(req, res, 'verified')) return
    let body: unknown
    try { body = JSON.parse(text) }
    catch { return json(res, { ok: false, message: '请求必须是有效 JSON' }, 400) }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return json(res, { ok: false, message: '请提供完整的追踪设置' }, 400)
    }
    const { confirmPreview, ...config } = body as Record<string, unknown>
    if (!isMessageTraceConfig(config) || (confirmPreview !== undefined && typeof confirmPreview !== 'boolean')) {
      return json(res, { ok: false, message: '仅接受布尔类型的追踪、预览及可选确认开关' }, 400)
    }
    if (config.preview && !readConfig()?.preview && confirmPreview !== true) {
      return json(res, { ok: false, code: 'PREVIEW_CONFIRMATION_REQUIRED', previewNotice, message: previewNotice }, 400)
    }
    const { recordRuntime } = loadManagementModule('diagnostics.runtimeEvents')
    try { saveConfig(config) }
    catch {
      recordRuntime('config.failed','trace')
      return json(res, { ok: false, message: '追踪设置保存失败，请检查数据目录权限及可用空间。' }, 500)
    }
    recordRuntime('config.saved','trace')
    json(res, { ok: true, config, previewNotice })
  }, { maxBytes: 1024 })
}

export const routes = {
  ...queryRoutes,
  ...incidentRoutes,
  'GET /dashboard/api/message-trace/config': getConfig,
  'PUT /dashboard/api/message-trace/config': putConfig,
}
