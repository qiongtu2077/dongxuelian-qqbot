'use strict'

/** 私聊提取 JM 的允许账号管理：管理员鉴权，写入与 bot 共享的数据文件并原子提交。 */
import type { IncomingMessage, ServerResponse } from 'http'
const fs = require('fs') as typeof import('fs')
const path = require('path') as typeof import('path')
const { json, collectBody, getErrorMessage } = require('../utils') as typeof import('../utils')
const { requireAdmin } = require('../auth') as typeof import('../auth')
const { DATA_DIR } = require('../paths') as typeof import('../paths')
const { executeConfigTransaction } = require('../config-transaction') as typeof import('../config-transaction')

export const JM_ALLOWLIST_FILE_NAME = 'jm-private-allowlist.json'
export const JM_ACCOUNT_PATTERN = /^[1-9]\d{4,11}$/
export const JM_MAX_ACCOUNTS = 200

interface AllowlistFile {
  version: 1
  accounts: string[]
}

const MAX_ALLOWLIST_BYTES = 64 * 1024

// 读取并校验名单文件；损坏的配置必须先修复，不能被空值覆盖。
function readAllowlist(): AllowlistFile {
  const filePath = path.join(DATA_DIR, JM_ALLOWLIST_FILE_NAME)
  if (!fs.existsSync(filePath)) return { version: 1, accounts: [] }
  const stat = fs.statSync(filePath)
  if (!stat.isFile() || stat.size > MAX_ALLOWLIST_BYTES) throw new Error('允许账号配置文件无效或过大')
  const value = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<AllowlistFile> | null
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.version !== 1 || !Array.isArray(value.accounts)) throw new Error('允许账号配置格式无效')
  if (value.accounts.length > JM_MAX_ACCOUNTS) throw new Error('允许账号数量超过上限')
  const accounts: string[] = []
  for (const item of value.accounts) {
    if (typeof item !== 'string' || !JM_ACCOUNT_PATTERN.test(item)) throw new Error('允许账号包含无效 QQ 号')
    if (!accounts.includes(item)) accounts.push(item)
  }
  return { version: 1, accounts }
}

// 在配置事务内保存名单并回读校验，失败时整体回滚到原有文件。
function saveAllowlist(accounts: string[]): void {
  const next: AllowlistFile = { version: 1, accounts }
  executeConfigTransaction({
    dataDir: DATA_DIR,
    targets: [{ name: JM_ALLOWLIST_FILE_NAME, filePath: path.join(DATA_DIR, JM_ALLOWLIST_FILE_NAME), content: Buffer.from(JSON.stringify(next, null, 2) + '\n') }],
    refresh: () => { readAllowlist() },
    verify: () => {
      if (JSON.stringify(readAllowlist()) !== JSON.stringify(next)) throw new Error('允许账号写入校验失败')
    },
  })
}

// 返回当前允许账号；文件不存在时返回空列表且不创建文件。
function handleGetAllowlist(req: IncomingMessage, res: ServerResponse): void {
  if (!requireAdmin(req, res)) return
  try { json(res, { ok: true, accounts: readAllowlist().accounts }) }
  catch (error) { json(res, { ok: false, message: getErrorMessage(error) }, 500) }
}

// 添加或删除一个允许账号；始终校验 QQ 号、列表上限和管理员权限。
function handleManageAllowlist(req: IncomingMessage, res: ServerResponse): void {
  if (!requireAdmin(req, res)) return
  collectBody(req, res, text => {
    let body: { userId?: unknown } | null
    try { body = JSON.parse(text) } catch { return json(res, { ok: false, message: '请求必须是有效 JSON' }, 400) }
    const userId = body && typeof body.userId === 'string' ? body.userId.trim() : ''
    if (!JM_ACCOUNT_PATTERN.test(userId)) return json(res, { ok: false, message: '请提供有效的 QQ 号' }, 400)
    try {
      const current = readAllowlist().accounts
      const remove = req.method === 'DELETE'
      const exists = current.includes(userId)
      if (remove && !exists) return json(res, { ok: false, message: '该账号不在允许列表中' }, 400)
      if (!remove && exists) return json(res, { ok: true, accounts: current, message: '该账号已在允许列表中' })
      if (!remove && current.length >= JM_MAX_ACCOUNTS) return json(res, { ok: false, message: `允许账号最多 ${JM_MAX_ACCOUNTS} 个` }, 400)
      saveAllowlist(remove ? current.filter(id => id !== userId) : [...current, userId])
      json(res, { ok: true, accounts: readAllowlist().accounts, message: remove ? '账号已移除' : '账号已添加' })
    } catch (error) { json(res, { ok: false, message: getErrorMessage(error) }, 500) }
  })
}

export const routes = {
  'GET /dashboard/api/jm-allowlist': handleGetAllowlist,
  'POST /dashboard/api/jm-allowlist': handleManageAllowlist,
  'DELETE /dashboard/api/jm-allowlist': handleManageAllowlist,
}
