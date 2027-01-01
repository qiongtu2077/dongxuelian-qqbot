'use strict'

const assert = require('assert')
const crypto = require('crypto')
const { execFileSync } = require('node:child_process')
const fs = require('fs')
const path = require('path')
const { PassThrough } = require('stream')

process.env.GLOBAL_LOCAL_MODE = ''
process.env.DONGXUELIAN_AI_DATA_DIR = path.join(__dirname, '..', '..', '..', 'tmp', 'dashboard-security-router-test')

fs.rmSync(process.env.DONGXUELIAN_AI_DATA_DIR, { recursive: true, force: true })
fs.mkdirSync(process.env.DONGXUELIAN_AI_DATA_DIR, { recursive: true })

const auth = require('../lib/auth')
const router = require('../lib/router')
const standalone = require('../standalone')

function resetDataDir() {
  fs.rmSync(process.env.DONGXUELIAN_AI_DATA_DIR, { recursive: true, force: true })
  fs.mkdirSync(process.env.DONGXUELIAN_AI_DATA_DIR, { recursive: true })
}

// Builds a minimal HTTP request object for router/auth unit tests.
function makeReq(method, pathname, headers = {}) {
  return {
    method,
    url: pathname,
    headers: { host: '127.0.0.1:5150', ...headers },
    socket: { remoteAddress: '127.0.0.1' },
  }
}

// Builds a minimal HTTP response object that captures status/body/headers.
function makeRes() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(name, value) { this.headers[name.toLowerCase()] = value },
    writeHead(status, headers = {}) {
      this.statusCode = status
      for (const [key, value] of Object.entries(headers)) this.setHeader(key, value)
    },
    end(body = '') { this.body += body },
  }
}

// Dispatches a JSON request and resolves when the fake response ends.
function dispatchJson(method, pathname, body, headers = {}, remoteAddress = '127.0.0.1') {
  return new Promise((resolve) => {
    const req = new PassThrough()
    req.method = method
    req.url = pathname
    req.headers = {
      host: '127.0.0.1:5150',
      'content-type': 'application/json',
      ...headers,
    }
    req.socket = { remoteAddress }
    req.connection = req.socket

    const res = makeRes()
    const end = res.end
    res.end = function endAndResolve(bodyText = '') {
      end.call(this, bodyText)
      resolve(res)
    }

    const url = new URL('http://127.0.0.1:5150' + pathname)
    assert.strictEqual(router.dispatch(req, res, url.pathname, url), true)
    req.end(body === undefined ? undefined : JSON.stringify(body))
  })
}

function parseJsonResponse(res) {
  return JSON.parse(res.body || '{}')
}

function adminHeaders() {
  return {
    authorization: 'Bearer ' + auth.createToken(),
    'x-admin-token': auth.createAdminToken(),
  }
}

// Verifies object-shaped regex route entries dispatch without throwing.
function testRegexRouteObjectDispatch() {
  let captured = ''
  router.regexRoutes.push({
    pattern: /^\/dashboard\/api\/unit\/([^/]+)$/,
    method: 'GET',
    handler: (req, res, match) => {
      captured = match[1]
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ ok: true }))
    },
  })
  const req = makeReq('GET', '/dashboard/api/unit/abc123', { authorization: 'Bearer ' + auth.createToken() })
  const res = makeRes()
  assert.strictEqual(router.dispatch(req, res, '/dashboard/api/unit/abc123', new URL('http://127.0.0.1/dashboard/api/unit/abc123')), true)
  assert.strictEqual(captured, 'abc123')
  assert.strictEqual(res.statusCode, 200)
}

// 复现两个模块同时注册用量查询的情况，禁止后加载的处理器悄悄覆盖前者。
function testDuplicateRouteRegistration() {
  const key = 'GET /dashboard/api/keys/usage'
  const settings = require('../lib/routes/settings').routes
  const entry = require.resolve('../lib/router')
  const original = require.cache[entry]
  assert.strictEqual(Object.hasOwn(settings, key), false)
  try {
    settings[key] = settings['GET /dashboard/api/keys']
    delete require.cache[entry]
    assert.throws(() => require(entry), /路由重复注册 GET \/dashboard\/api\/keys\/usage/)
  } finally {
    delete settings[key]
    require.cache[entry] = original
  }
}

// 通过总路由验证旧管理入口的鉴权，并确保用量查询始终由四能力接口处理。
async function testManagementRoutes() {
  resetDataDir()
  const usage = '/dashboard/api/keys/usage?capability=text'
  const ids = '/dashboard/api/admin-ids'
  const viewer = { authorization: 'Bearer ' + auth.createToken() }
  const session = '/dashboard/api/agent/sessions/missing'
  const plan = '/dashboard/api/agent/plans/missing'
  for (const [method, route] of [['GET', usage], ['GET', ids], ['PUT', ids], ['GET', session], ['GET', plan]]) {
    const anonymous = await dispatchJson(method, route, undefined, {}, '203.0.113.8')
    assert.strictEqual(anonymous.statusCode, 401)
    const denied = await dispatchJson(method, route, undefined, viewer, '203.0.113.8')
    assert.strictEqual(denied.statusCode, 403)
    assert.strictEqual(parseJsonResponse(denied).code, 'ADMIN_REQUIRED')
  }

  const admin = adminHeaders()
  const allowed = await dispatchJson('GET', usage, undefined, admin)
  assert.strictEqual(allowed.statusCode, 200)
  assert.deepStrictEqual(parseJsonResponse(allowed).days, [])
  // 旧统计实现会忽略 capability，错误地返回 200。
  const invalid = await dispatchJson('GET', '/dashboard/api/keys/usage?capability=legacy', undefined, admin)
  assert.strictEqual(invalid.statusCode, 400)
  assert.strictEqual(parseJsonResponse(invalid).message, '未知能力')
  const missing = await dispatchJson('GET', session, undefined, admin)
  assert.strictEqual(missing.statusCode, 404)
  assert.strictEqual(parseJsonResponse(missing).message, '会话不存在')
  assert.strictEqual((await dispatchJson('GET', plan, undefined, admin)).statusCode, 404)
  assert.strictEqual((await dispatchJson('PUT', ids, { ids: ['1234'] }, admin)).statusCode, 200)
  assert.deepStrictEqual(parseJsonResponse(await dispatchJson('GET', ids, undefined, admin)), { ids: ['1234'] })
}

// Verifies admin verification is protected by the normal access token layer.
function testAdminVerifyRequiresAccessToken() {
  const req = makeReq('POST', '/dashboard/api/admin/verify', { origin: 'http://127.0.0.1:5150' })
  const res = makeRes()
  assert.strictEqual(router.dispatch(req, res, '/dashboard/api/admin/verify', new URL('http://127.0.0.1/dashboard/api/admin/verify')), true)
  assert.strictEqual(res.statusCode, 401)
  assert.match(res.body, /AUTH_REQUIRED/)
}

// Verifies token signing no longer accepts the old password-derived hash token.
function testLegacyPasswordHashTokenRejected() {
  resetDataDir()
  fs.writeFileSync(path.join(process.env.DONGXUELIAN_AI_DATA_DIR, 'dashboard-access-pwd.txt'), 'access-pass', 'utf8')
  const forged = crypto.createHash('sha256').update('dashboard:access-pass').digest('hex')
  assert.strictEqual(auth.validateToken(forged), false)
}

// Verifies rotating the session secret invalidates existing tokens.
function testTokenRotationInvalidatesToken() {
  resetDataDir()
  const token = auth.createToken()
  assert.strictEqual(auth.validateToken(token), true)
  auth.rotateSessionSecret()
  assert.strictEqual(auth.validateToken(token), false)
}

// Verifies the reset-token recovery path still works after bcrypt migration.
async function testResetPasswordAcceptsValidResetToken() {
  resetDataDir()
  const dataDir = process.env.DONGXUELIAN_AI_DATA_DIR
  fs.writeFileSync(path.join(dataDir, 'password-reset-token.txt'), 'reset-token-123', 'utf8')
  fs.writeFileSync(path.join(dataDir, 'dashboard-access-pwd.txt'), 'old-access', 'utf8')
  fs.writeFileSync(path.join(dataDir, 'dashboard-admin-pwd.txt'), 'old-admin', 'utf8')
  fs.writeFileSync(path.join(dataDir, 'dashboard-pwd.txt'), 'legacy-access', 'utf8')

  const res = await dispatchJson('POST', '/dashboard/api/auth/reset-password', { resetToken: 'reset-token-123' }, { origin: 'http://127.0.0.1:5150' })
  assert.strictEqual(res.statusCode, 200)
  assert.strictEqual(parseJsonResponse(res).ok, true)
  assert.strictEqual(fs.existsSync(path.join(dataDir, 'dashboard-pwd.txt')), false)
  assert.strictEqual(auth.isBcryptHash(fs.readFileSync(path.join(dataDir, 'dashboard-access-pwd.txt'), 'utf8').trim()), true)
  assert.strictEqual(auth.isBcryptHash(fs.readFileSync(path.join(dataDir, 'dashboard-admin-pwd.txt'), 'utf8').trim()), true)
}

// Verifies a legacy plaintext access password is removed only after a successful hash upgrade.
async function testLegacyAccessLoginUpgradesAndRemovesPlaintext() {
  resetDataDir()
  const dataDir = process.env.DONGXUELIAN_AI_DATA_DIR
  fs.writeFileSync(path.join(dataDir, 'dashboard-pwd.txt'), 'legacy-access-pass', 'utf8')

  const failed = await dispatchJson('POST', '/dashboard/api/login', { password: 'wrong-pass' }, { origin: 'http://127.0.0.1:5150' }, '203.0.113.21')
  assert.strictEqual(failed.statusCode, 401)
  assert.strictEqual(fs.readFileSync(path.join(dataDir, 'dashboard-pwd.txt'), 'utf8').trim(), 'legacy-access-pass')
  assert.strictEqual(fs.existsSync(path.join(dataDir, 'dashboard-access-pwd.txt')), false)

  const ok = await dispatchJson('POST', '/dashboard/api/login', { password: 'legacy-access-pass' }, { origin: 'http://127.0.0.1:5150' }, '203.0.113.22')
  assert.strictEqual(ok.statusCode, 200)
  assert.strictEqual(auth.validateToken(parseJsonResponse(ok).token), true)
  assert.strictEqual(fs.existsSync(path.join(dataDir, 'dashboard-pwd.txt')), false)
  assert.strictEqual(auth.isBcryptHash(fs.readFileSync(path.join(dataDir, 'dashboard-access-pwd.txt'), 'utf8').trim()), true)
}

// Verifies failed admin password checks are rate limited behind access auth.
async function testAdminVerifyRateLimit() {
  process.env.GLOBAL_LOCAL_MODE = ''
  const dataDir = process.env.DONGXUELIAN_AI_DATA_DIR
  resetDataDir()
  fs.mkdirSync(dataDir, { recursive: true })
  fs.writeFileSync(path.join(dataDir, 'dashboard-admin-pwd.txt'), 'admin-pass', 'utf8')

  const authHeader = 'Bearer ' + auth.createToken()
  const headers = { authorization: authHeader, origin: 'http://127.0.0.1:5150' }
  for (let i = 0; i < 10; i += 1) {
    const res = await dispatchJson('POST', '/dashboard/api/admin/verify', { password: 'wrong-pass' }, headers, '203.0.113.10')
    assert.strictEqual(res.statusCode, 403)
    assert.strictEqual(parseJsonResponse(res).code, 'ADMIN_PASSWORD_INCORRECT')
  }

  const locked = await dispatchJson('POST', '/dashboard/api/admin/verify', { password: 'admin-pass' }, headers, '203.0.113.10')
  assert.strictEqual(locked.statusCode, 429)
}

// Verifies non-local first startup creates random credential and session files.
function testInitialCredentialsGenerated() {
  process.env.GLOBAL_LOCAL_MODE = ''
  const dataDir = process.env.DONGXUELIAN_AI_DATA_DIR
  resetDataDir()
  auth.ensureInitialCredentials()

  const accessPassword = fs.readFileSync(path.join(dataDir, 'dashboard-access-pwd.txt'), 'utf8').trim()
  const adminPassword = fs.readFileSync(path.join(dataDir, 'dashboard-admin-pwd.txt'), 'utf8').trim()
  const sessionSecret = fs.readFileSync(path.join(dataDir, 'dashboard-session-secret.txt'), 'utf8').trim()

  assert.ok(accessPassword.length >= 24)
  assert.ok(adminPassword.length >= 24)
  assert.ok(sessionSecret.length >= 40)
  assert.notStrictEqual(accessPassword, '123')
  assert.notStrictEqual(adminPassword, '123')
}

// Verifies session signing cannot be pinned to an environment secret after rotation.
function testSessionSecretIgnoresEnvPinning() {
  process.env.DASHBOARD_SESSION_SECRET = 'fixed-env-secret'
  const token = auth.createToken()
  assert.strictEqual(auth.validateToken(token), true)
  auth.rotateSessionSecret()
  assert.strictEqual(auth.validateToken(token), false)
  delete process.env.DASHBOARD_SESSION_SECRET
}

// Verifies local auth bypass is not granted to cross-site browser requests.
function testLocalBypassRejectsCrossSite() {
  process.env.GLOBAL_LOCAL_MODE = 'true'
  const sameOriginReq = makeReq('GET', '/dashboard/api/status')
  assert.strictEqual(auth.isLocalAuthBypass(sameOriginReq), true)

  const sameHostDifferentSchemeReq = makeReq('GET', '/dashboard/api/status', {
    origin: 'https://127.0.0.1:5150',
  })
  assert.strictEqual(auth.isLocalAuthBypass(sameHostDifferentSchemeReq), false)

  const crossSiteReq = makeReq('GET', '/dashboard/api/status', {
    origin: 'https://evil.example',
    'sec-fetch-site': 'cross-site',
  })
  assert.strictEqual(auth.isLocalAuthBypass(crossSiteReq), false)

  const res = makeRes()
  assert.strictEqual(auth.rejectCrossSiteRequest(crossSiteReq, res), true)
  assert.strictEqual(res.statusCode, 403)
  assert.strictEqual(res.headers['access-control-allow-origin'], undefined)
}

// Verifies Dashboard preview audio Blob URLs are allowed without relaxing script sources.
function testContentSecurityPolicyAllowsPreviewAudio() {
  const csp = standalone.CONTENT_SECURITY_POLICY
  assert.match(csp, /media-src[^;]*'self'[^;]*blob:[^;]*data:/)
  assert.doesNotMatch(csp, /script-src[^;]*blob:/)
  assert.doesNotMatch(csp, /script-src[^;]*data:/)
}

// Verifies resource status can include disk capacity and directory size details.
function testResourceDiskUsageShape() {
  // 隔离工作区体量，避免真实data扫描耗尽生产遍历预算后影响形状断言。
  const workspace = path.join(process.env.DONGXUELIAN_AI_DATA_DIR, 'disk-usage-fixture')
  fs.mkdirSync(path.join(workspace, 'data'), { recursive: true })
  fs.writeFileSync(path.join(workspace, 'data', 'sample.txt'), 'disk usage fixture')
  const resourceModule = require.resolve('../lib/routes/resource')
  const disk = JSON.parse(require('child_process').execFileSync(process.execPath,
    ['-e', 'process.stdout.write(JSON.stringify(require(' + JSON.stringify(resourceModule) + ').collectDiskUsage()))'], {
      encoding: 'utf8', timeout: 15000,
      env: { ...process.env, KOISHI_DIR: workspace, DONGXUELIAN_AI_DATA_DIR: path.join(workspace, 'data') },
    }))
  assert.strictEqual(disk.ok, true)
  assert.ok(Array.isArray(disk.entries))
  assert.ok(disk.entries.length > 0)
  for (const entry of disk.entries) {
    assert.strictEqual(typeof entry.name, 'string')
    assert.strictEqual(typeof entry.label, 'string')
    assert.strictEqual(typeof entry.path, 'string')
    assert.strictEqual(typeof entry.sizeBytes, 'number')
    assert.strictEqual(typeof entry.sizeMb, 'number')
  }
  if (disk.filesystem) {
    assert.strictEqual(typeof disk.filesystem.totalMb, 'number')
    assert.strictEqual(typeof disk.filesystem.availableMb, 'number')
    assert.strictEqual(typeof disk.filesystem.usedPercent, 'number')
  }
}

// Verifies memory history only requires the normal Dashboard access token.
function testResourceMemoryHistoryRequiresAccessOnly() {
  const req = makeReq('GET', '/dashboard/api/resource/memory-history?range=1m', { authorization: 'Bearer ' + auth.createToken() })
  const res = makeRes()
  assert.strictEqual(router.dispatch(req, res, '/dashboard/api/resource/memory-history', new URL('http://127.0.0.1:5150/dashboard/api/resource/memory-history?range=1m')), true)
  assert.strictEqual(res.statusCode, 200)
  assert.strictEqual(parseJsonResponse(res).ok, true)
}

// Verifies memory history exposes used-memory fields while keeping available-memory fields.
function testResourceMemoryHistoryIncludesUsedMemory() {
  resetDataDir()
  const resourceRoutes = require('../lib/routes/resource')
  const systemRoot = path.join(process.env.DONGXUELIAN_AI_DATA_DIR, 'resource-system')
  fs.mkdirSync(systemRoot, { recursive: true })
  const now = new Date()
  const stamp = now.toISOString().slice(0, 10)
  const sample = {
    createdAt: now.toISOString(),
    event: 'process_metrics',
    memAvailableMb: 600,
    memTotalMb: 1000,
    rssMb: 42,
    source: 'unit-test',
  }
  fs.writeFileSync(path.join(systemRoot, `process-metrics-${stamp}.jsonl`), JSON.stringify(sample) + '\n', 'utf8')

  const { loadManagementModule } = require('koishi-plugin-dongxuelian-ai/lib/public/management-runtime')
  const modules = { system: { RESOURCE_SYSTEM_ROOT: systemRoot }, files: loadManagementModule('resource.files') }
  const payload = resourceRoutes.collectMemoryHistory(modules, '1m')
  assert.strictEqual(payload.ok, true)
  assert.strictEqual(payload.pointCount, 1)
  assert.strictEqual(payload.points[0].memAvailableMb, 600)
  assert.strictEqual(payload.points[0].memUsedMb, 400)
  assert.strictEqual(payload.points[0].minUsedMb, 400)
  assert.strictEqual(payload.points[0].maxUsedMb, 400)

  // 大文件的短区间从末尾读取，长区间均匀采样，同一条记录不能重复聚合。
  const padding = ' '.repeat(17 * 1024 * 1024)
  fs.writeFileSync(path.join(systemRoot, `process-metrics-${stamp}.jsonl`), padding + '\n' + JSON.stringify(sample) + '\n')
  for (const range of ['1m', '12h']) {
    const sampled = resourceRoutes.collectMemoryHistory(modules, range)
    assert.strictEqual(sampled.pointCount, 1)
    assert.strictEqual(sampled.points[0].sampleCount, 1)
    assert.strictEqual(sampled.points[0].memUsedMb, 400)
  }
}

// 首页复用原有鉴权，只取仪表会用到的字段，待处理数按文件计数而不解析任务。
async function testHomeResourceSnapshot() {
  // 独立验证普通访问权限，不沿用前一项本地部署器的回环授权。
  process.env.GLOBAL_LOCAL_MODE = ''
  resetDataDir()
  const endpoint = '/dashboard/api/resource/status?view=home'
  assert.strictEqual((await dispatchJson('GET', endpoint)).statusCode, 401)
  const waiting = path.join(process.env.DONGXUELIAN_AI_DATA_DIR, 'resource-workers', 'tasks', 'pending', 'agent_task')
  fs.mkdirSync(waiting, { recursive: true })
  fs.writeFileSync(path.join(waiting, 'waiting.json'), 'not a task body')
  const res = await dispatchJson('GET', endpoint, undefined, { authorization: 'Bearer ' + auth.createToken() })
  assert.strictEqual(res.statusCode, 200)
  const data = parseJsonResponse(res)
  assert.deepStrictEqual(Object.keys(data).sort(),
    ['cpu', 'disk', 'memAvailableMb', 'memTotalMb', 'ok', 'queueLength', 'serverMode'])
  assert.strictEqual(data.queueLength, 1)
  assert.strictEqual(typeof data.cpu.sampledAt, 'number')
  assert.deepStrictEqual(Object.keys(data.disk), ['filesystem'])
  if (data.disk.filesystem) {
    assert.deepStrictEqual(Object.keys(data.disk.filesystem).sort(), ['availableMb', 'usedPercent'])
    assert.strictEqual(typeof data.disk.filesystem.usedPercent, 'number')
  }
}

// Verifies opening resource status never writes an extra Dashboard process-metrics sample.
async function testResourceStatusDoesNotWriteMemorySample() {
  resetDataDir()
  const res = await dispatchJson('GET', '/dashboard/api/resource/status', undefined, { authorization: 'Bearer ' + auth.createToken() })
  assert.strictEqual(res.statusCode, 200)
  const systemRoot = path.join(process.env.DONGXUELIAN_AI_DATA_DIR, 'resource-system')
  const metricsFiles = fs.existsSync(systemRoot)
    ? fs.readdirSync(systemRoot).filter(name => /^process-metrics-.*\.jsonl$/.test(name))
    : []
  assert.deepStrictEqual(metricsFiles, [])
}

// Verifies resource status surfaces server mode and activity flags from the shared runtime facts.
async function testResourceStatusIncludesServerModeFlags() {
  resetDataDir()
  const dataDir = process.env.DONGXUELIAN_AI_DATA_DIR
  const controlDir = path.join(dataDir, 'resource-control')
  fs.mkdirSync(controlDir, { recursive: true })
  fs.writeFileSync(path.join(controlDir, 'config.json'), JSON.stringify({
    serverMode: 'small',
    updatedAt: '2026-06-14T00:00:00.000Z',
  }, null, 2), 'utf8')

  const activityLease = require('../../koishi-plugin-dongxuelian-ai/lib/resource-scheduler/resource-activity-lease')
  const taskStore = require('../../koishi-plugin-dongxuelian-ai/lib/resource-workers/task-store')
  const releaseTool = activityLease.acquireResourceActivityLease('tool_active', {
    owner: 'dashboard-security-router-test',
    taskId: 'dashboard-resource-status-mode',
    ttlMs: 120000,
  })
  taskStore.writeWorkerHeartbeat('agent-worker', {
    kind: 'agent',
    step: 'tick',
    loopIterations: 3,
    lastClaimAttemptAt: '2026-06-16T00:00:00.000Z',
    lastTaskFinishedAt: '2026-06-16T00:01:00.000Z',
    currentTaskId: '',
    currentTaskStartedAt: '',
    parked: false,
    parkSleepMs: 0,
  })

  try {
    const res = await dispatchJson('GET', '/dashboard/api/resource/status', undefined, { authorization: 'Bearer ' + auth.createToken() })
    assert.strictEqual(res.statusCode, 200)
    const payload = parseJsonResponse(res)
    assert.strictEqual(payload.ok, true)
    assert.strictEqual(payload.serverMode, 'small')
    assert.strictEqual(payload.tool_active, true)
    assert.strictEqual(payload.render_active, false)
    assert.strictEqual(payload.background_allowed, false)
    assert.ok(typeof payload.mode === 'string')
    assert.ok(typeof payload.resourceState === 'string')
    assert.ok(Array.isArray(payload.workers))
    const worker = payload.workers.find(item => item && item.name === 'agent-worker')
    assert.ok(worker)
    assert.strictEqual(worker.loopIterations, 3)
    assert.strictEqual(worker.lastClaimAttemptAt, '2026-06-16T00:00:00.000Z')
    assert.strictEqual(worker.lastTaskFinishedAt, '2026-06-16T00:01:00.000Z')
    assert.strictEqual(worker.currentTaskId, '')
    assert.strictEqual(worker.parked, false)
  } finally {
    releaseTool('resource-status-test-finally')
  }
}

// 校验任务摘要只公开已知视频 BV 号，不把上下文、网址或其他任务载荷带回列表。
function testResourceTaskSummaryWhitelist() {
  const { sanitizeTask } = require('../lib/routes/resource')
  const task = {
    id: 'video-1', kind: 'external_video_download', status: 'pending',
    payload: { bvId: 'BV1xx411c7mD', p1Url: 'https://example.com/private', prompt: 'private context', cookie: 'secret' },
    requeueReason: 'resource_busy', retryAfter: '2026-10-05T12:00:00.000Z',
  }
  const summary = sanitizeTask(task)
  assert.deepStrictEqual(summary.displaySummary, { bvId: 'BV1xx411c7mD' })
  assert.strictEqual(summary.requeueReason, 'resource_busy')
  assert.strictEqual(summary.retryAfter, task.retryAfter)
  assert.strictEqual(Object.prototype.hasOwnProperty.call(summary, 'payload'), false)
  assert.doesNotMatch(JSON.stringify(summary), /private context|https:\/\/example|secret/)
  assert.deepStrictEqual(sanitizeTask({ ...task, payload: { bvId: 'BV1xx411c7mD<script>' } }).displaySummary, { bvId: '' })
  assert.deepStrictEqual(sanitizeTask({ ...task, kind: 'agent_task' }).displaySummary, { bvId: '' })
}

// 通过真实路由验证取消冲突、状态变化和缺失记录均有可读原因，正常任务仍可取消。
async function testResourceCancelReportsSpecificFailure() {
  resetDataDir()
  const store = require('../../koishi-plugin-dongxuelian-ai/lib/resource-workers/task-store')
  const input = { kind: 'external_video_download', source: 'router-test', channelKey: 'cancel-test', payload: {} }
  const old = store.submitResourceTask({ ...input, id: 'cancel-conflict' })
  store.failTask(old, 'preserved failure')
  store.submitResourceTask({ ...input, id: old.id })
  const conflict = await dispatchJson('POST', '/dashboard/api/resource/cancel', { taskId: old.id }, adminHeaders())
  assert.strictEqual(conflict.statusCode, 409)
  assert.strictEqual(parseJsonResponse(conflict).code, 'TASK_ID_CONFLICT')
  assert.match(parseJsonResponse(conflict).message, /任务 ID.*重复/)
  assert.strictEqual(store.getResourceTaskById(old.id).error, 'preserved failure')

  const missing = await dispatchJson('POST', '/dashboard/api/resource/cancel', { taskId: 'not-present' }, adminHeaders())
  assert.strictEqual(missing.statusCode, 404)
  assert.strictEqual(parseJsonResponse(missing).code, 'TASK_NOT_FOUND')
  const completed = store.completeTask(store.submitResourceTask({ ...input, id: 'cancel-done' }), {})
  const terminal = await dispatchJson('POST', '/dashboard/api/resource/cancel', { taskId: completed.id }, adminHeaders())
  assert.strictEqual(terminal.statusCode, 409)
  assert.match(parseJsonResponse(terminal).message, /已完成/)
  const pending = store.submitResourceTask({ ...input, id: 'cancel-normal' })
  const success = await dispatchJson('POST', '/dashboard/api/resource/cancel', { taskId: pending.id }, adminHeaders())
  assert.strictEqual(success.statusCode, 200, success.body)
  assert.strictEqual(parseJsonResponse(success).ok, true)
  assert.strictEqual(store.getResourceTaskById(pending.id).status, 'cancelled')
}

// Verifies resource center read APIs require only normal access while writes stay admin-gated.
async function testResourceReadApisRequireAccessOnly() {
  process.env.GLOBAL_LOCAL_MODE = ''
  const headers = { authorization: 'Bearer ' + auth.createToken() }
  const readPaths = [
    '/dashboard/api/resource/mode',
    '/dashboard/api/resource/status',
    '/dashboard/api/resource/tasks',
    '/dashboard/api/resource/diagnostics',
    '/dashboard/api/resource/events',
    '/dashboard/api/resource/workers',
    '/dashboard/api/resource/media',
    '/dashboard/api/resource/precompute',
  ]
  for (const pathname of readPaths) {
    const res = await dispatchJson('GET', pathname, undefined, headers)
    assert.strictEqual(res.statusCode, 200, pathname)
  }

  const writeRes = await dispatchJson('POST', '/dashboard/api/resource/maintenance', { enabled: true }, headers)
  assert.strictEqual(writeRes.statusCode, 403)
  assert.strictEqual(parseJsonResponse(writeRes).code, 'ADMIN_REQUIRED')

  const modeWriteRes = await dispatchJson('POST', '/dashboard/api/resource/mode', { serverMode: 'small' }, headers)
  assert.strictEqual(modeWriteRes.statusCode, 403)
  assert.strictEqual(parseJsonResponse(modeWriteRes).code, 'ADMIN_REQUIRED')
}

// 在真实目录和已鉴权路由计量读取，同时核对其他进程迁移后的视图。
async function testResourceDiagnosticReadCounts() {
  resetDataDir()
  const aiLib = '../../koishi-plugin-dongxuelian-ai/lib'
  const store = require(aiLib + '/resource-workers/task-store')
  const { TASKS_ROOT, getTaskFile } = require(aiLib + '/resource-workers/task-paths')
  const media = require(aiLib + '/media/backpressure/media-queue')
  const headers = { authorization: 'Bearer ' + auth.createToken() }
  const base = '/dashboard/api/resource'
  const stamp = '2026-08-30T12:00:00.000Z'
  const fixtureError = 'unavailable api_key=fixture-value-to-hide'
  store.ensureTaskDirs()
  media.ensureMediaDirs()

  const olderStamp = '2026-08-30T11:00:00.000Z'
  for (let index = 0; index < 2000; index++) {
    const id = `history-${String(index).padStart(4, '0')}`
    const kind = index < 1820 ? 'dashboard_agent' : 'old_kind'
    const status = index < 1500 ? 'done' : 'failed'
    const task = {
      id, kind, status, source: 'fixture', channelKey: '', userId: '', priority: 50,
      createdAt: olderStamp, updatedAt: olderStamp, expiresAt: '', timeoutMs: 1000,
      payload: { content: 'fixture payload ' + 'x'.repeat(2000) }, notify: {}, error: fixtureError,
    }
    fs.writeFileSync(getTaskFile(status, kind, id), JSON.stringify(task))
  }

  const longId = 'media-' + 'q'.repeat(158)
  for (const [directory, count] of [['dropped', 300], ['done', 1200]]) {
    for (let index = 0; index < count; index++) {
      const id = directory === 'dropped' && index === 299 ? longId : `${directory}-${index}`
      const kind = index === 0 ? 'media_image_analysis' : 'media_file_analysis'
      const task = { id, kind, status: directory, channelKey: '', messageId: 'fixture', urlHash: '', url: '',
        fileId: null, createdAt: stamp, finishedAt: stamp, expiresAt: '', priority: 50, payload: {},
        error: fixtureError, finishReason: index === 1 ? 'queue_limit' : 'processing_failed',
        result: index === 0 ? { mode: 'image_cache' } : undefined }
      fs.writeFileSync(path.join(media.MEDIA_ROOT, directory, id.slice(0, 160) + '.json'), JSON.stringify(task))
    }
  }

  const originals = { sync: fs.readFileSync, async: fs.promises.readFile }
  const reads = []
  // 只计资源和媒体任务正文，文件属性查验和其他状态读不计。
  function recordRead(file) {
    if (typeof file === 'string' && file.endsWith('.json') && (file.startsWith(TASKS_ROOT + path.sep)
      || ['done', 'dropped'].some(dir => file.startsWith(path.join(media.MEDIA_ROOT, dir) + path.sep)))) reads.push(file)
  }
  fs.readFileSync = function countSync(file, ...args) {
    recordRead(file)
    return originals.sync.call(this, file, ...args)
  }
  fs.promises.readFile = function countAsync(file, ...args) {
    recordRead(file)
    return originals.async.call(this, file, ...args)
  }
  // 通过原路由读取结果，并按请求检查实际的正文文件。
  async function request(route, expectedStatus, expectedReads) {
    reads.length = 0
    const res = await dispatchJson('GET', base + route, undefined, headers)
    assert.strictEqual(res.statusCode, expectedStatus, res.body)
    if (typeof expectedReads === 'number') assert.strictEqual(reads.length, expectedReads, route)
    else assert.deepStrictEqual(reads, expectedReads, route)
    return parseJsonResponse(res)
  }
  // 以独立进程执行真实文件替换、移动和删除。
  function changeFiles(script, ...paths) {
    execFileSync(process.execPath, ['-e', 'const fs = require("node:fs"); const args = process.argv.slice(1); ' + script, ...paths])
  }
  try {
    const targetId = 'history-1999'
    const target = getTaskFile('failed', 'old_kind', targetId)
    const unknown = '/diagnostics/detail?id=unknown:' + targetId
    const mediaRoute = '/diagnostics/detail?id=media:' + longId
    const mediaFile = path.join(media.MEDIA_ROOT, 'dropped', longId.slice(0, 160) + '.json')
    const cold = await request(unknown, 200, [target])
    assert.strictEqual(cold.item.taskId, targetId)
    assert(cold.error.includes('[redacted]'))
    assert(!JSON.stringify(cold).includes('fixture payload'))
    assert(!JSON.stringify(cold).includes('fixture-value-to-hide'))
    const mediaDetail = await request(mediaRoute, 200, [mediaFile])
    assert.strictEqual(mediaDetail.item.taskId, longId)
    await request('/diagnostics/detail?id=unknown:missing', 404, 0)
    await request('/diagnostics/detail?id=unknown:..%2Fdo-not-read', 404, 0)
    await request('/diagnostics/detail?id=unknown:history-1999%0A', 404, 0)
    const first = await request('/diagnostics', 200, 2300)
    assert.deepStrictEqual(first.counts, { all: 480, unknown: 180, media: 300 })
    assert.strictEqual(first.items.length, 120)
    const second = await request('/diagnostics?cursor=' + first.nextCursor, 200, 0)
    assert.strictEqual(new Set([...first.items, ...second.items].map(item => item.recordId)).size, 240)
    assert.strictEqual((await request('/diagnostics?group=media&reason=queue_limit', 200, 0)).total, 1)
    const firstStatus = await request('/status', 200, 1200)
    assert.strictEqual(firstStatus.media.doneCount, 1200)
    assert.strictEqual(firstStatus.media.queues.imageCache.doneCount, 1)
    assert.strictEqual(firstStatus.media.droppedCount, 300)
    assert.strictEqual(firstStatus.media.lastQueueLimitAt, stamp)
    assert.deepStrictEqual((await request('/status', 200, 0)).media, firstStatus.media)
    await request('/media', 200, 0)

    // 同次冷刷新共用正文读取，并覆盖损坏、超限及有效的旧文件编号。
    const legacyFile = getTaskFile('failed', 'old_kind', 'legacy-file-name')
    const invalid = getTaskFile('failed', 'old_kind', 'invalid')
    const oversized = path.join(media.MEDIA_ROOT, 'dropped', 'oversized.json')
    const validTask = JSON.parse(originals.sync(target, 'utf8'))
    const vanishing = getTaskFile('failed', 'old_kind', 'vanishing')
    fs.writeFileSync(vanishing, JSON.stringify({ ...validTask, id: 'vanishing' }))
    const countAsync = fs.promises.readFile
    fs.promises.readFile = function removeDuringRead(file, ...args) {
      if (file === vanishing) fs.unlinkSync(file)
      return countAsync.call(this, file, ...args)
    }
    try {
      assert.strictEqual((await request('/diagnostics', 200, [vanishing])).counts.unknown, 180)
      await request('/diagnostics/detail?id=unknown:vanishing', 404, 0)
    } finally {
      fs.promises.readFile = countAsync
    }
    fs.writeFileSync(legacyFile, JSON.stringify({ ...validTask, id: 'legacy-body-id' }))
    fs.writeFileSync(invalid, '{invalid')
    fs.writeFileSync(oversized, Buffer.alloc(2 * 1024 * 1024 + 1))
    reads.length = 0
    const simultaneous = await Promise.all([
      dispatchJson('GET', base + '/diagnostics', undefined, headers),
      dispatchJson('GET', base + '/diagnostics?group=unknown', undefined, headers),
    ])
    assert.deepStrictEqual(simultaneous.map(res => res.statusCode), [200, 200])
    assert.deepStrictEqual([...reads].sort(), [legacyFile, invalid].sort())
    assert.strictEqual(parseJsonResponse(simultaneous[1]).total, 181)
    await request('/diagnostics/detail?id=unknown:legacy-body-id', 200, [legacyFile])
    await request('/diagnostics/detail?id=unknown:legacy-file-name', 404, [legacyFile])

    const newer = getTaskFile('done', 'dashboard_agent', targetId)
    const archiveFile = path.join(media.MEDIA_ROOT, 'archive', path.basename(mediaFile))
    changeFiles(`
      const [target, newer, media, archived] = args
      const task = JSON.parse(fs.readFileSync(target, 'utf8'))
      fs.writeFileSync(newer + '.tmp', JSON.stringify({ ...task, kind: 'dashboard_agent', status: 'done', updatedAt: '2026-08-30T13:00:00Z', step: 'newest' }))
      fs.renameSync(newer + '.tmp', newer)
      fs.renameSync(media, archived)
    `, target, newer, mediaFile, archiveFile)
    assert.strictEqual((await request('/diagnostics', 200, [newer])).counts.media, 299)
    const duplicate = await request(unknown, 200, [newer, target])
    assert.strictEqual(duplicate.item.status, 'failed')
    assert.strictEqual(duplicate.diagnostics.step, 'newest')
    await request(mediaRoute, 404, 0)

    const moved = getTaskFile('cancelled', 'old_kind', targetId)
    changeFiles(`
      const [target, moved, newer, legacy] = args
      fs.renameSync(target, moved)
      const task = JSON.parse(fs.readFileSync(moved, 'utf8'))
      fs.writeFileSync(moved + '.tmp', JSON.stringify({ ...task, status: 'cancelled', error: 'changed' }))
      fs.renameSync(moved + '.tmp', moved)
      fs.unlinkSync(newer)
      fs.unlinkSync(legacy)
    `, target, moved, newer, legacyFile)
    assert.strictEqual((await request('/diagnostics', 200, [moved])).counts.unknown, 180)
    const afterMove = await request(unknown, 200, [moved])
    assert.strictEqual(afterMove.item.status, 'cancelled')
    assert.strictEqual(afterMove.error, 'changed')
    await request('/diagnostics/detail?id=unknown:legacy-body-id', 404, 0)
    assert.strictEqual((await request('/status', 200, 0)).media.droppedCount, 299)
  } finally {
    fs.readFileSync = originals.sync
    fs.promises.readFile = originals.async
  }
}

// 验证切换、协议确认、QQ 接入和桌面票据均拒绝只有访问令牌的请求。
async function testProtocolApisRequireAdmin() {
  process.env.GLOBAL_LOCAL_MODE = ''
  const headers = { authorization: 'Bearer ' + auth.createToken() }
  for (const [method, pathname] of [
    ['POST', '/dashboard/api/protocol/switch'],
    ['GET', '/dashboard/api/protocol/sl/login'],
    ['POST', '/dashboard/api/protocol/sl/consent'],
    ['POST', '/dashboard/api/protocol/sl/connect'],
    ['POST', '/dashboard/api/protocol/sl/desktop'],
  ]) {
    const result = await dispatchJson(method, pathname, { provider: 'sl' }, headers)
    assert.strictEqual(result.statusCode, 403)
    assert.strictEqual(parseJsonResponse(result).code, 'ADMIN_REQUIRED')
  }
}

// Verifies resource mode updates require admin and round-trip through mode + status endpoints.
async function testResourceModeRoundTripRequiresAdminAndUpdatesStatus() {
  resetDataDir()
  const headers = { authorization: 'Bearer ' + auth.createToken() }
  const rejected = await dispatchJson('POST', '/dashboard/api/resource/mode', { serverMode: 'small' }, headers)
  assert.strictEqual(rejected.statusCode, 403)
  assert.strictEqual(parseJsonResponse(rejected).code, 'ADMIN_REQUIRED')

  const writeRes = await dispatchJson('POST', '/dashboard/api/resource/mode', { serverMode: 'small' }, adminHeaders())
  assert.strictEqual(writeRes.statusCode, 200)
  const writeBody = parseJsonResponse(writeRes)
  assert.strictEqual(writeBody.ok, true)
  assert.strictEqual(writeBody.serverMode, 'small')

  const modeReq = makeReq('GET', '/dashboard/api/resource/mode', headers)
  const modeRes = makeRes()
  assert.strictEqual(router.dispatch(modeReq, modeRes, '/dashboard/api/resource/mode', new URL('http://127.0.0.1:5150/dashboard/api/resource/mode')), true)
  assert.strictEqual(modeRes.statusCode, 200)
  const modeBody = parseJsonResponse(modeRes)
  assert.strictEqual(modeBody.ok, true)
  assert.strictEqual(modeBody.serverMode, 'small')
  assert.strictEqual(modeBody.serverModeSource, 'resource-control/config.json')

  const statusRes = await dispatchJson('GET', '/dashboard/api/resource/status', undefined, headers)
  assert.strictEqual(statusRes.statusCode, 200)
  const statusBody = parseJsonResponse(statusRes)
  assert.strictEqual(statusBody.ok, true)
  assert.strictEqual(statusBody.serverMode, 'small')
  assert.strictEqual(statusBody.serverModeSource, 'resource-control/config.json')
}

// Verifies custom providers are validated before being persisted.
async function testCustomProviderValidationRejectsUnsafeInput() {
  resetDataDir()
  const headers = adminHeaders()
  const invalidKey = await dispatchJson('PUT', '/dashboard/api/providers/custom', [{
    id: 'openai-official',
    name: 'OpenAI',
    baseURL: 'https://api.openai.com/v1',
    keyFile: '../secret-key.txt',
    models: [{ id: 'gpt-4o', vision: true }],
  }], headers)
  assert.strictEqual(invalidKey.statusCode, 400)

  const invalidUrl = await dispatchJson('PUT', '/dashboard/api/providers/custom', [{
    id: 'openai-official',
    name: 'OpenAI',
    baseURL: 'file:///etc/passwd',
    keyFile: 'ai-openai-official-key.txt',
    models: [{ id: 'gpt-4o', vision: true }],
  }], headers)
  assert.strictEqual(invalidUrl.statusCode, 400)
}

// Verifies API keys include custom provider key files after saving provider metadata.
async function testKeysIncludeCustomProviders() {
  resetDataDir()
  const headers = adminHeaders()
  const saveProvider = await dispatchJson('PUT', '/dashboard/api/providers/custom', [{
    id: 'openai-official',
    name: 'OpenAI 官方',
    baseURL: 'https://api.openai.com/v1',
    keyFile: 'ai-openai-official-key.txt',
    models: [{ id: 'gpt-4o', name: 'GPT-4o', vision: true }],
  }], headers)
  assert.strictEqual(saveProvider.statusCode, 200)

  const saveKey = await dispatchJson('PUT', '/dashboard/api/keys', { file: 'ai-openai-official-key.txt', value: 'sk-test-openai' }, headers)
  assert.strictEqual(saveKey.statusCode, 200)

  const req = makeReq('GET', '/dashboard/api/keys', headers)
  const res = makeRes()
  assert.strictEqual(router.dispatch(req, res, '/dashboard/api/keys', new URL('http://127.0.0.1/dashboard/api/keys')), true)
  assert.strictEqual(res.statusCode, 200)
  const keys = parseJsonResponse(res)
  const custom = keys.find(item => item.providerId === 'openai-official')
  assert.ok(custom)
  assert.strictEqual(custom.source, 'custom')
  assert.strictEqual(custom.file, 'ai-openai-official-key.txt')
  assert.strictEqual(custom.exists, true)
  assert.strictEqual(custom.prefix, 'sk-test-****')
}

// Verifies malformed, unknown, and path-shaped fallback steps return 400 without changing storage.
async function testFallbackValidationIsStrictAndAtomic() {
  resetDataDir()
  const fallbackFile = path.join(process.env.DONGXUELIAN_AI_DATA_DIR, 'ai-fallback-chains.json')
  const original = '{"chat":[],"vision":[],"lightweight":[]}'
  fs.writeFileSync(fallbackFile, original, 'utf8')
  const invalidChains = [
    { chat: 'not-an-array', vision: [], lightweight: [] },
    { chat: [{ provider: 'missing-provider', model: 'model' }], vision: [], lightweight: [] },
    { chat: [{ provider: 'deepseek', model: 'missing-model' }], vision: [], lightweight: [] },
    { chat: [{ provider: 'deepseek', model: 'deepseek-chat', keyFile: '../secret-key.txt' }], vision: [], lightweight: [] },
  ]
  for (const chains of invalidChains) {
    const res = await dispatchJson('PUT', '/dashboard/api/fallback', { chains }, adminHeaders())
    assert.strictEqual(res.statusCode, 400)
    assert.strictEqual(fs.readFileSync(fallbackFile, 'utf8'), original)
  }

  const accepted = await dispatchJson('PUT', '/dashboard/api/fallback', { chains: { chat: [], vision: [], lightweight: [] } }, adminHeaders())
  assert.strictEqual(accepted.statusCode, 200)
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(fallbackFile, 'utf8')), { chat: [], vision: [], lightweight: [] })
}

// Verifies Cookie uploads reject malformed input before disk and atomically publish mode-600 files to the shared runtime path.
async function testBilibiliCookieUploadValidationAndAtomicWrite() {
  resetDataDir()
  const previousOverride = process.env.BILI_COOKIES_FILE
  delete process.env.BILI_COOKIES_FILE
  try {
    const target = path.join(process.env.DONGXUELIAN_AI_DATA_DIR, 'bilibili-cookies.txt')
    const oldContent = Buffer.from('# Netscape HTTP Cookie File\n.example.com\tTRUE\t/\tFALSE\t0\told\tvalue\n')
    fs.writeFileSync(target, oldContent)
    const oldHash = crypto.createHash('sha256').update(oldContent).digest('hex')

    const invalidBase64 = await dispatchJson('POST', '/dashboard/api/deploy/upload', { name: 'bilibili-cookies.txt', data: '!!!!' }, adminHeaders())
    assert.strictEqual(invalidBase64.statusCode, 400)
    assert.strictEqual(parseJsonResponse(invalidBase64).code, 'invalid_base64')
    assert.strictEqual(crypto.createHash('sha256').update(fs.readFileSync(target)).digest('hex'), oldHash)

    const invalidCookie = Buffer.from('not a Netscape file\n').toString('base64')
    const invalidStructure = await dispatchJson('POST', '/dashboard/api/deploy/upload', { name: 'bilibili-cookies.txt', data: invalidCookie }, adminHeaders())
    assert.strictEqual(invalidStructure.statusCode, 400)
    assert.strictEqual(parseJsonResponse(invalidStructure).code, 'missing_header')
    assert.strictEqual(crypto.createHash('sha256').update(fs.readFileSync(target)).digest('hex'), oldHash)

    const validContent = Buffer.from('# Netscape HTTP Cookie File\n#HttpOnly_.bilibili.com\tTRUE\t/\tFALSE\t0\tSESSDATA\ttest-value\n')
    const success = await dispatchJson('POST', '/dashboard/api/deploy/upload', { name: 'bilibili-cookies.txt', data: validContent.toString('base64') }, adminHeaders())
    const successBody = parseJsonResponse(success)
    assert.strictEqual(success.statusCode, 200)
    assert.strictEqual(successBody.ok, true)
    assert.strictEqual(successBody.message, '已安全保存到当前主控制台机器；与视频插件共享同一数据目录时立即生效，远程代码发布不会携带此文件')
    assert.strictEqual(successBody.path, path.resolve(target))
    assert.strictEqual(successBody.recordCount, 1)
    assert.deepStrictEqual(fs.readFileSync(target), validContent)
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(target).mode & 0o777, 0o600)

    const oversized = Buffer.alloc(1024 * 1024 + 1, 1).toString('base64')
    const oversizedResponse = await dispatchJson('POST', '/dashboard/api/deploy/upload', { name: 'bilibili-cookies.txt', data: oversized }, adminHeaders())
    assert.strictEqual(oversizedResponse.statusCode, 413)
    assert.strictEqual(parseJsonResponse(oversizedResponse).code, 'file_too_large')
    assert.deepStrictEqual(fs.readFileSync(target), validContent)
  } finally {
    if (previousOverride === undefined) delete process.env.BILI_COOKIES_FILE
    else process.env.BILI_COOKIES_FILE = previousOverride
  }
}

// 管理员单日报诊断只返回白名单，零值、可读用量与旧版本未知状态均真实保留。
function testDailyReportAnalysisRoute() {
  resetDataDir()
  const store = require('../../koishi-plugin-dongxuelian-ai/lib/resource-workers/task-store')
  const paths = require('../../koishi-plugin-dongxuelian-ai/lib/resource-workers/task-paths')
  const analysis = require('../../koishi-plugin-dongxuelian-ai/lib/daily-precompute/report-analysis')
  const period = require('../../koishi-plugin-dongxuelian-ai/lib/daily-precompute/report-period').createReportPeriod(Date.parse('2026-10-02T03:30:00+08:00'))
  // GET路由在同步响应结束后可直接检查状态和JSON，无需伪造外部HTTP服务。
  const request = (id, headers = adminHeaders()) => {
    const pathname = '/dashboard/api/resource/report-analysis'
    const url = new URL('http://127.0.0.1:5150' + pathname + '?taskId=' + encodeURIComponent(id))
    const req = makeReq('GET', url.pathname + url.search, headers)
    const res = makeRes()
    assert.strictEqual(router.dispatch(req, res, pathname, url), true)
    return res
  }
  const pending = store.submitResourceTask({ id: 'report-progress', kind: 'daily_report', channelKey: 'fixture', payload: period })
  assert.strictEqual(request(pending.id, {}).statusCode, 401)
  assert.strictEqual(request(pending.id, { authorization: 'Bearer ' + auth.createToken() }).statusCode, 403)
  assert.strictEqual(request('../result').statusCode, 400)
  assert.strictEqual(request('.').statusCode, 400)
  assert.strictEqual(request('x'.repeat(161)).statusCode, 400)
  assert.strictEqual(request('missing').statusCode, 404)
  const other = store.submitResourceTask({ id: 'other-kind', kind: 'agent_task' })
  assert.strictEqual(request(other.id).statusCode, 404)
  assert.strictEqual(parseJsonResponse(request(pending.id)).state, 'not_started')
  assert.strictEqual(parseJsonResponse(request(pending.id)).reportPeriod.cutoffMs, period.cutoffMs)
  assert.strictEqual(parseJsonResponse(request(pending.id)).analysis, undefined)
  const meta = analysis.createReportAnalysisDiagnostics({ windowMessageCount: 4500, selectedMessageCount: 4000, sourceCompleteness: 'complete', reportPeriod: period })
  Object.assign(meta, { submittedMessageCount: 4000, summarizedMessageCount: 4000, topicInputMessageCount: 4000, omittedMessageCount: 0, unprocessedCount: 0,
    coverageRate: 100, analysisState: 'complete', requestCount: 2, reportCallCount: 2, usageReadableRequests: 1,
    tokenUsage: { promptTokens: 12, completionTokens: 3, totalTokens: 15 }, error: 'api_key=sk-test-secret F:\\private\\source.txt /root/private/source.json',
    body: 'CHAT_BODY_SENTINEL', payload: { secret: 'TASK_PAYLOAD_SENTINEL' }, stageDurationsMs: { basic: 0, secret: 'DURATION_SENTINEL' } })
  const resultDir = paths.getTaskResultDir(pending.id)
  fs.mkdirSync(resultDir, { recursive: true })
  fs.writeFileSync(path.join(resultDir, 'analysis-progress.json'), JSON.stringify({ analysisMeta: meta, messages: ['CHAT_BODY_SENTINEL'], api_key: 'OUTER_SECRET_SENTINEL' }))
  const active = parseJsonResponse(request(pending.id))
  assert.strictEqual(active.analysis.selectedMessageCount, 4000)
  assert.strictEqual(active.analysis.excludedByLimitCount, 500)
  assert.strictEqual(active.analysis.omittedMessageCount, 0)
  assert.strictEqual(active.analysis.stageDurationsMs.basic, 0)
  assert.strictEqual(active.analysis.coverageRate, 100)
  assert.deepStrictEqual(active.analysis.tokenUsage, { promptTokens: 12, completionTokens: 3, totalTokens: 15 })
  assert(!JSON.stringify(active).includes('SENTINEL'))
  assert(!JSON.stringify(active).includes('sk-test-secret'))
  assert(!JSON.stringify(active).includes('private'))
  assert(active.analysis.error.includes('[内部路径]'))
  const completed = store.completeTask(pending, { analysisMeta: meta, text: 'CHAT_BODY_SENTINEL', mode: 'text' })
  const saved = JSON.parse(fs.readFileSync(path.join(resultDir, 'result.json')))
  assert.deepStrictEqual(saved.analysisMeta.tokenUsage, { promptTokens: 12, completionTokens: 3, totalTokens: 15 })
  const success = parseJsonResponse(request(completed.id))
  assert.strictEqual(success.analysis.analysisState, 'complete')
  assert(!JSON.stringify(success).includes('CHAT_BODY_SENTINEL'))
  const failureTask = store.submitResourceTask({ id: 'report-timeout', kind: 'daily_report', channelKey: 'fixture', payload: period })
  store.failTask(failureTask, new analysis.ReportAnalysisError('总时限耗尽', 'total_timeout', 'runtime', meta))
  const failed = parseJsonResponse(request(failureTask.id))
  assert.strictEqual(failed.taskStatus, 'failed')
  assert.strictEqual(failed.analysis.analysisState, 'total_timeout')
  assert.strictEqual(failed.analysis.failureKind, 'total_timeout')
  const old = store.completeTask(store.submitResourceTask({ id: 'old-report', kind: 'daily_report' }), { text: 'old text' })
  assert.strictEqual(parseJsonResponse(request(old.id)).state, 'legacy_unknown')
  assert.strictEqual(parseJsonResponse(request(old.id)).analysis, undefined)
  const empty = analysis.createReportAnalysisDiagnostics({ windowMessageCount: 0, selectedMessageCount: 0, sourceCompleteness: 'legacy_unknown' })
  const emptyTask = store.completeTask(store.submitResourceTask({ id: 'empty-report', kind: 'daily_report' }), { analysisMeta: empty })
  const noData = parseJsonResponse(request(emptyTask.id))
  assert.strictEqual(noData.analysis.selectedMessageCount, 0)
  assert.strictEqual(noData.analysis.coverageRate, null)
  const invalidFile = path.join(paths.getTaskResultDir(emptyTask.id), 'result.json')
  fs.writeFileSync(invalidFile, Buffer.alloc(1024 * 1024 + 1, 65))
  assert.strictEqual(request(emptyTask.id).statusCode, 422)
  fs.writeFileSync(invalidFile, '{broken}')
  assert.strictEqual(request(emptyTask.id).statusCode, 422)
  fs.writeFileSync(invalidFile, JSON.stringify({ analysisMeta: { ...empty, selectedMessageCount: -1 } }))
  assert.strictEqual(request(emptyTask.id).statusCode, 422)
}

// Runs all tests sequentially so rate-limit state remains deterministic.
async function run() {
  testRegexRouteObjectDispatch()
  testDuplicateRouteRegistration()
  await testManagementRoutes()
  testAdminVerifyRequiresAccessToken()
  testLegacyPasswordHashTokenRejected()
  testTokenRotationInvalidatesToken()
  await testResetPasswordAcceptsValidResetToken()
  await testLegacyAccessLoginUpgradesAndRemovesPlaintext()
  await testAdminVerifyRateLimit()
  testInitialCredentialsGenerated()
  testSessionSecretIgnoresEnvPinning()
  testLocalBypassRejectsCrossSite()
  testContentSecurityPolicyAllowsPreviewAudio()
  testResourceDiskUsageShape()
  testResourceMemoryHistoryRequiresAccessOnly()
  testResourceMemoryHistoryIncludesUsedMemory()
  await testHomeResourceSnapshot()
  await testResourceStatusDoesNotWriteMemorySample()
  await testResourceStatusIncludesServerModeFlags()
  testResourceTaskSummaryWhitelist()
  await testResourceCancelReportsSpecificFailure()
  await testResourceReadApisRequireAccessOnly()
  await testResourceDiagnosticReadCounts()
  await testProtocolApisRequireAdmin()
  testDailyReportAnalysisRoute()
  await testResourceModeRoundTripRequiresAdminAndUpdatesStatus()
  await testCustomProviderValidationRejectsUnsafeInput()
  await testKeysIncludeCustomProviders()
  await testFallbackValidationIsStrictAndAtomic()
  await testBilibiliCookieUploadValidationAndAtomicWrite()

  fs.rmSync(process.env.DONGXUELIAN_AI_DATA_DIR, { recursive: true, force: true })
  console.log('dashboard security/router tests passed')
}

run().catch((error) => {
  try { fs.rmSync(process.env.DONGXUELIAN_AI_DATA_DIR, { recursive: true, force: true }) } catch {}
  console.error(error)
  process.exit(1)
})
