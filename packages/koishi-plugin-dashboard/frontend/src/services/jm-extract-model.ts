export interface JmAllowlistResponse {
  ok: boolean
  accounts?: string[]
  message?: string
}

// 与后端保持相同的 QQ 号边界：5–12 位数字且不以 0 开头。
export function isJmAccount(value: string): boolean {
  return /^[1-9]\d{4,11}$/.test(value)
}
