/**
 * MODULE: 控制台可用的受信只读查询。固定数据根，按服务端全局开关控制预览。
 * 不暴露任何写入能力或任意路径读取；调用方必须先核验管理员或设备权限。
 */
import { join } from 'node:path'
import { readMessageTraceConfig } from './config'
import { readTracePage, matchesTraceMetric, readTraceWindow } from './storage'
import { TRACE_CODES as eventModules } from './types'
import type { TracePage, TraceQuery } from './storage'
import { copyTraceSummary } from './privacy'
import { eventKey } from './runtime'
const { DATA_DIR } = require('../../core/constants') as typeof import('../../core/constants')

export const TRACE_CODES = Object.freeze({ ...eventModules })

// 关闭追踪不影响历史查询。预览开关不可由查询参数覆盖，配置损坏只返回无正文版本。
export async function queryMessageTraces(input: Omit<TraceQuery,'includePreview'|'now'> = {}): Promise<TracePage> {
  const page = await readTracePage(join(DATA_DIR, 'message-trace'), { ...input, now: Date.now, includePreview: true })
  let preview = false
  try { preview = readMessageTraceConfig().preview } catch { /* 损坏配置从严。 */ }
  if (!preview) for (const row of page.items) delete row.preview
  return page
}

// 仅在受信进程内聚合；返回的信号不含用户、预览、文件路径或原始时间线。
export async function queryTraceOverview() {
  const now = Date.now()
  const {index,rows} = await readTraceWindow(join(DATA_DIR, 'message-trace'), now)
  const from = new Date(now).setHours(0,0,0,0)
  const today = { from, received:0, replied:0, failed:0, partial:0, unknown:0, averageMs:null as number | null }
  let lastReceivedAt = 0, lastConfirmedAt = 0, elapsed = 0
  const observations = []
  for (const ref of rows) {
    const { id, at, updatedAt, status, reason, summary } = ref
    const replied = matchesTraceMetric(ref, 'replied')
    const failed = matchesTraceMetric(ref, 'failed')
    lastReceivedAt = Math.max(at, lastReceivedAt)
    if (replied) lastConfirmedAt = Math.max(lastConfirmedAt, summary!.firstConfirmedAt!)
    if (at >= from && at <= now) {
      today.received++
      if (replied) {
        today.replied++
        elapsed += summary!.firstConfirmedAt! - at
      } else if (failed) today.failed++
      else if (status === 'partial' || status === 'unknown') today[status]++
    }
    if (summary?.signals || summary?.taskIds || failed || status === 'partial' || status === 'unknown' || reason === 'resource_rejected' || reason === 'resource_notice') {
      observations.push({id,at,updatedAt,status,reason,failed,group:summary?.direct ? undefined : summary?.channelId,
        signals:summary?.signals,taskKeys:summary?.taskIds?.map(eventKey), firstConfirmedAt:summary?.firstConfirmedAt})
    }
  }
  if (today.replied) today.averageMs = Math.round(elapsed / today.replied)
  const { incomplete, dropped, removed, daily } = index.meta
  return { now, timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone, today, lastReceivedAt:lastReceivedAt || null,
    lastConfirmedAt:lastConfirmedAt || null, observations, incomplete, dropped, removed, daily }
}

// 仅复制一条现有记录；缺失时返回空值，禁止空编号回落到第一条。
export async function copyMessageTrace(id: string): Promise<string | null> {
  if (!id) return null
  const result = await queryMessageTraces({id})
  return result.items.length ? copyTraceSummary(result.items[0]) : null
}
