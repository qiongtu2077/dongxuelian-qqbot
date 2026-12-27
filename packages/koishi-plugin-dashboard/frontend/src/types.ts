export interface ApiResult<T = unknown> {
  ok: boolean
  data: T
  code?: string
}

export interface ApiMessageData extends JsonObject {
  message?: string
  token?: string
}

export interface MessageState {
  type: 'ok' | 'err' | 'info' | 'warn' | string
  text: string
}

export type JsonObject = Record<string, unknown>

export type JsonRecord = Record<string, unknown>

export type SelectValue = string | number | boolean | null

export interface SelectOption<T extends SelectValue = SelectValue> {
  value: T
  label: string
  disabled?: boolean
}

export interface DashboardTab {
  id: string
  label: string
}

export type ShowAdminDialog = (message?: string, onVerified?: () => void | Promise<void>) => void

export interface StatusData extends JsonObject {
  provider?: string
  model?: string
}

export interface FeatureInfo extends JsonObject {
  id: string
  title: string
  summary: string
  detail: string
  usage?: string
  related?: string[]
}

export interface CommandInfo extends JsonObject {
  cmd: string
  desc: string
}

export interface CommandGroup extends JsonObject {
  category: string
  commands: CommandInfo[]
}

export interface WhitelistBuckets extends JsonObject {
  groups?: string[]
  users?: string[]
}

export type WhitelistData = string[] | WhitelistBuckets

export interface WhitelistEntry extends JsonObject {
  label: string
  data: WhitelistData
}

export type WhitelistMap = Record<string, WhitelistEntry>

export interface GroupNamesResponse {
  ok: boolean
  groups: Record<string, string>
  message?: string
}

// --- 接口数据读取 --- //

// 只在字段缺失或为空值时使用默认文本，保留空字符串、零值和布尔值。
export function readString(value: unknown, fallback = ''): string {
  return value === undefined || value === null ? fallback : String(value)
}

// 保留数值字符串和零值，排除无穷值和无法转换的输入。
export function readNumber(value: unknown, fallback = 0): number {
  const number = Number(value)
  return Number.isFinite(number) ? number : fallback
}

// 获取请求错误的可展示说明。
export function errorMessage(error: unknown, fallback = '请求失败'): string {
  if (error instanceof Error) return error.message
  if (error && typeof error === 'object' && 'message' in error) return String((error as { message?: unknown }).message || fallback)
  return fallback
}

// 判断接口值是否为非数组对象。
export function isRecord(value: unknown): value is JsonRecord {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

// 非对象响应按空记录读取。
export function asRecord(value: unknown): JsonRecord {
  return isRecord(value) ? value : {}
}

// 非数组响应按空列表读取。
export function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? value as T[] : []
}

// 优先使用接口返回的文字提示。
export function messageFromData(data: unknown, fallback = '请求失败'): string {
  if (isRecord(data) && typeof data.message === 'string') return data.message
  return fallback
}
