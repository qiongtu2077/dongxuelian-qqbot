/**
 * MODULE: 消息追踪总开关与预览的共享文件契约。
 * 仅解析明确的布尔配置。无配置沿用默认值，损坏时由调用方停采并报告。
 */
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
const { DATA_DIR } = require('../../core/constants') as typeof import('../../core/constants')

export interface MessageTraceConfig { enabled: boolean; preview: boolean }
export const TRACE_CONFIG_FILE = 'message-trace-config.json'

// 只接受持久化的两个字段，管理员确认标志不得落盘。
export function isMessageTraceConfig(value: unknown): value is MessageTraceConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const config = value as Record<string, unknown>
  return Object.keys(config).length === 2 && typeof config.enabled === 'boolean' && typeof config.preview === 'boolean'
}

// 仅在加载和文件变更时读取小配置，不在消息处理循环内读盘。
export function readMessageTraceConfig(dataDir = DATA_DIR): MessageTraceConfig {
  const file = join(dataDir, TRACE_CONFIG_FILE)
  const stat = statSync(file, { throwIfNoEntry: false })
  if (!stat) return { enabled: true, preview: false }
  if (!stat.isFile() || stat.size > 4096) throw new Error('追踪配置文件无效或过大')
  const config: unknown = JSON.parse(readFileSync(file, 'utf8'))
  if (!isMessageTraceConfig(config)) throw new Error('追踪配置格式错误')
  return config
}
