'use strict'

const assert = require('assert')
const fs = require('fs')
const path = require('path')
const ts = require('typescript')

const FRONTEND_ROOT = path.resolve(__dirname, '..', 'frontend', 'src')
const BACKEND_ROOT = path.resolve(__dirname, '..', 'src', 'lib')

// Installs a temporary TypeScript loader for pure frontend model modules.
function installTypeScriptLoader() {
  const previous = require.extensions['.ts']
  require.extensions['.ts'] = (module, filename) => {
    const source = fs.readFileSync(filename, 'utf8')
    const output = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, resolveJsonModule: true },
      fileName: filename,
    }).outputText
    module._compile(output, filename)
  }
  return () => {
    if (previous) require.extensions['.ts'] = previous
    else delete require.extensions['.ts']
  }
}

// Loads one pure frontend service through the temporary TypeScript loader.
function loadService(name) {
  return require(path.join(FRONTEND_ROOT, 'services', `${name}.ts`))
}

// Loads one pure Dashboard backend module through the temporary TypeScript loader.
function loadBackendModule(name) {
  return require(path.join(BACKEND_ROOT, `${name}.ts`))
}

// Verifies deployment response normalization at the API boundary.
function testDeployModel(deploy) {
  const preview = deploy.normalizeUninstallPreview({
    deleteItems: [{ path: '/tmp/app', size: '42' }],
    warnings: [{ label: '保留数据' }],
  })
  assert.strictEqual(preview.deleteItems[0].key, '/tmp/app')
  assert.strictEqual(preview.deleteItems[0].size, 42)
  assert.strictEqual(preview.warnings[0].label, '保留数据')
}

// Verifies the shared four-capability model, immutable editing and eligible-model filtering.
function testAiModelApiModel(aiModel) {
  assert.deepStrictEqual([...aiModel.AI_CAPABILITY_IDS], ['text', 'vision', 'voice-asr', 'voice-tts'])
  assert.strictEqual(aiModel.isAiCapability('voice-tts'), true)
  assert.strictEqual(aiModel.isAiCapability('chat'), false)

  const priorities = {
    text: [{ provider: 'openai', model: 'gpt-4o' }],
    vision: [],
    'voice-asr': [],
    'voice-tts': [],
  }
  const cloned = aiModel.cloneCapabilityPriorities(priorities)
  cloned.text[0].model = 'edited-only'
  assert.strictEqual(priorities.text[0].model, 'gpt-4o')

  const config = {
    version: 1,
    capabilities: [...aiModel.AI_CAPABILITY_IDS],
    priorities,
    providers: {
      openai: {
        key: { configured: true, prefix: 'sk-ope****' },
        models: [
          { id: 'gpt-4o', name: 'GPT-4o', capabilities: ['text', 'vision'] },
          { id: 'gpt-4o-transcribe', name: 'Transcribe', capabilities: ['voice-asr'] },
        ],
      },
      anthropic: {
        key: { configured: false, prefix: '' },
        models: [{ id: 'claude-test', name: 'Claude Test', capabilities: ['text'] }],
      },
    },
  }
  assert.deepStrictEqual(aiModel.listAvailableCapabilityModels(config, 'vision'), [{ provider: 'openai', model: 'gpt-4o', name: 'GPT-4o' }])
  assert.deepStrictEqual(aiModel.listAvailableCapabilityModels(config, 'voice-asr'), [{ provider: 'openai', model: 'gpt-4o-transcribe', name: 'Transcribe' }])
  assert.strictEqual(aiModel.listAvailableCapabilityModels(config, 'voice-tts').length, 0)
  assert.strictEqual(aiModel.listAvailableCapabilityModels(config, 'text').some(item => item.provider === 'anthropic'), false)

  const appSource = fs.readFileSync(path.join(FRONTEND_ROOT, 'App.vue'), 'utf8')
  assert.match(appSource, /id: 'ai-model-api'/)
  assert.match(appSource, /value === 'config' \|\| value === 'keys'/)
  assert.doesNotMatch(appSource, /id: 'config'/)
  assert.doesNotMatch(appSource, /id: 'keys'/)
}

// 验证未检测与失败的区别、中文排错提示、保留配置后的真实状态，以及按四项能力计数。
function testCapabilityDetectionDisplay(display) {
  const capabilities = ['text', 'vision', 'voice-asr', 'voice-tts']
  const model = { id: 'opaque', name: '不透明模型', capabilities: ['text'] }
  assert.strictEqual(display.capabilityCheckDisplay(model, 'text', true).status, 'unverified')
  assert.match(display.capabilityCheckDisplay(model, 'text', false).reason, /内置能力目录/)
  assert.strictEqual(display.capabilityCheckDisplay(model, 'vision', false).status, 'unverified')
  const waiting = Object.fromEntries(capabilities.map(capability => [capability, { status: 'pending', reason: '等待接口能力检测' }]))
  model.capabilityChecks = waiting
  assert.strictEqual(display.capabilityCheckDisplay(model, 'text', true).label, '未检测')

  model.capabilityChecks = { ...waiting,
    text: { status: 'supported', reason: '接口请求及返回格式验证通过' },
    vision: { status: 'unsupported', reason: '接口检测 HTTP 404' },
    'voice-asr': { status: 'pending', reason: '接口检测 HTTP 429，请稍后重试' },
  }
  assert.strictEqual(display.capabilityCheckDisplay(model, 'text', true).label, '已确认')
  assert.strictEqual(display.capabilityCheckDisplay(model, 'vision', true).label, '检测失败')
  assert.match(display.capabilityCheckDisplay(model, 'vision', true).reason, /未找到接口或模型.*404.*\/v1/)
  assert.strictEqual(display.capabilityCheckDisplay(model, 'voice-asr', true).status, 'failed')
  const before = JSON.stringify(model)
  const summary = display.summarizeCapabilityChecks([model], true)
  assert.deepStrictEqual([summary.models, summary.total, summary.confirmed, summary.failed, summary.unverified], [1, 4, 1, 2, 1])
  assert.match(display.capabilitySummaryText(summary), /1 个模型，共 4 项能力：已确认 1 项，检测失败 2 项，未检测 1 项/)
  assert.strictEqual(JSON.stringify(model), before, 'display must not change saved capabilities or check results')

  const failedChecks = Object.fromEntries(capabilities.map(capability => [capability, { status: 'unsupported', reason: '接口检测 HTTP 404' }]))
  const failed = display.summarizeCapabilityChecks(Array.from({ length: 10 }, (_, id) => ({ ...model, id: String(id), capabilityChecks: failedChecks })), true)
  assert.deepStrictEqual([failed.total, failed.confirmed, failed.failed, failed.unverified], [40, 0, 40, 0])
  assert.strictEqual(failed.failureReasons.length, 1)
  assert.strictEqual(failed.failureReasons[0].count, 40)
  assert.deepStrictEqual(display.summarizeCapabilityChecks([], true), { models: 0, total: 0, confirmed: 0, failed: 0, unverified: 0, failureReasons: [] })

  // 已有运行能力仍保留，但本轮超时不能继续显示为检测已确认。
  model.capabilityChecks.text = { status: 'pending', reason: '能力检测超时，请重试' }
  assert.strictEqual(display.capabilityCheckDisplay(model, 'text', true).status, 'failed')
  assert.deepStrictEqual(model.capabilities, ['text'])
  const reasons = [
    ['接口检测 HTTP 400', /拒绝了检测参数/], ['接口检测 HTTP 401，请检查权限', /Key 验证失败/],
    ['接口检测 HTTP 403，请检查权限', /模型权限、账户余额/], ['接口检测 HTTP 405', /不接受检测请求/],
    ['接口检测 HTTP 415', /数据格式/], ['接口检测 HTTP 429，请稍后重试', /调用受到限制/],
    ['接口检测 HTTP 500', /供应商服务暂时异常/], ['接口检测 HTTP 502', /供应商服务暂时异常/],
    ['接口检测 HTTP 501', /尚未提供这个接口/], ['接口检测 HTTP 302', /请求地址发生跳转/],
    ['接口检测 HTTP 422', /供应商未接受本次检测/], ['能力检测超时，请重试', /未在检测时限内返回/],
    ['网络或返回格式异常，待重新检测', /未能连接供应商，或返回内容无法读取/],
    ['返回内容未能确认该能力', /内容不足以确认/], ['语音接口未返回音频数据', /没有返回声音数据/],
    ['返回内容未确认是音频', /无法识别为音频/], ['UNKNOWN_PRIVATE_ERROR', /没有取得可用结果/],
  ]
  for (const [reason, expected] of reasons) assert.match(display.capabilityFailureReason(reason), expected)
  assert(!display.capabilityFailureReason('UNKNOWN_PRIVATE_ERROR').includes('UNKNOWN_PRIVATE_ERROR'))
}

// 验证北京时间快捷区间、闰日、日历和长区间趋势分桶。
function testUsageRangeModel(model) {
  const now = Date.parse('2026-01-01T16:30:00.000Z')
  assert.strictEqual(model.todayUsageDate(now), '2026-01-02')
  const custom = { startDate: '2025-12-01', endDate: '2025-12-02' }
  assert.deepStrictEqual(model.resolveUsagePreset('today', custom, now), { startDate: '2026-01-02', endDate: '2026-01-02' })
  assert.deepStrictEqual(model.resolveUsagePreset('yesterday', custom, now), { startDate: '2026-01-01', endDate: '2026-01-01' })
  assert.deepStrictEqual(model.resolveUsagePreset('7d', custom, now), { startDate: '2025-12-27', endDate: '2026-01-02' })
  assert.deepStrictEqual(model.resolveUsagePreset('14d', custom, now), { startDate: '2025-12-20', endDate: '2026-01-02' })
  assert.deepStrictEqual(model.resolveUsagePreset('30d', custom, now), { startDate: '2025-12-04', endDate: '2026-01-02' })
  assert.strictEqual(model.resolveUsagePreset('all', custom, now), undefined)
  assert.deepStrictEqual(model.resolveUsagePreset('custom', custom, now), custom)
  assert.notStrictEqual(model.resolveUsagePreset('custom', custom, now), custom)
  assert.strictEqual(model.shiftUsageDate('2024-03-01', -1), '2024-02-29')
  assert.strictEqual(model.shiftUsageMonth('2026-01', -1), '2025-12')
  assert.strictEqual(model.validateUsageRange({ startDate: '2024-02-29', endDate: '2024-02-29' }), '')
  assert.ok(model.validateUsageRange({ startDate: '2026-02-29', endDate: '2026-03-01' }))
  assert.ok(model.validateUsageRange({ startDate: '2026-03-02', endDate: '2026-03-01' }))
  const calendar = model.usageCalendarDays('2024-02')
  assert.strictEqual(calendar.length, 42)
  assert.strictEqual(calendar[0], '2024-01-28')
  assert.ok(calendar.includes('2024-02-29'))
  const day = { date: '2026-01-02', total: 10, requests: 1, input: 7, output: 3, cacheCreation: 0, cacheRead: 2 }
  const trend = model.buildUsageTrend([day], { startDate: '2026-01-01', endDate: '2026-01-03' })
  assert.deepStrictEqual(trend.points.map(point => point.total), [0, 10, 0])
  const wide = model.buildUsageTrend([day], { startDate: '2000-01-01', endDate: '2099-12-31' })
  assert.ok(wide.points.length <= 366)
  assert.strictEqual(wide.points.reduce((sum, point) => sum + point.total, 0), 10)
}

// Verifies worker status classification against a deterministic resource snapshot.
function testResourceModel(resource, readability) {
  // 同时覆盖真实的后端积压判断与前端展示，避免网页维护第二套超时规则。
  const worker = {
    alive: true,
    kind: 'agent',
    heartbeatLagMs: 100,
    lastClaimAttemptAt: '2026-08-30T07:40:00.000Z',
  }
  const { workers } = readability.buildResourceReadability({
    workers: [worker],
    media: {},
    snapshot: { botMode: 'normal', resourceState: 'green', backgroundAllowed: true },
    tasks: [{ id: 'p1', kind: 'agent_task', status: 'pending' }],
    resolveTaskTimeoutMs: () => 10000,
    now: Date.parse('2026-08-30T08:00:00.000Z'),
  })
  assert.strictEqual(workers[0].backlogTotal, 1)
  assert.strictEqual(workers[0].workerHealthCode, 'stalled')
  const display = resource.workerDisplay(workers[0])
  assert.strictEqual(display.label, '任务积压，处理器长时间未推进')
  assert.strictEqual(display.level, 'danger')
  assert.strictEqual(display.backlogText, '待处理任务：1')
  assert.strictEqual(resource.memoryUsedValue({ memTotalMb: 4096, memAvailableMb: 1024 }), 3072)

  const modes = {
    normal: '正常',
    busy: '正在忙碌',
    report_silent: '日报生成中',
    critical: '资源紧张',
    maintenance: '维护中',
  }
  for (const [mode, label] of Object.entries(modes)) assert.strictEqual(resource.botModeDisplay(mode).label, label)
  assert.strictEqual(resource.resourceStateDisplay('green', 1024, 2048).label, '充足')
  assert.strictEqual(resource.resourceStateDisplay('yellow', 500, 2048).label, '注意')
  assert.strictEqual(resource.resourceStateDisplay('red', 200, 2048).label, '紧张')
  assert.strictEqual(resource.resourceStateDisplay('yellow', null, null).label, '资源数据暂不可用')
  assert.deepStrictEqual(
    resource.pauseReasonLabels(['maintenance', 'resource_critical', 'browser_active', 'daily_render_active']),
    ['维护模式', '资源不足', '浏览器自动操作占用', '日报图片生成占用'],
  )
  assert.strictEqual(resource.serverModeDisplay('small').label, '小内存策略')
  const taskStatuses = {
    pending: '排队中', claiming: '准备执行', running: '处理中', deferred: '暂缓处理',
    done: '已完成', failed: '失败', cancelled: '已取消',
  }
  for (const [status, label] of Object.entries(taskStatuses)) {
    assert.strictEqual(resource.taskStatusDisplay({ status }).label, label)
  }
  assert.strictEqual(resource.taskStatusDisplay({ status: 'deferred', error: 'available memory is below task min memory budget', requeueReason: 'resource_busy' }).detail, '等待可用内存恢复')
  assert.strictEqual(resource.taskStatusDisplay({ status: 'pending', requeueReason: 'resource_busy' }).detail, '等待其他任务释放资源')
  assert.strictEqual(resource.taskStatusDisplay({ status: 'running', step: 'video_prepare' }).detail, '准备视频')
  assert.strictEqual(resource.taskStatusDisplay({ status: 'done', notify: { status: 'pending' } }).label, '已完成')
  assert.strictEqual(resource.taskCategoryDisplay('external_video_download'), '视频下载')
  assert.strictEqual(resource.taskCategoryDisplay('unknown_kind'), '其他后台')
  assert.strictEqual(resource.taskContentDisplay({ kind: 'external_video_download', id: 'json_data_quot_prompt_secret' }), '下载 B 站视频')
  assert.strictEqual(resource.taskContentDisplay({ kind: 'external_video_download', displaySummary: { bvId: 'BV1xx411c7mD' } }), '下载 B 站视频 · BV1xx411c7mD')
  assert.strictEqual(resource.taskSourceDisplay({ channelKey: '1072587329', notify: { target: 'qq-group', channelKey: '1072587329' } }), '来源：群 1072587329')
  assert.strictEqual(resource.taskSourceDisplay({ notify: { target: 'qq-group', channelKey: '1072587329' } }, { 1072587329: '真实群名' }), '来源：群 1072587329 · 真实群名')
  assert.strictEqual(resource.taskSourceDisplay({ channelKey: '123', notify: { target: 'qq-private', channelKey: '123' } }), '来源：私聊 123')
  assert.strictEqual(resource.taskTimeDisplay('2026-10-05T11:44:36.984Z'), '10-05 19:44:36')
  assert.strictEqual(resource.taskTimeDisplay('2026-10-05T23:44:36.984Z', true), '2026-10-06 07:44:36（北京时间）')
  assert.strictEqual(resource.taskTimeDisplay('invalid'), '未记录')
  assert.match(resource.taskErrorDisplay('worker heartbeat stale: local-video-sender-main'), /误判为失联/)
  assert.match(resource.taskErrorDisplay('worker heartbeat stale: agent-worker'), /长时间未更新运行状态/)
  assert.match(resource.taskErrorDisplay('task_id_conflict'), /编号与历史记录重复/)
  assert.strictEqual(resource.resourceEventDisplay('media_task_done'), '媒体处理任务已完成')
  assert.strictEqual(resource.taskKindDisplay('media_image_cache'), '原图缓存任务')
  assert.strictEqual(resource.taskContentDisplay({ kind: 'media_image_cache' }), '下载并缓存原图')
  assert.strictEqual(resource.taskStepDisplay({ step: 'caching_image' }), '缓存图片原图')
  assert.strictEqual(resource.resourceEventDisplay('unknown_event'), '其他系统事件')
  assert.strictEqual(resource.resourceEventSourceDisplay('S1'), '资源检查')
  assert.strictEqual(resource.eventDetail({ event: 'admission_decided', reason: 'resource budget accepted' }), '资源满足要求，允许执行。')
  assert.strictEqual(resource.eventDetail({ event: 'media_task_done', createdAt: '2026-10-05T12:22:56.771Z' }), '')
  assert.strictEqual(resource.workerDisplay({ workerType: 'agent', workerHealthCode: 'stopped_idle', backlogTotal: 0 }).label, '已停止')
  assert.strictEqual(resource.workerDisplay({ workerType: 'media', workerHealthCode: 'idle', backlogTotal: 0 }).name, '媒体处理器')
  assert.strictEqual(resource.workerDisplay({ workerType: 'daily', workerHealthCode: 'working', runningCount: 1 }).name, '日报处理器')
  assert.strictEqual(
    resource.workerDisplay({ workerType: 'agent', workerHealthCode: 'running_unresponsive_backlog', backlogTotal: 1, runningCount: 1 }).label,
    '任务运行中，但处理器无响应；另有 1 项任务等待处理',
  )
  assert.strictEqual(resource.workerDisplay({ workerType: 'daily', workerHealthCode: 'claiming_idle', backlogTotal: 1 }).label, '处理器空闲')
  assert.strictEqual(resource.workerDisplay({ workerType: 'daily', workerHealthCode: 'task_timeout_idle', backlogTotal: 0 }).label, '处理器空闲，上一个任务超时')
  assert.strictEqual(resource.mediaQueueDisplay('image', { queueTotal: 96, queueLimit: 120, readyCount: 90, deferredCount: 6, runningCount: 1 }, 'near_limit').label, '接近上限')
  assert.strictEqual(resource.mediaQueueDisplay('imageCache', { queueTotal: 1, queueLimit: 120 }, 'queued').name, '原图缓存')
  assert.match(resource.mediaSummaryDisplay({ mediaRiskCode: 'at_limit', mediaRiskKinds: ['file', 'voice'] }).detail, /文件、语音/)
}

// Verifies backend health-code precedence, all worker states, pause reasons, and media risk ties.
function testResourceReadability(readability) {
  const now = Date.parse('2026-08-30T08:00:00.000Z')
  const base = {
    snapshot: { botMode: 'normal', resourceState: 'green', backgroundAllowed: true },
    media: {
      queues: {
        image: { queueTotal: 0, queueLimit: 120, readyCount: 0, deferredCount: 0, runningCount: 0 },
        file: { queueTotal: 48, queueLimit: 60, readyCount: 40, deferredCount: 8, runningCount: 0 },
        voice: { queueTotal: 80, queueLimit: 80, readyCount: 75, deferredCount: 5, runningCount: 1 },
      },
    },
    resolveTaskTimeoutMs: () => 10000,
    now,
  }
  const paused = readability.buildBackgroundPauseReasons({
    botMode: 'maintenance',
    resourceState: 'red',
    backgroundAllowed: false,
    toolActive: true,
    renderActive: true,
  })
  assert.deepStrictEqual(paused, ['maintenance', 'resource_critical', 'browser_active', 'daily_render_active'])

  const cases = [
    { expected: 'idle', worker: { name: 'agent-worker', kind: 'agent', alive: true, heartbeatAt: '2026-08-30T07:59:59.000Z' }, tasks: [] },
    { expected: 'working', worker: { name: 'agent-worker', kind: 'agent', alive: true, currentTaskId: 'r1', heartbeatAt: '2026-08-30T07:59:59.000Z' }, tasks: [{ id: 'r1', kind: 'agent_task', status: 'running', startedAt: '2026-08-30T07:59:55.000Z' }] },
    { expected: 'claiming_idle', expectedRunningCount: 0, worker: { name: 'agent-worker', kind: 'agent', alive: false }, tasks: [{ id: 'c1', kind: 'agent_task', status: 'claiming', claimedBy: 'agent-worker' }, { id: 'p1', kind: 'agent_task', status: 'pending' }] },
    { expected: 'running_unresponsive_backlog', worker: { name: 'agent-worker', kind: 'agent', alive: false, currentTaskId: 'r1' }, tasks: [{ id: 'p1', kind: 'agent_task', status: 'pending' }, { id: 'r1', kind: 'agent_task', status: 'running', startedAt: '2026-08-30T07:59:55.000Z' }] },
    { expected: 'running_unresponsive_backlog', worker: { name: 'daily-worker', kind: 'daily', alive: false, currentTaskId: 'r1' }, tasks: [{ id: 'p1', kind: 'daily_report', status: 'pending' }, { id: 'r1', kind: 'daily_report', status: 'running', startedAt: '2026-08-30T07:59:55.000Z' }] },
    { expected: 'task_timeout_idle', worker: { name: 'agent-worker', kind: 'agent', alive: false, currentTaskId: 'r1' }, tasks: [{ id: 'r1', kind: 'agent_task', status: 'running', startedAt: '2026-08-30T07:59:40.000Z' }] },
    { expected: 'paused_auto_resume', worker: { name: 'agent-worker', kind: 'agent', alive: true, parked: true, heartbeatAt: '2026-08-30T07:59:59.000Z' }, tasks: [] },
    { expected: 'stopped_idle', worker: { name: 'agent-worker', kind: 'agent', alive: false }, tasks: [] },
    { expected: 'stopped_backlog', worker: { name: 'agent-worker', kind: 'agent', alive: false }, tasks: [{ id: 'p1', kind: 'agent_task', status: 'pending' }] },
    { expected: 'stalled', worker: { name: 'agent-worker', kind: 'agent', alive: true, heartbeatAt: '2026-08-30T07:40:00.000Z' }, tasks: [{ id: 'p1', kind: 'agent_task', status: 'pending' }] },
    { expected: 'task_timeout', worker: { name: 'agent-worker', kind: 'agent', alive: false, currentTaskId: 'r1' }, tasks: [{ id: 'p1', kind: 'agent_task', status: 'pending' }, { id: 'r1', kind: 'agent_task', status: 'running', startedAt: '2026-08-30T07:59:40.000Z' }] },
  ]
  for (const testCase of cases) {
    const result = readability.buildResourceReadability({ ...base, workers: [testCase.worker], tasks: testCase.tasks })
    assert.strictEqual(result.workers[0].workerHealthCode, testCase.expected)
    if (testCase.expectedRunningCount !== undefined) assert.strictEqual(result.workers[0].runningCount, testCase.expectedRunningCount)
  }
  const mediaWithRunningBacklog = {
    queues: {
      image: { queueTotal: 2, queueLimit: 120, readyCount: 1, deferredCount: 0, runningCount: 1 },
      file: { queueTotal: 0, queueLimit: 60, readyCount: 0, deferredCount: 0, runningCount: 0 },
      voice: { queueTotal: 0, queueLimit: 80, readyCount: 0, deferredCount: 0, runningCount: 0 },
    },
  }
  const mediaWorker = readability.buildResourceReadability({ ...base, media: mediaWithRunningBacklog, workers: [{ name: 'media-worker', kind: 'media', alive: false }], tasks: [] }).workers[0]
  assert.strictEqual(mediaWorker.workerHealthCode, 'running_unresponsive_backlog')
  assert.strictEqual(mediaWorker.runningCount, 1)
  const mediaRisk = readability.buildMediaRisk(base.media)
  assert.deepStrictEqual(mediaRisk.mediaRiskByKind, { image: 'idle', imageCache: 'idle', file: 'near_limit', voice: 'at_limit' })
  assert.strictEqual(mediaRisk.mediaRiskCode, 'at_limit')
  assert.deepStrictEqual(mediaRisk.mediaRiskKinds, ['voice'])
  const cacheOnly = { queues: { imageCache: { queueTotal: 2, readyCount: 1, deferredCount: 1, runningCount: 0, queueLimit: 2 } } }
  const cacheWorker = readability.buildResourceReadability({ ...base, media: cacheOnly, workers: [{ name: 'media-worker', kind: 'media', alive: false }], tasks: [] }).workers[0]
  assert.strictEqual(cacheWorker.workerHealthCode, 'stopped_backlog')
  assert.strictEqual(cacheWorker.backlogTotal, 2)
  assert.deepStrictEqual(readability.buildMediaRisk(cacheOnly).mediaRiskKinds, ['imageCache'])
}

// Verifies fixed 120-record keyset pagination, stable ordering, filters, and lazy detail output.
function testResourceDiagnostics(diagnostics) {
  const resourceTasks = Array.from({ length: 245 }, (_, index) => ({
    id: `unknown-${String(index).padStart(3, '0')}`,
    kind: 'unknown_queue',
    status: 'failed',
    createdAt: '2026-08-30T08:00:00.000Z',
    updatedAt: '2026-08-30T08:00:00.000Z',
    error: index === 244 ? 'saved failure' : '',
  }))
  resourceTasks.push({ id: 'known-agent', kind: 'agent_task', status: 'pending', createdAt: '2026-08-30T09:00:00.000Z', updatedAt: '2026-08-30T09:00:00.000Z' })
  const mediaTasks = [
    { id: 'media-failed', kind: 'media_image_analysis', status: 'failed', createdAt: '2026-08-30T07:00:00.000Z', finishedAt: '2026-08-30T10:00:00.000Z', finishReason: 'processing_failed', error: 'media failure' },
  ]
  const source = { resourceTasks, mediaTasks, redactText: value => value }
  const first = diagnostics.buildResourceDiagnosticsPage(source)
  const second = diagnostics.buildResourceDiagnosticsPage(source, { cursor: first.nextCursor })
  const third = diagnostics.buildResourceDiagnosticsPage(source, { cursor: second.nextCursor })
  assert.strictEqual(first.items.length, 120)
  assert.strictEqual(second.items.length, 120)
  assert.strictEqual(third.items.length, 6)
  assert.strictEqual(third.hasMore, false)
  const ids = [...first.items, ...second.items, ...third.items].map(item => item.recordId)
  assert.strictEqual(new Set(ids).size, 246)
  assert.strictEqual(first.items[0].recordId, 'media:media-failed')
  assert.deepStrictEqual(first.counts, { all: 246, unknown: 245, media: 1 })
  assert.deepStrictEqual(diagnostics.buildResourceDiagnosticsPage(source, { cursor: 'invalid' }), first)
  assert.strictEqual(diagnostics.buildResourceDiagnosticsPage(source, { group: 'unknown', reason: 'processing_failed' }).total, 0)
  const mediaOnly = diagnostics.buildResourceDiagnosticsPage(source, { group: 'media', reason: 'processing_failed' })
  assert.strictEqual(mediaOnly.total, 1)
  const detail = diagnostics.buildResourceDiagnosticDetail(source, 'media:media-failed')
  assert.strictEqual(detail.error, 'media failure')
  assert.strictEqual(Object.prototype.hasOwnProperty.call(detail, 'payload'), false)

  const sharedId = 'same-id'
  const sourceCopies = {
    resourceTasks: [
      { id: sharedId, kind: 'dashboard_agent', status: 'done', updatedAt: '2026-08-30T12:00:00Z', step: 'finalize', error: 'private raw value' },
      { id: sharedId, kind: 'legacy_queue', status: 'failed', updatedAt: '2026-08-30T11:30:00Z' },
      { id: sharedId, kind: 'legacy_queue', status: 'running', updatedAt: '2026-08-30T11:30:00Z' },
    ],
    mediaTasks: [],
    redactText: value => value.replace('private raw value', '[redacted]'),
  }
  const duplicate = diagnostics.buildResourceDiagnosticDetail(sourceCopies, 'unknown:' + sharedId)
  assert.strictEqual(duplicate.item.status, 'failed')
  assert.strictEqual(duplicate.error, '[redacted]')
  assert.strictEqual(duplicate.diagnostics.step, 'finalize')
  assert.strictEqual(diagnostics.buildResourceDiagnosticsPage(sourceCopies).total, 1)

  const sameTime = resourceTasks[0].updatedAt
  const caseVariants = ['A', 'a', 'B', 'b'].map(letter => ({
    id: `case-${letter}`, kind: 'legacy_queue', updatedAt: sameTime,
  }))
  const mixed = { ...source, resourceTasks: [...resourceTasks.slice(0, 118), ...caseVariants] }
  const expected = [
    'media:media-failed',
    ...mixed.resourceTasks.map(task => `unknown:${task.id}`).sort((left, right) => right.localeCompare(left)),
  ]
  const actual = []
  let cursor = ''
  do {
    const page = diagnostics.buildResourceDiagnosticsPage(mixed, { cursor })
    actual.push(...page.items.map(item => item.recordId))
    cursor = page.nextCursor
    assert(actual.length <= expected.length)
  } while (cursor)
  assert.deepStrictEqual(actual, expected)
}

// Verifies persona diagnostics and cloned-voice normalization.
function testPersonaModel(persona) {
  const asset = persona.normalizeVoiceAsset({ id: 'voice-1', displayName: '莲莲', referencedBy: ['椿'], size: '1024' })
  assert.strictEqual(asset.id, 'voice-1')
  assert.strictEqual(asset.size, 1024)
  assert.match(persona.assetOptionLabel(asset), /使用：椿/)
  const diagnostics = persona.flattenPersonaDiagnostics([{
    type: 'persona',
    name: '椿',
    diagnostics: [
      { level: 'info', code: 'I1', message: 'ignored' },
      { level: 'warning', code: 'W1', field: 'lore', message: '缺少世界书' },
    ],
  }])
  assert.strictEqual(diagnostics.length, 1)
  assert.strictEqual(diagnostics[0].message, '缺少世界书')
}

// Runs all pure Dashboard frontend model tests.
function main() {
  const restore = installTypeScriptLoader()
  try {
    testDeployModel(loadService('deploy-model'))
    const participation = loadService('participation-model')
    assert.strictEqual(participation.isParticipationGroupId('123456'), true)
    for (const id of ['', '01', '-1', '1.2', '__proto__', '1'.repeat(21)]) assert.strictEqual(participation.isParticipationGroupId(id), false)
    assert.deepStrictEqual(participation.listParticipationGroups({ version: 1, privateEnabled: false, groups: { 10002: false, 10001: true }, abusiveGroups: { 10001: true, 10003: true } }), [{ id: '10001', enabled: true, abusiveEnabled: true }, { id: '10002', enabled: false, abusiveEnabled: false }, { id: '10003', enabled: false, abusiveEnabled: true }])
    // 私聊提取 JM 的账号边界必须与后端路由一致。
    const jmExtract = loadService('jm-extract-model')
    for (const id of ['100000001', '10000', '123456789012']) assert.strictEqual(jmExtract.isJmAccount(id), true)
    for (const id of ['', '1234', '01234', '1234567890123', '10001x', ' 10001', '__proto__']) assert.strictEqual(jmExtract.isJmAccount(id), false)
    testAiModelApiModel(loadService('ai-model-api-model'))
    testCapabilityDetectionDisplay(loadService('ai-capability-display'))
    testUsageRangeModel(loadService('usage-range-model'))
    const readability = loadBackendModule('resource-readability')
    testResourceModel(loadService('resource-model'), readability)
    testResourceReadability(readability)
    testResourceDiagnostics(loadBackendModule('resource-diagnostics'))
    testPersonaModel(loadService('persona-model'))
    console.log('Dashboard frontend model tests passed')
  } finally {
    restore()
  }
}

main()
