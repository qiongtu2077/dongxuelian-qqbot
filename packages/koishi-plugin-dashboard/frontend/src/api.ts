import { clearAdminToken, getAdminToken, sessionHeaders, setAdminToken } from './shared/session'
const BASE = '/dashboard/api'

import type {
  ApiMessageData,
  ApiResult,
  CommandGroup,
  FeatureInfo,
  GroupNamesResponse,
  JsonObject,
  StatusData,
  WhitelistMap,
} from './types'
import { errorMessage } from './types'
import type { GroupSettings, GroupSettingsResponse, ParticipationChange, ParticipationResponse } from './services/participation-model'
import type { JmAllowlistResponse } from './services/jm-extract-model'
import type {
  AiCapability,
  AiDiscoveryResponse,
  AiModelApiConfigResponse,
  AiPriorityResponse,
  AiPriorityStep,
  CapabilityUsageResponse,
} from './services/ai-model-api-model'

// --- 登录状态与鉴权头 --- //

// Clears both authentication layers and tells the application why login is required again.
function clearDashboardSession(reason = '登录已失效，请重新登录') {
  localStorage.removeItem('dashboard_token')
  clearAdminToken()
  window.dispatchEvent(new CustomEvent('auth-expired', { detail: { reason } }))
}

// 访问令牌失效时通知应用返回登录页。
function handle401(res: Response): boolean {
  if (res.status === 401) {
    clearDashboardSession()
    return true
  }
  return false
}

// 识别需要管理员复核的响应。
export function isAdminRequired(res: { code?: string, data?: unknown } | null | undefined): boolean {
  if (!res) return false
  if (res.code === 'ADMIN_REQUIRED') return true
  const data = res.data
  return !!data && typeof data === 'object' && !Array.isArray(data) && (data as { code?: unknown }).code === 'ADMIN_REQUIRED'
}

// --- 已登录请求 --- //

// 统一请求超时、页面取消和登录过期处理，保留各业务接口的响应结构。
async function request<T>(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, data: unknown,
  admin: boolean, timeoutMs = 10000, callerSignal?: AbortSignal,
): Promise<ApiResult<T | null>> {
  const controller = new AbortController()
  const cancel = () => controller.abort()
  if (callerSignal?.aborted) cancel()
  else callerSignal?.addEventListener('abort', cancel, { once: true })
  const timer = setTimeout(cancel, timeoutMs)
  try {
    const options: RequestInit = { headers: sessionHeaders(admin ? getAdminToken() : ''), signal: controller.signal }
    if (method !== 'GET') {
      options.method = method
      options.body = JSON.stringify(data)
    }
    const res = await fetch(BASE + path, options)
    // 与已有接口一致，收到响应头就停止超时计时，页面仍可中止正文读取。
    clearTimeout(timer)
    if (callerSignal?.aborted) return { ok: false, data: null }
    if (res.status === 403) {
      const denied = await res.json()
      return { ok: false, data: denied, code: denied.code }
    }
    if (handle401(res)) return { ok: false, data: null }
    return { ok: res.ok, data: await res.json() }
  } catch (error) {
    if (callerSignal?.aborted) return { ok: false, data: null }
    const message = error instanceof DOMException && error.name === 'AbortError' ? '请求超时' : errorMessage(error)
    return { ok: false, data: { message } as T }
  } finally {
    clearTimeout(timer)
    callerSignal?.removeEventListener('abort', cancel)
  }
}

// 读取数据时不发送请求体。
function get<T = unknown>(path: string, admin = false, timeoutMs?: number, signal?: AbortSignal) {
  return request<T>('GET', path, undefined, admin, timeoutMs, signal)
}

// 创建资源或发起操作，支持独立的等待时间和取消信号。
function post<T = unknown>(path: string, data: unknown, admin = false, timeoutMs?: number, signal?: AbortSignal) {
  return request<T>('POST', path, data, admin, timeoutMs, signal)
}

// 更新已有资源。
function put<T = unknown>(path: string, data: unknown, admin = false) {
  return request<T>('PUT', path, data, admin)
}

// 按请求体中指定的标识移除资源。
function del<T = unknown>(path: string, data: unknown, admin = false) {
  return request<T>('DELETE', path, data, admin)
}

// --- 会话与设备 --- //

// 登录和密码重置不附带已有凭据，保留服务端的错误正文。
async function postPlain<T = unknown>(path: string, data: unknown): Promise<ApiResult<T>> {
  const res = await fetch(BASE + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
  return { ok: res.ok, data: await res.json() }
}

export interface DashboardSession {
  access: boolean
  admin: boolean
  mode: 'source' | 'local' | 'password' | 'anonymous' | 'device'
  secureEntry?: boolean
  tools?: boolean
}

/** 自检只读取权限，退出抑制通过当前标签页的请求头生效。 */
export async function readDashboardSession(signal?: AbortSignal) {
  return get<DashboardSession>('/auth/session', true, 5000, signal)
}

export async function login(password: string): Promise<ApiResult<ApiMessageData>> { return postPlain<ApiMessageData>('/login', { password }) }
export async function verifyAdmin(password: string): Promise<ApiResult<ApiMessageData | null>> { return post<ApiMessageData>('/admin/verify', { password }) }
export function logoutSecureEntry() {return post('/mobile/logout',{})}
export function fetchMobile<T>(resource:'devices'|'pairings',signal?:AbortSignal) {return get<T>('/mobile/'+resource,true,10000,signal)}
export function issueMobilePairing(address:string,name:string) {return post('/mobile/pairings',{address,name},true)}
export function cancelMobilePairing(id:string) {return del('/mobile/pairings',{id},true)}
export function revokeMobile(id:string) {return post('/mobile/revoke',{id},true)}
export function setMobileLimit(maxDevices:number) {return put('/mobile/policy',{maxDevices},true)}
export function unbindMobile() {return post('/mobile/unbind',{})}
export async function changePassword(type: string, oldPassword: string, newPassword: string): Promise<ApiResult<ApiMessageData | null>> { return put<ApiMessageData>('/auth/password', { type, oldPassword, newPassword }, true) }
export async function resetPassword(resetToken: string): Promise<ApiResult<ApiMessageData>> { return postPlain<ApiMessageData>('/auth/reset-password', { resetToken }) }
export { setAdminToken, getAdminToken, clearAdminToken, clearDashboardSession }

// --- 状态、人格与群组 --- //

export async function fetchStatus(): Promise<ApiResult<StatusData | null>> { return get<StatusData>('/status') }
export async function fetchPersonas() { return get('/personas') }
export async function fetchPersonaDetail(name: string) { return get('/personas?name=' + encodeURIComponent(name)) }
export async function fetchPersonaDiagnostics() { return get('/persona-diagnostics') }
export async function fetchWhitelist(): Promise<ApiResult<WhitelistMap | null>> { return get<WhitelistMap>('/whitelist', true) }
// 读取当前机器人所在群的名称，沿用控制台的管理员鉴权。
export async function fetchGroupNames(signal?: AbortSignal): Promise<ApiResult<GroupNamesResponse | null>> { return get<GroupNamesResponse>('/groups', true, 10000, signal) }

// 首次加入群时读取名称，此后只使用服务端保存的备注。
export async function importGroupNames(groupIds: string[]): Promise<ApiResult<GroupNamesResponse | null>> { return post<GroupNamesResponse>('/groups/import', { groupIds }, true) }

// 保存控制台群名，不修改 QQ 群的实际名称。
export async function saveGroupName(groupId: string, name: string): Promise<ApiResult<GroupNamesResponse | null>> { return put<GroupNamesResponse>('/groups', { groupId, name }, true) }
export async function updateWhitelist(type: string, data: unknown): Promise<ApiResult<ApiMessageData | null>> { return put<ApiMessageData>('/whitelist', { type, data }, true) }
export async function fetchFeatures(): Promise<ApiResult<FeatureInfo[] | null>> { return get<FeatureInfo[]>('/features') }
export async function fetchCommands(): Promise<ApiResult<CommandGroup[] | null>> { return get<CommandGroup[]>('/commands') }
export async function fetchLoreList() { return get('/lore-list') }
export async function createPersona(data: unknown) { return post('/personas', data, true) }
export async function updatePersona(data: unknown) { return put('/personas', data, true) }
export async function deletePersona(name: string) { return del('/personas', { name }, true) }
export async function fetchLores() { return get('/lores') }
export async function createLore(data: unknown) { return post('/lores', data, true) }
export async function updateLore(data: unknown) { return put('/lores', data, true) }
export async function deleteLore(name: string) { return del('/lores', { name }, true) }
export async function botStatus() { return get('/bot/status') }
export async function startBot() { return post('/bot/start', {}, true) }
export async function stopBot() { return post('/bot/stop', {}, true) }
export async function fetchMaintenance() { return get('/maintenance') }
export async function setMaintenance(enabled: boolean) { return put('/maintenance', { enabled }, true) }
export async function fetchQQToken() { return get('/qq/token', true) }
export async function fetchSSHInfo() { return get('/qq/ssh-info', true) }
export async function fetchSelfId() { return get('/qq/selfid') }
export async function updateSelfId(selfId: string) { return put('/qq/selfid', { selfId }, true) }

// --- 部署与协议 --- //

export async function fetchDeployConfig() { return get('/deploy/config', true) }
export async function updateDeployConfig(data: unknown) { return put('/deploy/config', data, true) }
export async function previewDeploy(data: unknown) { return post('/deploy/preview', data, true, 10 * 60 * 1000) }
export async function runDeploy(data: unknown) { return post('/deploy/run', data, true, 4 * 60 * 1000) }
export async function getDeployProgress(taskId: string) { return get('/deploy/progress/' + encodeURIComponent(taskId), true) }
export async function uploadDeploy(name: string, data: string) { return post('/deploy/upload', { name, data }, true) }
export async function deployLocal(data: unknown) { return post('/deploy/local', data, true) }
export async function checkLocalEnv() { return get('/env/check', true) }
export async function downloadNapcat(url: string) { return post('/deploy/napcat-download', { url }, true, 180000) }
export async function downloadNapcatWindows(installDir: string) { return post('/deploy/napcat-windows-download', { installDir }, true, 240000) }
export async function installPortableNode() { return post('/deploy/node-windows-install', {}, true, 240000) }
export async function startNpmInstall() { return post('/deploy/npm-install', {}, true, 60000) }
export async function repairNpmProxyAndInstall() { return post('/deploy/npm-repair-and-install', {}, true, 60000) }
export async function npmInstallStatus(signal?: AbortSignal) { return get('/deploy/npm-install-status', false, 10000, signal) }
export async function startNapcat() { return post('/deploy/napcat-start', {}, true, 10000) }
export async function napcatDeployStatus(signal?: AbortSignal) { return get('/deploy/napcat-status', false, 10000, signal) }
// 等待 NapCat 与原本运行的机器人恢复连接，避免取消仍在进行的恢复。
export async function restartNapcat() { return post('/napcat/restart', {}, true, 120000) }

// Linux QQ 协议服务与 SnowLuma 登录入口。
export async function fetchProtocolStatus() { return get('/protocol/status') }
export async function changeProtocol(provider: 'napcat' | 'sl') { return post('/protocol/switch', { provider }, true, 150000) }
export async function fetchSlLogin() { return get('/protocol/sl/login', true, 30000) }
export async function acceptSlConsent(version: string) { return post('/protocol/sl/consent', { version }, true, 30000) }
export async function connectSl() { return post('/protocol/sl/connect', {}, true, 90000) }
export async function openSlDesktop() { return post('/protocol/sl/desktop', {}, true, 30000) }
// 读取管理员可见的群聊与全局私聊总开关。
export async function fetchParticipation(): Promise<ApiResult<ParticipationResponse | null>> { return get<ParticipationResponse>('/participation', true) }
// 保存一个开关，首次开启群时由后端原子初始化功能默认值。
export async function saveParticipation(change: ParticipationChange): Promise<ApiResult<ParticipationResponse | null>> { return put<ParticipationResponse>('/participation', change, true) }
// 添加一个默认关闭的管理群，保留已有群配置。
export async function addManagedGroup(groupId: string): Promise<ApiResult<ParticipationResponse | null>> { return post<ParticipationResponse>('/groups', { groupId }, true) }
// 从管理列表移除群并停止该群参与。
export async function deleteManagedGroup(groupId: string): Promise<ApiResult<ParticipationResponse | null>> { return del<ParticipationResponse>('/groups', { groupId }, true) }
// 读取允许在私聊触发 JM 提取的账号列表，沿用管理员鉴权。
export async function fetchJmAllowlist(): Promise<ApiResult<JmAllowlistResponse | null>> { return get<JmAllowlistResponse>('/jm-allowlist', true) }
// 添加一个允许账号；重复添加不改变现有列表。
export async function addJmAllowAccount(userId: string): Promise<ApiResult<JmAllowlistResponse | null>> { return post<JmAllowlistResponse>('/jm-allowlist', { userId }, true) }
// 从允许列表移除账号，移除后该账号不再能触发提取。
export async function removeJmAllowAccount(userId: string): Promise<ApiResult<JmAllowlistResponse | null>> { return del<JmAllowlistResponse>('/jm-allowlist', { userId }, true) }
// 读取指定群的全部可编辑功能和可选人格。
export async function fetchGroupSettings(groupId: string): Promise<ApiResult<GroupSettingsResponse | null>> { return get<GroupSettingsResponse>('/groups/detail?groupId=' + encodeURIComponent(groupId), true) }
// 以单次事务保存群详情，避免多项配置只保存一部分。
export async function saveGroupSettings(settings: GroupSettings): Promise<ApiResult<GroupSettingsResponse | null>> { return put<GroupSettingsResponse>('/groups/detail', settings, true) }
export async function startKoishiLocal() { return post('/deploy/koishi-start', {}, true, 10000) }
export async function koishiDeployStatus(signal?: AbortSignal) { return get('/deploy/koishi-status', false, 10000, signal) }
export async function localReadyCheck() { return get('/deploy/local-ready-check') }
export async function previewLocalConfigDelete() { return get('/deploy/local-config-preview', true) }
export async function deleteLocalConfig() { return post('/deploy/local-config-delete', {}, true) }
export async function previewLocalUninstall() { return get('/deploy/local-uninstall-preview', true, 60000) }
export async function confirmLocalUninstall(options?: JsonObject) { return post('/deploy/local-uninstall', { ...(options || {}), confirm: true }, true, 180000) }
// 启动请求的取消只终止客户端等待，服务端构建自行结算。
export async function rebuildFrontend(signal?: AbortSignal) { return post('/frontend/rebuild', {}, true, 10000, signal) }

// 读取状态时沿用接口超时，轮次结束可取消在途读取。
export async function rebuildFrontendStatus(signal?: AbortSignal) { return get('/frontend/rebuild-status', false, 10000, signal) }
export async function fetchThrottle() { return get('/throttle') }
export async function saveThrottle(data: unknown) { return put('/throttle', data, true) }

// --- 日志与资源 --- //

// 将筛选条件转换为查询字符串，保留数组筛选项的顺序。
function logParams(params: Record<string, unknown>) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) query.set(key, value.join(','))
    else query.set(key, String(value))
  }
  const encoded = query.toString()
  return encoded ? '?' + encoded : ''
}
export function fetchLogs(params: Record<string, unknown> = {}, signal?: AbortSignal) {
  return get('/bot/activity' + logParams(params), true, 10000, signal)
}
export function fetchLogCenter<T>(view: 'list'|'detail'|'copy'|'today'|'activity'|'incidents'|'incident'|'config', params: Record<string,unknown>, signal?:AbortSignal) {
  return get<T>('/message-trace/' + view + logParams(params), true, 15000, signal)
}
export function saveTraceConfig(data:{enabled:boolean;preview:boolean;confirmPreview:boolean}) { return put('/message-trace/config',data,true) }
export function acknowledgeIncident(id:string) { return post('/message-trace/known',{id},true) }
export async function fetchLoggingConfig(signal?:AbortSignal) { return get('/logging',false,10000,signal) }
export async function saveLoggingConfig(data: unknown) { return put('/logging', data, true) }
export async function fetchResourceStatus(signal?: AbortSignal) { return get('/resource/status', false, 10000, signal) }
export async function setResourceMode(serverMode: string) { return post('/resource/mode', { serverMode }, true) }
export async function fetchResourceMemoryHistory(range = '5m', signal?: AbortSignal) { return get('/resource/memory-history?range=' + encodeURIComponent(range), false, 20000, signal) }
// 按选中的状态查询任务，避免历史记录占满进行中或失败列表。
export async function fetchResourceTasks(status = '', signal?: AbortSignal) { return get('/resource/tasks' + (status ? '?status=' + encodeURIComponent(status) : ''), false, 10000, signal) }
// 单日报诊断仅在展开详情时读取，使用既有管理员验证头。
export async function fetchReportAnalysis(taskId: string, signal?: AbortSignal) { return get('/resource/report-analysis?taskId=' + encodeURIComponent(taskId), true, 10000, signal) }
// Reads one stable page of resource diagnostic summaries.
export async function fetchResourceDiagnostics(options: { group?: string; reason?: string; cursor?: string } = {}, signal?: AbortSignal) {
  const params = new URLSearchParams()
  if (options.group) params.set('group', options.group)
  if (options.reason) params.set('reason', options.reason)
  if (options.cursor) params.set('cursor', options.cursor)
  const query = params.toString()
  return get('/resource/diagnostics' + (query ? `?${query}` : ''), false, 10000, signal)
}
// Reads one diagnostic detail only after the administrator expands its record.
export async function fetchResourceDiagnosticDetail(recordId: string, signal?: AbortSignal) {
  return get('/resource/diagnostics/detail?id=' + encodeURIComponent(recordId), false, 10000, signal)
}
export async function fetchResourceEvents(signal?: AbortSignal) { return get('/resource/events', false, 10000, signal) }
export async function cancelResourceTask(taskId: string, reason = 'dashboard cancel') { return post('/resource/cancel', { taskId, reason }, true) }
export async function setResourceMaintenance(enabled: boolean, message = '优化中，别急') { return post('/resource/maintenance', { enabled, message }, true) }

// --- 图库与模型配置 --- //

export async function fetchGalleryImages() { return get('/gallery') }
export async function uploadGalleryImage(data: unknown) { return post('/gallery', data, true, 60000) }
export async function deleteGalleryImage(idOrIds: string | string[]) { return del('/gallery', Array.isArray(idOrIds) ? { ids: idOrIds } : { id: idOrIds }, true) }
export async function updateGalleryImageStyle(id: string, foilStyle: string | null) { return put('/gallery/style', { id, foilStyle }, true) }

// 读取统一 AI 供应商目录和四能力脱敏配置。
export async function fetchAiModelApiConfig(): Promise<ApiResult<AiModelApiConfigResponse | null>> {
  return get<AiModelApiConfigResponse>('/ai-model-api/config', true)
}

// 独立保存内置供应商 Key，获取参考模型池和脱敏配置。
export async function saveAiProviderKey(providerId: string, apiKey: string): Promise<ApiResult<AiModelApiConfigResponse | null>> {
  return put<AiModelApiConfigResponse>('/ai-model-api/key', { providerId, apiKey }, true)
}

// 用本次输入 Key 发现模型并原子保存供应商定义、Key 槽位与模型池。
export async function discoverAiProviderModels(providerId: string, apiKey: string, payload: { capability?: AiCapability; detectCapabilities?: boolean; name?: string; note?: string; baseURL?: string } = { capability: 'text' }): Promise<ApiResult<AiDiscoveryResponse | null>> {
  if (providerId !== 'custom-new' && !providerId.startsWith('custom-') && payload.capability === 'text' && !payload.name && !payload.note && !payload.baseURL) return post<AiDiscoveryResponse>('/ai-model-api/discover', { providerId, apiKey }, true, 20000)
  return post<AiDiscoveryResponse>('/ai-model-api/discover', { providerId, apiKey, ...payload }, true, 20000)
}

// 只将供应商与模型标识交给服务端，复用已保存 Key 检测全部四项能力。
export async function detectAiModelCapabilities(providerId: string, modelId: string): Promise<ApiResult<AiPriorityResponse | null>> {
  // 四项能力最多两项并发，每项等待 30 秒，为两轮请求及配置保存预留时间。
  return post<AiPriorityResponse>('/ai-model-api/detect', { providerId, modelId }, true, 90000)
}

// 移除本系统保存的 Key、模型池和优先级引用，保留历史用量。
export async function deleteAiProviderKey(providerId: string): Promise<ApiResult<AiModelApiConfigResponse | null>> {
  return del<AiModelApiConfigResponse>('/ai-model-api/key', { providerId }, true)
}

// 独立保存一个能力的有序优先级。
export async function saveAiCapabilityPriority(capability: AiCapability, steps: AiPriorityStep[]): Promise<ApiResult<AiPriorityResponse | null>> {
  return put<AiPriorityResponse>('/ai-model-api/priority', { capability, steps }, true)
}

// 只读取当前所选能力的独立用量。
export async function fetchAiCapabilityUsage(capability: AiCapability, range?: { startDate: string; endDate: string }): Promise<ApiResult<CapabilityUsageResponse | null>> {
  const query = new URLSearchParams({ capability })
  if (range) {
    query.set('startDate', range.startDate)
    query.set('endDate', range.endDate)
  }
  return get<CapabilityUsageResponse>('/keys/usage?' + query, true)
}

export async function fetchTtsVoices() { return get('/agent/tts/voices', true) }
export async function ttsPreview(text: string, voice: string, style: string, personaName = '', voiceAssetId = '') { return post('/agent/tts/preview', { text, voice, style, personaName, voiceAssetId }, true, 30000) }
export async function ttsClone(personaName: string, audioBase64: string, mimeType: string, meta: JsonObject = {}) { return post('/agent/tts/clone', { personaName, audioBase64, mimeType, ...meta }, true, 60000) }
export async function updateTtsClone(id: string, data: JsonObject) { return post('/agent/tts/clone/rename', { id, ...data }, true) }
export async function deleteTtsClone(id: string, force = false) { return post('/agent/tts/clone/delete', { id, force }, true) }
export async function savePersonaVoice(personaName: string, voiceId: string, voiceStyle: string, voiceAssetId = '') { return put('/agent/persona/voice', { personaName, voiceId, voiceStyle, voiceAssetId }, true) }
