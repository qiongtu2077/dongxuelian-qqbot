// --- 同一站点的登录状态 --- //

const SERVER_TOKEN_KEY = 'dashboard_server_token'
const LEGACY_ADMIN_TOKEN_KEY = 'dashboard_admin_token'
const ADMIN_TTL_MS = 12 * 60 * 60 * 1000

/** 主控与工作台在同一标签页共享主动退出状态。 */
const PAUSE_KEY = 'dashboard_source_paused'

/** 用户退出后，前端请求仅采用当前口令凭据。 */
export function sourcePaused(): boolean { return sessionStorage.getItem(PAUSE_KEY) === '1' }

/** 恢复来源登录必须是该标签页显式发起的动作。 */
export function pauseSource(paused: boolean): void {
  if (paused) sessionStorage.setItem(PAUSE_KEY, '1')
  else sessionStorage.removeItem(PAUSE_KEY)
}

// --- 管理员凭据 --- //

// 读取本机保存的记录，供过期提示判断此前是否登录过。
export function storedAdminRecord(): string | null {
  return localStorage.getItem(SERVER_TOKEN_KEY) || localStorage.getItem(LEGACY_ADMIN_TOKEN_KEY)
}

// 保留旧客户端的读取能力。工作台用过期记录区分首次登录和重新验证。
export function getAdminToken(expired: 'clear' | 'keep' = 'clear'): string {
  try {
    const raw = storedAdminRecord()
    if (!raw) return ''
    const { token, expires } = JSON.parse(raw)
    if (Date.now() > expires) {
      if (expired === 'clear') clearAdminToken()
      return ''
    }
    return token || ''
  } catch { return '' }
}

// 保存本次验证结果，替换旧版凭据。
export function setAdminToken(token: string): void {
  localStorage.setItem(SERVER_TOKEN_KEY, JSON.stringify({ token, expires: Date.now() + ADMIN_TTL_MS }))
  localStorage.removeItem(LEGACY_ADMIN_TOKEN_KEY)
}

// 注销时同时清除两代存储项。
export function clearAdminToken(): void {
  localStorage.removeItem(SERVER_TOKEN_KEY)
  localStorage.removeItem(LEGACY_ADMIN_TOKEN_KEY)
}

// 仅在调用方明确传入有效管理员令牌时附加复核凭据。
export function sessionHeaders(adminToken = ''): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (sourcePaused()) headers['X-Dashboard-Password-Only'] = '1'
  const access = localStorage.getItem('dashboard_token')
  if (access) headers.Authorization = 'Bearer ' + access
  if (adminToken) headers['X-Admin-Token'] = adminToken
  return headers
}
