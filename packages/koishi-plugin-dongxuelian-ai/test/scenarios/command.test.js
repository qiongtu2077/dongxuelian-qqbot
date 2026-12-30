const fs = require('fs')
const path = require('path')
const { withScenario } = require('./_setup')
const { AI_ROOT } = require('../fake/file')
const { mockFetch } = require('../fake/fetch')
const { seedCapabilityConfig } = require('../helpers/ai-capability-fixture')
const { checkSentNonEmpty, checkNoLeak, checkNextCalled } = require('../helpers/assert')
const { readStatusResult } = require('../helpers/status-result')

// 为状态与探测场景提供稳定的空闲资源预算。
async function withGreenResourceSnapshot(fn) {
  const previousAvailable = process.env.RESOURCE_SCHEDULER_MEM_AVAILABLE_MB_OVERRIDE
  const previousTotal = process.env.RESOURCE_SCHEDULER_MEM_TOTAL_MB_OVERRIDE
  process.env.RESOURCE_SCHEDULER_MEM_AVAILABLE_MB_OVERRIDE = '1200'
  process.env.RESOURCE_SCHEDULER_MEM_TOTAL_MB_OVERRIDE = '1600'
  try {
    return await fn()
  } finally {
    if (previousAvailable === undefined) delete process.env.RESOURCE_SCHEDULER_MEM_AVAILABLE_MB_OVERRIDE
    else process.env.RESOURCE_SCHEDULER_MEM_AVAILABLE_MB_OVERRIDE = previousAvailable
    if (previousTotal === undefined) delete process.env.RESOURCE_SCHEDULER_MEM_TOTAL_MB_OVERRIDE
    else process.env.RESOURCE_SCHEDULER_MEM_TOTAL_MB_OVERRIDE = previousTotal
  }
}

// 验证命令经过真实中间件后的回复、权限和持久化行为。
async function run(t) {
  t.section('scenario: command middleware')

  // 旧模型指令和以“切换”开头的群聊消息都走普通消息路由。
  await withScenario({}, async ({ data, makeSession, run }) => {
    const modelFiles = ['ai-provider.txt', 'ai-model.txt', 'ai-base-url.txt', 'ai-capability-config.json']
    const originalSettings = modelFiles.map(file => data.readText(file))
    await withGreenResourceSnapshot(async () => {
      const accountQuestion = await run(makeSession({
        content: '切换账号吗',
        userId: '12345',
        author: { id: '12345', name: 'group-admin' },
        event: { sender: { role: 'admin' }, message: [] },
      }))
      checkNextCalled(t, 'scenario account switch question falls through as group chat', accountQuestion)
      t.check('scenario account switch question sends no model permission notice', accountQuestion.sent.length === 0, JSON.stringify(accountQuestion.sent))

      const oldCommand = await run(makeSession({ content: '切换deepseek-chat' }))
      checkNextCalled(t, 'scenario retired model switch falls through for bot admins', oldCommand)
      t.check('scenario retired model switch sends no command reply', oldCommand.sent.length === 0, JSON.stringify(oldCommand.sent))
    })
    for (const [index, file] of modelFiles.entries()) {
      t.checkEqual(`scenario QQ does not change ${file}`, data.readText(file), originalSettings[index])
    }
  })

  // 命令只剥离前缀，提交和保存的正文应包含所有分行。
  await withScenario({}, async ({ makeSession, run }) => {
    const multilineText = '第一行苹果\n第二行梨\n\n最后一行桃'
    await withGreenResourceSnapshot(async () => {
      const agentResult = await run(makeSession({ content: `莲莲 工具 ${multilineText}` }))
      const taskStore = require('../../lib/resource-workers/task-store')
      const agentTask = taskStore.listResourceTasks({ statuses: ['pending', 'deferred'], limit: 20 })
        .find(item => item.payload?.entry === 'qq-agent-command')
      t.check('scenario multiline explicit Agent command is queued', agentResult.sent.some(item => String(item).includes('Agent 已提交后台执行') || String(item).includes('Agent 已加入资源队列')), JSON.stringify(agentResult.sent))
      t.checkEqual('scenario explicit Agent command preserves complete multiline body', agentTask?.payload?.agentWorker?.engineInput?.userMessage, multilineText)
    })

    const config = require('../../lib/agent/config')
    const agentConfig = config.getAgentConfig()
    agentConfig.memory.enabled = true
    agentConfig.memory.adminOnly = false
    await config.saveAgentConfig(agentConfig)
    const memoryResult = await run(makeSession({ content: `莲莲记住 ${multilineText}` }))
    const memory = require('../../lib/agent/memory')
    const items = await memory.listMemory({ userId: '100000000' })
    t.check('scenario multiline memory command is handled', memoryResult.sent.some(item => String(item).startsWith('已记住：')), JSON.stringify(memoryResult.sent))
    t.checkEqual('scenario memory command persists complete multiline body', items[0]?.text, multilineText)
    const memorySearch = await run(makeSession({ content: '莲莲回忆 苹果\n梨' }))
    t.check('scenario multiline memory search is handled', memorySearch.sent.some(item => String(item).includes(multilineText)), JSON.stringify(memorySearch.sent))

    const handler = require('../../lib/handler')
    const originalRandom = Math.random
    try {
      for (const [randomValue, expected] of [[0.1, '苹果\n梨'], [0.9, '桃\n香蕉']]) {
        Math.random = () => randomValue
        const selected = await handler.handleCommand(makeSession({}), {}, {
          plain: '东雪莲帮我选 苹果\n梨 还是 桃\n香蕉',
          inGuild: true,
          channelKey: '10001',
          currentUserId: '100000000',
        })
        t.checkEqual('scenario choice command preserves selected multiline option', selected.response, `我投了个骰子……${expected}！`)
      }
    } finally {
      Math.random = originalRandom
    }
  })

  await withScenario({}, async ({ data, makeSession, run }) => {
    const customId = 'custom-status123'
    data.writeJson('ai-providers-custom.json', [{
      id: customId, name: '灵', baseURL: 'https://private-provider.example/v1', keyFile: 'ai-custom-status123-key.txt',
    }])
    data.writeText('ai-custom-status123-key.txt', 'sk-private-status-secret')
    const config = seedCapabilityConfig(data, {
      text: [{ provider: 'opencode', model: 'deepseek-v4-flash' }, { provider: 'dashscope', model: 'qwen3.7-plus' }],
      vision: [{ provider: 'glm', model: 'glm-4.6v-flash' }],
    })
    config.providers[customId] = { models: [{ id: 'glm-5.3-flash', name: 'GLM', capabilities: ['text'] }] }
    config.priorities.text.unshift({ provider: customId, model: 'glm-5.3-flash' })
    data.writeJson('ai-capability-config.json', config)
    const mocked = mockFetch([
      { json: { choices: [{ message: { content: '', reasoning_content: 'private-reasoning' }, finish_reason: 'length' }], usage: { completion_tokens: 1 } } },
      { status: 401, json: { error: { message: 'sk-private-status-secret private-provider.example' } } },
      { json: { choices: [{ message: { content: 'Hi' }, finish_reason: 'length' }], usage: { completion_tokens: 208 } } },
    ])
    const originalFetch = global.fetch
    const originalNow = Date.now
    let statusClockOffset = 0
    Date.now = () => originalNow() + statusClockOffset
    global.fetch = mocked.fetch
    try {
      await withGreenResourceSnapshot(async () => {
        const first = await run(makeSession({ content: 'AI状态' }))
        const text = readStatusResult(first)
        t.check('scenario status sends one merged record', first.sent.length === 0 && first.internalCalls.filter(call => call.method === 'sendGroupForwardMsg').length === 1)
        t.check('scenario status shows actual memory occupancy and group settings', text.includes('内存占用25%') && text.includes('当前群人格：默认') && text.includes('当前群基础触发率：0.8%') && text.includes('当前群白名单状态：未允许主动回复') && text.includes('50条内0.8%，50条后每条+2%'), text)
        t.check('scenario status shows live custom provider and exact ordered models',
          text.includes('文字：1. 灵 / glm-5.3-flash → 2. OpenCode / deepseek-v4-flash → 3. 千问 / qwen3.7-plus'), text)
        t.check('scenario status distinguishes generation truncation from model failure',
          text.includes('运行：在线') && text.includes('1. 已连通，长度截断') && text.includes('2. HTTP 401：认证失败') && text.includes('3. 已连通，已返回文本'), text)
        t.check('scenario status reports upstream token overrun without promising one-token billing',
          text.includes('输出用量 1 词元') && text.includes('输出用量 208 词元（超过请求上限）') && text.includes('实际用量以上游计量为准'), text)
        t.check('scenario status shows each capability independently',
          text.includes('识图：1. 智谱 / glm-4.6v-flash') && text.includes('语音识别：未配置') && text.includes('语音合成：未配置'), text)
        checkNoLeak(t, 'scenario status excludes private endpoint and key details', first,
          ['private-provider.example', 'sk-private-status-secret', 'private-reasoning', 'ai-custom-status123-key.txt', 'Bearer', 'Base URL'])
        t.check('scenario status probes each text node once without fallback or tools',
          mocked.calls.length === 3 && mocked.calls.every(call => call.requestBody.max_tokens === 1 && call.requestBody.messages.length === 1 && call.requestBody.messages[0].content === 'Hi' && !call.requestBody.tools && call.options.redirect === 'manual'), JSON.stringify(mocked.calls))
        const cooling = await run(makeSession({ content: 'AI状态' }))
        t.check('scenario status cooldown replies without another model request',
          mocked.calls.length === 3 && /^查询冷却倒计时\d+秒$/.test(cooling.sent.join('\n')), JSON.stringify(cooling.sent))
        config.priorities.text.reverse()
        data.writeJson('ai-capability-config.json', config)
        data.writeText('ai-dashscope-key.txt', '')
        statusClockOffset += 120000
        const updated = await run(makeSession({ content: 'AI状态', isDirect: true, guildId: '', channelId: 'private-status' }))
        t.check('scenario status reads saved order immediately and marks missing key',
          updated.sent.join('\n').includes('文字：1. 千问 / qwen3.7-plus（缺少密钥，跳过） → 2. OpenCode / deepseek-v4-flash → 3. 灵 / glm-5.3-flash'), JSON.stringify(updated.sent))
        t.check('scenario status after cooldown probes updated configuration and skips missing keys', mocked.calls.length === 5, JSON.stringify(mocked.calls))
        data.writeText('ai-openai-key.txt', 'rotated-status-key')
        statusClockOffset += 120000
        await run(makeSession({ content: 'AI状态' }))
        t.check('scenario status after cooldown uses the rotated key', mocked.calls.length === 7 && mocked.calls[5].options.headers.Authorization === 'Bearer rotated-status-key', JSON.stringify(mocked.calls))
        const resources = await run(makeSession({ content: '资源状态' }))
        t.check('scenario resource-only query never starts model probes',
          mocked.calls.length === 7 && resources.sent.join('\n').includes('未检测模型连通性'), JSON.stringify(resources.sent))
      })
    } finally {
      global.fetch = originalFetch
      Date.now = originalNow
    }
  })

  await withScenario({}, async ({ data, makeSession, run }) => {
    await withGreenResourceSnapshot(async () => {
      const empty = seedCapabilityConfig(data, {})
      const noModel = await run(makeSession({ content: 'AI状态' }))
      t.check('scenario status survives empty text configuration', readStatusResult(noModel).includes('文字：未配置'), JSON.stringify(noModel.sent))
      data.writeText('ai-capability-config.json', '{broken sk-private-status-secret')
      const invalid = await run(makeSession({ content: '资源状态' }))
      t.check('scenario malformed model config preserves resource status',
        invalid.sent.join('\n').includes('模型配置：读取失败') && invalid.sent.join('\n').includes('可用 1200 / 1600 MB'), JSON.stringify(invalid.sent))
      checkNoLeak(t, 'scenario invalid status omits raw configuration error', invalid, ['broken', 'sk-private-status-secret'])
      data.writeJson('ai-capability-config.json', empty)
      data.writeText('ai-paused.txt', 'on')
      const maintenance = await run(makeSession({ content: '资源状态' }))
      t.check('scenario status stays readable during maintenance',
        maintenance.sent.join('\n').includes('维护中，业务已暂停'), JSON.stringify(maintenance.sent))
      const maintenanceChat = await run(makeSession({ content: '你好', isDirect: true, guildId: '', channelId: 'private-maintenance' }))
      t.check('scenario maintenance still blocks ordinary chat', maintenanceChat.sent.join('\n') === 'on', JSON.stringify(maintenanceChat.sent))
    })
  })

  await withScenario({}, async ({ data, makeSession, run }) => {
    const originalFetch = global.fetch
    global.fetch = mockFetch().fetch
    let status
    try { status = await run(makeSession({ content: 'AI\u72b6\u6001' })) }
    finally { global.fetch = originalFetch }
    t.check('scenario AI status replies', readStatusResult(status).startsWith('莲莲 · AI状态'), readStatusResult(status))
    checkNoLeak(t, 'scenario AI status does not leak key', status, ['sk-test-secret', 'Bearer'])

    const previousMemOverride = process.env.RESOURCE_SCHEDULER_MEM_AVAILABLE_MB_OVERRIDE
    const previousTotalOverride = process.env.RESOURCE_SCHEDULER_MEM_TOTAL_MB_OVERRIDE
    process.env.RESOURCE_SCHEDULER_MEM_AVAILABLE_MB_OVERRIDE = '299'
    process.env.RESOURCE_SCHEDULER_MEM_TOTAL_MB_OVERRIDE = '1600'
    let criticalStatus
    let privateNotice
    let throttledNotice
    let agentNotice
    let randomDrop
    let mediaNotice
    let redHelp
    let mediaStatus
    try {
      criticalStatus = await run(makeSession({ content: '资源状态' }))
      privateNotice = await run(makeSession({ isDirect: true, guildId: '', channelId: 'private-red-1', content: '\u4f60\u597d' }))
      throttledNotice = await run(makeSession({ isDirect: true, guildId: '', channelId: 'private-red-1', content: '\u8fd8\u5728\u5417' }))
      agentNotice = await run(makeSession({ content: '\u83b2\u83b2 agent \u67e5\u4e00\u4e0b\u72b6\u6001' }))
      randomDrop = await run(makeSession({ content: '\u4eca\u5929\u5929\u6c14\u4e0d\u9519' }))
      mediaNotice = await run(makeSession({
        userId: 'red-media-user',
        author: { id: 'red-media-user', name: 'red-media-user' },
        isDirect: true,
        guildId: '',
        channelId: 'private-red-media',
        content: '[\u56fe\u7247]',
        event: { sender: { role: 'member' }, message: [{ type: 'image', data: { url: 'http://example.test/red-media.jpg' } }] },
      }))
      redHelp = await run(makeSession({ content: '\u5e2e\u52a9\u96c6\u5408' }))
      mediaStatus = require('../../lib/media/backpressure/media-queue').getMediaBackpressureStatus()
    } finally {
      process.env.RESOURCE_SCHEDULER_MEM_AVAILABLE_MB_OVERRIDE = '1200'
      process.env.RESOURCE_SCHEDULER_MEM_TOTAL_MB_OVERRIDE = '1600'
      require('../../lib/resource-scheduler/resource-snapshot').readResourceSnapshot()
      if (previousMemOverride === undefined) delete process.env.RESOURCE_SCHEDULER_MEM_AVAILABLE_MB_OVERRIDE
      else process.env.RESOURCE_SCHEDULER_MEM_AVAILABLE_MB_OVERRIDE = previousMemOverride
      if (previousTotalOverride === undefined) delete process.env.RESOURCE_SCHEDULER_MEM_TOTAL_MB_OVERRIDE
      else process.env.RESOURCE_SCHEDULER_MEM_TOTAL_MB_OVERRIDE = previousTotalOverride
    }
    checkSentNonEmpty(t, 'scenario AI status falls back under critical mode', criticalStatus)
    t.check(
      'scenario AI critical status keeps compact Chinese status reply',
      criticalStatus.sent.some(item => {
        const text = String(item)
        return text.includes('内存不足，聊天与工具已暂停')
          && text.includes('任务：无')
          && text.includes('可用 299 / 1600 MB')
          && text.includes('文字：1. OpenCode / deepseek-v4-flash')
          && !text.includes('运行状态：正常')
      }),
      JSON.stringify(criticalStatus.sent)
    )
    checkNoLeak(t, 'scenario AI critical status does not leak key', criticalStatus, ['sk-test-secret', 'Bearer'])
    t.check('scenario red private chat receives fixed resource notice', privateNotice.sent.some(item => String(item).includes('\u53ef\u7528\u5185\u5b58\u4f4e\u4e8e 300 MB')), JSON.stringify(privateNotice.sent))
    t.check('scenario red resource notice is throttled per channel and state', throttledNotice.sent.length === 0, JSON.stringify(throttledNotice.sent))
    t.check('scenario red Agent command receives fixed resource notice', agentNotice.sent.some(item => String(item).includes('\u53ef\u7528\u5185\u5b58\u4f4e\u4e8e 300 MB')), JSON.stringify(agentNotice.sent))
    t.check('scenario red random group chat stays silent', randomDrop.sent.length === 0, JSON.stringify(randomDrop.sent))
    t.check('scenario red explicit media receives notice without queueing work', mediaNotice.sent.some(item => String(item).includes('\u53ef\u7528\u5185\u5b58\u4f4e\u4e8e 300 MB')) && Number(mediaStatus.imagePending || 0) === 0, JSON.stringify({ sent: mediaNotice.sent, mediaStatus }))
    checkNextCalled(t, 'scenario reserved help command stays available under red', redHelp)

    const help = await run(makeSession({ content: '\u5e2e\u52a9\u96c6\u5408' }))
    checkNextCalled(t, 'scenario reserved help command calls next', help)
    t.check('scenario reserved help command does not send', help.sent.length === 0, JSON.stringify(help.sent))

    const nonAdminThinking = await run(makeSession({
      userId: '12345',
      author: { id: '12345', name: 'member' },
      content: '\u4e1c\u96ea\u83b2\u601d\u8003\u5f00',
    }))
    checkSentNonEmpty(t, 'scenario non-admin thinking switch rejected with reply', nonAdminThinking)
    t.check('scenario non-admin thinking switch does not write file', data.readText('ai-enable-thinking.txt').trim() === 'off')

    const adminThinking = await run(makeSession({ content: '\u4e1c\u96ea\u83b2\u601d\u8003\u5f00' }))
    checkSentNonEmpty(t, 'scenario admin thinking switch accepted', adminThinking)
    t.check('scenario admin thinking switch writes file', data.readText('ai-enable-thinking.txt').trim() === 'on')

    const repeatBefore = data.readText('ai-repeat-enabled.json')
    const nonAdminRepeat = await run(makeSession({
      userId: '12345',
      author: { id: '12345', name: 'member' },
      content: '\u4e1c\u96ea\u83b2\u590d\u8bfb\u5f00',
    }))
    checkSentNonEmpty(t, 'scenario non-admin repeat switch rejected with reply', nonAdminRepeat)
    t.check('scenario non-admin repeat switch does not write file', data.readText('ai-repeat-enabled.json') === repeatBefore)

    const sensitiveBefore = data.readText('political-detect-enabled.json')
    const nonAdminSensitive = await run(makeSession({
      userId: '12345',
      author: { id: '12345', name: 'member' },
      content: '\u654f\u611f\u8bdd\u9898\u68c0\u6d4b\u5f00',
      event: { sender: { role: 'member' }, message: [] },
    }))
    checkSentNonEmpty(t, 'scenario non-admin sensitive switch rejected with reply', nonAdminSensitive)
    t.check('scenario non-admin sensitive switch does not write file', data.readText('political-detect-enabled.json') === sensitiveBefore)

    const adminSensitive = await run(makeSession({
      content: '\u654f\u611f\u8bdd\u9898\u68c0\u6d4b\u5f00',
      event: { sender: { role: 'admin' }, message: [] },
    }))
    checkSentNonEmpty(t, 'scenario group admin sensitive switch accepted', adminSensitive)
    t.check('scenario sensitive switch writes channel list', data.readJson('political-detect-enabled.json').includes('10001'))

    const sensitiveView = await run(makeSession({ content: '\u654f\u611f\u8bdd\u9898\u68c0\u6d4b\u67e5\u770b' }))
    checkSentNonEmpty(t, 'scenario sensitive view replies', sensitiveView)
    t.check('scenario sensitive view observes enabled file state', data.readJson('political-detect-enabled.json').includes('10001'))

    const reload = await run(makeSession({ content: 'AI\u91cd\u8f7d' }))
    checkSentNonEmpty(t, 'scenario AI reload replies', reload)

    const eventDumpArm = await run(makeSession({ content: 'AI\u6293\u4e8b\u4ef6' }))
    t.check('scenario event dump arm replies', eventDumpArm.sent.some(item => String(item).includes('\u5df2\u5f00\u59cb\u6293\u53d6')), JSON.stringify(eventDumpArm.sent))
    const eventDumpTarget = await run(makeSession({
      content: '\u8fd9\u662f\u4e00\u6761\u6293\u53d6\u76ee\u6807',
      messageId: 'dump-msg-1',
      event: { sender: { role: 'member' }, message: [{ type: 'text', attrs: { content: '\u8fd9\u662f\u4e00\u6761\u6293\u53d6\u76ee\u6807' } }] },
    }))
    t.check('scenario event dump capture replies with path', eventDumpTarget.sent.some(item => String(item).includes('\u5df2\u6293\u5230\u539f\u59cb\u4e8b\u4ef6')), JSON.stringify(eventDumpTarget.sent))
    const dumpDir = path.join(data.dataDir, 'ai-event-dumps')
    const dumpFiles = fs.readdirSync(dumpDir).filter(name => name.endsWith('.json'))
    t.check('scenario event dump writes one json file', dumpFiles.length === 1, JSON.stringify(dumpFiles))
    const dumpPayload = JSON.parse(fs.readFileSync(path.join(dumpDir, dumpFiles[0]), 'utf8'))
    t.check('scenario event dump stores target message id', dumpPayload.session.messageId === 'dump-msg-1', JSON.stringify(dumpPayload.session))
    t.check('scenario event dump stores target content', dumpPayload.session.content === '\u8fd9\u662f\u4e00\u6761\u6293\u53d6\u76ee\u6807' && dumpPayload.session.plain.includes('\u6293\u53d6\u76ee\u6807'), JSON.stringify(dumpPayload.session))
    const eventDumpViewAfterCapture = await run(makeSession({ content: 'AI\u6293\u4e8b\u4ef6\u67e5\u770b' }))
    t.check('scenario event dump clears after capture', eventDumpViewAfterCapture.sent.some(item => String(item).includes('\u5f53\u524d\u6ca1\u6709\u5f85\u6293\u53d6')), JSON.stringify(eventDumpViewAfterCapture.sent))
    const eventDumpCancel = await run(makeSession({ content: 'AI\u6293\u4e8b\u4ef6\u53d6\u6d88' }))
    t.check('scenario event dump cancel replies', eventDumpCancel.sent.some(item => String(item).includes('\u5df2\u53d6\u6d88')), JSON.stringify(eventDumpCancel.sent))
    await run(makeSession({ content: '\u53d6\u6d88\u540e\u4e0d\u5e94\u518d\u5199\u5165', messageId: 'dump-msg-2' }))
    const dumpFilesAfterCancel = fs.readdirSync(dumpDir).filter(name => name.endsWith('.json'))
    t.check('scenario event dump cancel prevents later write', dumpFilesAfterCancel.length === 1, JSON.stringify(dumpFilesAfterCancel))

    const agentRouteOff = await run(makeSession({ content: '\u5de5\u5177\u81ea\u52a8\u8def\u7531 \u5173' }))
    checkSentNonEmpty(t, 'scenario agent auto route switch replies', agentRouteOff)
    t.check('scenario agent auto route writes config', data.readJson('ai-tool-config.json').autoRoute.qq.enabled === false)

    const beforeToolConfig = JSON.stringify(data.readJson('ai-tool-config.json'))
    const nonAdminToolSwitch = await run(makeSession({
      userId: '12345',
      author: { id: '12345', name: 'member' },
      content: '\u5de5\u5177\u5f00\u5173 qq web_search \u5f00',
    }))
    checkSentNonEmpty(t, 'scenario non-admin tool switch rejected', nonAdminToolSwitch)
    t.check('scenario non-admin tool switch does not write enabled tool', JSON.stringify(data.readJson('ai-tool-config.json')) === beforeToolConfig)

    const adminToolSwitch = await run(makeSession({ content: '\u5de5\u5177\u5f00\u5173 qq web_search \u5f00' }))
    checkSentNonEmpty(t, 'scenario admin tool switch accepted', adminToolSwitch)
    t.check('scenario admin tool switch writes enabled tool', data.readJson('ai-tool-config.json').channels.qq.tools.web_search === true)

    const blockedQqShell = await run(makeSession({ content: '\u5de5\u5177\u5f00\u5173 qq execute_shell \u5f00' }))
    checkSentNonEmpty(t, 'scenario qq high-risk tool switch replies', blockedQqShell)
    t.check('scenario qq shell switch stays disabled', data.readJson('ai-tool-config.json').channels.qq.tools.execute_shell === false)

    const qqSkillReader = await run(makeSession({ content: '\u5de5\u5177\u5f00\u5173 qq read_agent_skill \u5f00' }))
    checkSentNonEmpty(t, 'scenario qq read_agent_skill switch accepted', qqSkillReader)
    t.check('scenario qq read_agent_skill switch writes enabled tool', data.readJson('ai-tool-config.json').channels.qq.tools.read_agent_skill === true)

    const agentSkillList = await run(makeSession({ content: '\u5de5\u5177Skill \u5217\u8868' }))
    checkSentNonEmpty(t, 'scenario agent skill list replies', agentSkillList)
    t.check('scenario agent skill list excludes fixture persona', !agentSkillList.sent.join('\n').includes('\u6d4b\u8bd5\u4eba\u683c'), JSON.stringify(agentSkillList.sent))
    t.check('scenario agent skill list shows real skill fixture', agentSkillList.sent.join('\n').includes('wuwa-lore'), JSON.stringify(agentSkillList.sent))

    const nonAdminSkillSwitch = await run(makeSession({
      userId: '12345',
      author: { id: '12345', name: 'member' },
      content: '\u5de5\u5177Skill \u5f00 wuwa-lore',
    }))
    checkSentNonEmpty(t, 'scenario non-admin agent skill switch rejected', nonAdminSkillSwitch)
    t.check('scenario non-admin agent skill switch does not write enabled skill', !data.readJson('ai-tool-config.json').enabledSkills.includes('wuwa-lore'))

    const personaSkillSwitch = await run(makeSession({ content: '\u5de5\u5177Skill \u5f00 \u6d4b\u8bd5\u4eba\u683c' }))
    checkSentNonEmpty(t, 'scenario persona cannot be enabled as skill replies', personaSkillSwitch)
    t.check('scenario persona cannot be enabled as skill', !data.readJson('ai-tool-config.json').enabledSkills.includes('\u6d4b\u8bd5\u4eba\u683c'))

    const adminSkillSwitch = await run(makeSession({ content: '\u5de5\u5177Skill \u5f00 wuwa-lore' }))
    checkSentNonEmpty(t, 'scenario admin agent skill switch accepted', adminSkillSwitch)
    t.check('scenario admin agent skill switch writes enabled skill', data.readJson('ai-tool-config.json').enabledSkills.includes('wuwa-lore'))
  })

  // --- 谁艾特我与定位消息 --- //
  // 前面开启敏感检测后会写入实时群缓存。单独启动场景，确保这里读到的是旧版磁盘快照。
  await withScenario({ data: { summaryWhitelist: ['10001'] } }, async ({ data, makeSession, run }) => {
    const { todayCst, todayCstMinusDays } = require('../../lib/core/utils')
    const today = todayCst()
    const WHO_AT_ME = '谁艾特我'
    const LOCATE_ONE = '定位消息 1'
    // 使用与旧版磁盘缓存相同的字段，不预填原始图文段。
    const buildMentionCache = messages => ({ date: today, messages })
    // 故意跨北京时间零点，旧 time 字段与真实时间不同，重写缓存时 ts 保持稳定。
    const previousDate = todayCstMinusDays(2)
    const nextDate = todayCstMinusDays(1)
    const mentionBaseTs = Date.parse(`${previousDate}T23:59:45+08:00`)
    // 生成按时间递增的测试消息，允许覆盖指定行。
    const mentionRow = (index, extra = {}) => ({
      time: `10:${String(index + 1).padStart(2, '0')}:00`,
      ts: mentionBaseTs + index * 1000,
      user: `User${index + 1}`,
      userId: `u${index + 1}`,
      content: `第${index + 1}条 @消息`,
      messageId: `at-${index + 1}`,
      mentionUserIds: ['100000000'],
      ...extra,
    })
    // 提取引用请求和引用段，核对定位目标。
    const findQuoteCall = result => result.internalCalls.find(call => call.method === 'sendGroupMsg')
    // 从发送消息的段数组中找到原生引用。
    const quoteSegmentOf = call => (Array.isArray(call?.message) ? call.message.find(segment => segment.type === 'reply') : null)
    // 取出完整转发记录，连同首尾说明一起检查原生时间。
    const forwardNodes = result => result.internalCalls.find(call => call.method === 'sendGroupForwardMsg')?.messages || []

    const rows = Array.from({ length: 31 }, (_, index) => mentionRow(index))
    data.writeJson('today-cache-10001.json', buildMentionCache(rows))
    const whoAtMe = await run(makeSession({ content: '谁@我' }))
    const nodes = forwardNodes(whoAtMe)
    const entries = nodes.slice(1, -1).map(node => node.data)
    const midnight = Date.parse(`${nextDate}T00:00:00+08:00`) / 1000
    t.check('scenario who-at-me shows the latest 30 mentions across Shanghai midnight', entries.length === 30
      && entries.every(({ name, uin, time, content }, index) => name === rows[30 - index].user
        && time === (index < 16 ? midnight : midnight - 60)
        && uin === rows[30 - index].userId && content.length === 2
        && content[0].type === 'text' && content[0].data.text === `${index + 1}.\n`
        && content[1].data.text === rows[30 - index].content)
      && nodes[0].data.time === midnight && nodes.at(-1).data.time === midnight - 60,
      JSON.stringify(entries))
    const locateLast = await run(makeSession({
      content: '定位消息 30',
      internal: { seedMessages: [{ message_id: 'at-2', group_id: '10001', message: [] }] },
    }))
    t.checkEqual('scenario locate 30 quotes the last displayed message', quoteSegmentOf(findQuoteCall(locateLast))?.data?.id, 'at-2')
    const locateOutside = await run(makeSession({ content: '定位消息 31' }))
    t.check('scenario locate 31 rejects the hidden message', !findQuoteCall(locateOutside)
      && locateOutside.sent.join('').includes('编号超出范围'), JSON.stringify(locateOutside.sent))

    // 同一条消息的 @、长正文、图片和表情按原顺序显示，跨群的短 ID 映射不能替换缓存正文。
    const longBody = `【说明】\n${'完整正文'.repeat(140)}\n结尾`
    const imageUrl = 'https://gchat.qpic.cn/test/mention.png'
    const rich = mentionRow(1, { user: '至高无上🙂', userId: '12002', content: '[图片]' })
    const cached = mentionRow(0, { userId: '12001', content: '【保留】\n本群原文' })
    data.writeJson('today-cache-10001.json', buildMentionCache([cached, rich]))
    const seedMessages = [
      { message_id: rich.messageId, group_id: '10001', sender: { user_id: rich.userId }, time: rich.ts / 1000, message: [
        { type: 'at', data: { qq: '100000000' } },
        { type: 'text', data: { text: longBody } },
        { type: 'image', data: { url: imageUrl } },
        { type: 'face', data: { id: '14' } },
        { type: 'text', data: { text: '图片后面的文字' } },
      ] },
      { message_id: cached.messageId, group_id: '10002', sender: { user_id: cached.userId }, time: cached.ts / 1000, message: [
        { type: 'at', data: { qq: '100000000' } },
        { type: 'text', data: { text: '其他群消息' } },
      ] },
    ]
    const richResult = await run(makeSession({ content: WHO_AT_ME, internal: { seedMessages } }))
    const [, first, second] = forwardNodes(richResult)
    const segments = first?.data.content || []
    t.check('scenario who-at-me restores complete ordered OneBot content for old records', first?.data.uin === rich.userId
      && first.data.name === rich.user && first.data.time === midnight - 60
      && segments.map(segment => segment.type).join(',') === 'text,at,text,image,face,text'
      && segments[0].data.text === '1.\n' && String(segments[1].data.qq) === '100000000'
      && segments[2].data.text === longBody && segments[3].data.file === imageUrl
      && String(segments[4].data.id) === '14' && segments[5].data.text === '图片后面的文字',
      JSON.stringify(segments))
    t.check('scenario who-at-me rejects cross-group message lookup', second?.data.content.map(segment => segment.data.text).join('').includes(cached.content)
      && !JSON.stringify(richResult.internalCalls).includes('其他群消息'), JSON.stringify(second))

    // 纯文本降级显示完整日期及时分，不显示秒。
    const whoAtMeFallback = await run(makeSession({ content: WHO_AT_ME, internal: { seedMessages, forwardShouldFail: true } }))
    const plainResult = whoAtMeFallback.sent.join('\n')
    t.check('scenario who-at-me falls back to full numbered plain text', plainResult.includes(`${rich.user} ${previousDate} 23:59\n1.\n@100000000`)
      && plainResult.includes(longBody) && plainResult.includes('图片后面的文字')
      && plainResult.includes(`User1 ${previousDate} 23:59\n2.\n${cached.content}`)
      && !plainResult.includes('其他群消息'), plainResult)

    // 编号快照按「群号+用户」保存；没查过「谁艾特我」时不再实时重算编号，直接提示先查询。
    const locateNoSnapshot = await run(makeSession({ content: LOCATE_ONE, userId: '909', author: { id: '909', name: 'outsider' } }))
    t.check('scenario locate without snapshot asks to query first', locateNoSnapshot.sent.some(item => String(item).includes('请先发『谁艾特我』再按编号定位')), JSON.stringify(locateNoSnapshot.sent))

    // 新格式记录带 real_seq：跳过短 ID 预检，直接用真实序号发引用，读回核验命中即成功。
    data.writeJson('today-cache-10001.json', buildMentionCache([
      mentionRow(0, { messageId: 'at-seq', realSeq: '778164', groupId: '10001', botId: '90000' }),
    ]))
    await run(makeSession({ content: WHO_AT_ME }))
    const locateBySeq = await run(makeSession({
      content: LOCATE_ONE,
      internal: { replySeqMap: { '778164': 'at-seq' } },
    }))
    const seqQuoteSegment = quoteSegmentOf(findQuoteCall(locateBySeq))
    t.check('scenario locate by real_seq skips precheck and sends seq only', locateBySeq.internalCalls[0]?.method === 'sendGroupMsg' && seqQuoteSegment?.data?.seq === 778164 && seqQuoteSegment?.data?.id === undefined, JSON.stringify(locateBySeq.internalCalls))
    t.check('scenario locate by real_seq does not fall back', locateBySeq.sent.length === 0, JSON.stringify(locateBySeq.sent))

    // 老格式记录没有 real_seq：先用 get_msg 预检，通过后用短 ID 发引用。
    data.writeJson('today-cache-10001.json', buildMentionCache([
      mentionRow(0, { messageId: 'at-old' }),
    ]))
    await run(makeSession({ content: WHO_AT_ME }))
    const locateByShortId = await run(makeSession({
      content: LOCATE_ONE,
      internal: { seedMessages: [{ message_id: 'at-old', group_id: '10001', message: [] }] },
    }))
    const shortIdQuoteSegment = quoteSegmentOf(findQuoteCall(locateByShortId))
    t.check('scenario locate by short id prechecks before sending', locateByShortId.internalCalls[0]?.method === 'getMsg' && locateByShortId.internalCalls[0]?.messageId === 'at-old' && shortIdQuoteSegment?.data?.id === 'at-old', JSON.stringify(locateByShortId.internalCalls))

    // 预检失败（短 ID 映射已失效）：不发「找到啦！」，直接给上下文。
    const locatePrecheckFails = await run(makeSession({
      content: LOCATE_ONE,
      internal: { onGetMsg: id => { throw new Error(`消息不存在: ${id}`) } },
    }))
    t.check('scenario locate precheck failure skips quote and sends context', !findQuoteCall(locatePrecheckFails) && locatePrecheckFails.sent.some(item => String(item).includes('原消息暂时无法引用')) && locatePrecheckFails.internalCalls.some(call => call.method === 'sendGroupForwardMsg'), JSON.stringify(locatePrecheckFails.sent))

    // 箭头必须落在节点 content 里：name 会被 QQ 换成真实昵称，放 name 上线上看不见。
    const locateCardNodes = locatePrecheckFails.internalCalls.find(call => call.method === 'sendGroupForwardMsg')?.messages || []
    const locateTargetNode = locateCardNodes.find(node => String(node?.data?.content || '').startsWith('→ '))
    t.check('scenario locate card marks target with arrow in content', !!locateTargetNode
      && String(locateTargetNode.data.content).includes('第1条 @消息')
      && String(locateTargetNode.data.name) === 'User1 10:01'
      && !String(locateTargetNode.data.name).includes('→')
      && locateCardNodes.filter(node => String(node?.data?.content || '').startsWith('→ ')).length === 1,
      JSON.stringify(locateCardNodes))

    // 回归场景：NapCat 丢弃引用段但发送成功。发送返回了消息 ID，读回却没有 reply 段，必须给上下文而不是假装成功。
    const locateQuoteDropped = await run(makeSession({
      content: LOCATE_ONE,
      internal: {
        onGetMsg: id => ({ message_id: id, group_id: '10001', message: [{ type: 'text', data: { text: '找到啦！' } }] }),
      },
    }))
    t.check('scenario locate dropped quote falls back to context', !!findQuoteCall(locateQuoteDropped) && locateQuoteDropped.sent.some(item => String(item).includes('未能查到该消息的引用结果')) && locateQuoteDropped.sent.length === 1, JSON.stringify(locateQuoteDropped.sent))

    // 发送没有返回消息 ID 时按失败处理；Koishi 的 session.send 在生产中只会返回空数组，不会抛异常。
    const locateNoMessageId = await run(makeSession({
      content: LOCATE_ONE,
      internal: { onSendGroupMsg: () => ({}) },
    }))
    t.check('scenario locate without sent message id falls back to context', locateNoMessageId.sent.some(item => String(item).includes('原消息暂时无法引用')) && locateNoMessageId.internalCalls.some(call => call.method === 'sendGroupForwardMsg'), JSON.stringify(locateNoMessageId.sent))

    // 决策 17：卡片发送失败不重试，改发单条目标消息，不发全量纯文本。
    const locateCardFails = await run(makeSession({
      content: LOCATE_ONE,
      internal: { forwardShouldFail: true, onGetMsg: id => { throw new Error(`消息不存在: ${id}`) } },
    }))
    t.check('scenario locate card failure sends single target line', locateCardFails.sent.some(item => String(item).includes('兜底上下文发送失败')) && locateCardFails.sent.some(item => String(item).includes('→ User1 10:01：第1条 @消息')) && locateCardFails.sent.length === 3, JSON.stringify(locateCardFails.sent))

    // §3 列表漂移：查询后新增 @ 消息，仍按原快照命中原编号目标。
    data.writeJson('today-cache-10001.json', buildMentionCache([mentionRow(0), mentionRow(1)]))
    await run(makeSession({ content: WHO_AT_ME }))
    data.writeJson('today-cache-10001.json', buildMentionCache([mentionRow(0), mentionRow(1), mentionRow(2)]))
    const locateAfterDrift = await run(makeSession({
      content: LOCATE_ONE,
      internal: { seedMessages: [{ message_id: 'at-2', group_id: '10001', message: [] }] },
    }))
    t.check('scenario locate keeps numbering from snapshot after new mentions', quoteSegmentOf(findQuoteCall(locateAfterDrift))?.data?.id === 'at-2', JSON.stringify(locateAfterDrift.internalCalls))
  })

  // --- 群聊情绪 --- //
  await withScenario({}, async ({ data, harness, makeSession, run }) => {
    const { todayCst, todayCstMinusDays } = require('../../lib/core/utils')
    const today = todayCst()
    const emotion = await run(makeSession({ content: '\u4eca\u65e5\u60c5\u7eea' }))
    checkSentNonEmpty(t, 'scenario today emotion empty cache replies', emotion)

    const handler = require('../../lib/handler')
    data.writeJson('emotion-history-10001.json', [{ date: todayCstMinusDays(1), score: 42, summary: '旧格式摘要' }])
    const emotionCache = new Map([['10001', {
      date: today,
      messages: [
        { time: '10:00:01', ts: Date.now(), user: 'Alice', userId: 'u1', content: '今天活动很热闹' },
        { time: '10:01:02', ts: Date.now(), user: 'Bob', userId: 'u2', content: '大家都在聊新版本' },
        { time: '10:02:03', ts: Date.now(), user: 'Alice', userId: 'u1', content: '气氛还不错' },
      ],
    }]])
    let modelCalls = 0
    let imageRenderCalls = 0
    let promptLimitSeen = false
    const lastEmotionCache = new Map()
    const state = {
      plain: '\u4eca\u65e5\u60c5\u7eea',
      inGuild: true,
      channelKey: '10001',
      currentUserId: '100000000',
      channelTodayCache: emotionCache,
      lastEmotionCache,
      async loadConfig() {},
      async callOpenAI(messages) {
        modelCalls += 1
        const prompt = messages.map(item => item.content).join('\n')
        if (prompt.includes('只输出 JSON')) {
          promptLimitSeen = prompt.includes('不得超过1500字') && prompt.includes('每条300字以内')
          return JSON.stringify({ score: 76, confidence: 84, mood: '偏乐观', summary: '讨论热度高，整体偏积极。', reasons: ['成员围绕新版本持续互动', '负面表达很少'], keywords: ['新版本', '活动'] })
        }
        return '新版本讨论多，互动热度高，整体偏积极。'
      },
      async renderEmotionImage(analysis, stats, history) {
        imageRenderCalls += 1
        t.check('scenario today emotion image gets real sample stats', stats.messageCount === 3 && stats.userCount === 2, JSON.stringify(stats))
        t.check('scenario today emotion image reads old history format', history.some(item => item.summary === '旧格式摘要'), JSON.stringify(history))
        t.check('scenario today emotion image gets bounded analysis', analysis.summary.length <= 80 && analysis.reasons.every(reason => reason.length <= 300), JSON.stringify(analysis))
        return Buffer.from('emotion-image-ok')
      },
    }
    const taskStore = require(path.join(AI_ROOT, 'lib', 'resource-workers', 'task-store'))
    const listEmotionTasks = () => taskStore.listResourceTasks({ statuses: ['pending', 'deferred', 'failed', 'done'], limit: 50 }).filter(task => task.kind === 'emotion_render')
    const structuredEmotionSession = makeSession({ content: '\u4eca\u65e5\u60c5\u7eea' })
    const structuredEmotion = await withGreenResourceSnapshot(() => handler.handleCommand(structuredEmotionSession, harness.ctx, state))
    const emotionImage = String(structuredEmotion.response || '')
    t.check('scenario today emotion sends thinking immediately', structuredEmotionSession.sent.includes('Thinking......'), JSON.stringify(structuredEmotionSession.sent))
    t.check('scenario today emotion returns queued text report', emotionImage.includes('群聊情绪指数') && emotionImage.includes('图片版已加入后台队列') && emotionImage.includes('任务ID：'), emotionImage)
    t.check('scenario today emotion response does not inline image data', !emotionImage.includes('data:image/png') && !emotionImage.includes('emotion-image-ok'), emotionImage)
    t.check('scenario today emotion prompt caps display text', promptLimitSeen)
    t.check('scenario today emotion image render stays in worker', imageRenderCalls === 0, String(imageRenderCalls))
    const emotionTasks = listEmotionTasks()
    const emotionTask = emotionTasks[0] || {}
    t.check('scenario today emotion submits one S2 render task', emotionTasks.length === 1 && emotionTask.channelKey === '10001' && emotionTask.source === 'emotion-command', JSON.stringify(emotionTasks))
    t.check('scenario today emotion task notifies qq group later', emotionTask.notify && emotionTask.notify.target === 'qq-group' && emotionTask.notify.status === 'pending', JSON.stringify(emotionTask.notify || {}))
    t.check('scenario today emotion task carries bounded expiry', typeof emotionTask.expiresAt === 'string' && Date.parse(emotionTask.expiresAt) > Date.now(), JSON.stringify(emotionTask))
    t.check('scenario today emotion task carries render payload', !!(emotionTask.payload && emotionTask.payload.analysis && emotionTask.payload.stats && Array.isArray(emotionTask.payload.history) && String(emotionTask.payload.text || '').includes('群聊情绪指数')), JSON.stringify(emotionTask.payload || {}))
    const taskText = JSON.stringify(emotionTask)
    t.check('scenario today emotion task avoids inline image and local result path leak', !taskText.includes('data:image/png') && !taskText.includes('emotion-image-ok') && !taskText.includes('result.json'), taskText.slice(0, 500))
    const cachedEmotion = await withGreenResourceSnapshot(() => handler.handleCommand(makeSession({ content: '\u4eca\u65e5\u60c5\u7eea' }), harness.ctx, state))
    t.check('scenario today emotion cache reuses queued text response', cachedEmotion.response === structuredEmotion.response && modelCalls === 2 && listEmotionTasks().length === 1, JSON.stringify({ cached: String(cachedEmotion.response), modelCalls, tasks: listEmotionTasks().length }))
    for (const item of lastEmotionCache.values()) item.ts = Date.now() - 301000
    const modelCallsBeforeExpiredCacheRetry = modelCalls
    const expiredCacheRetry = await withGreenResourceSnapshot(() => handler.handleCommand(makeSession({ content: '\u4eca\u65e5\u60c5\u7eea' }), harness.ctx, state))
    t.check('scenario today emotion expired cache reuses active S2 render task without new model call',
      String(expiredCacheRetry.response || '').includes('群聊情绪指数')
        && String(expiredCacheRetry.response || '').includes(String(emotionTask.id || ''))
        && modelCalls === modelCallsBeforeExpiredCacheRetry
        && listEmotionTasks().length === 1,
      JSON.stringify({ response: String(expiredCacheRetry.response || ''), modelCalls, before: modelCallsBeforeExpiredCacheRetry, tasks: listEmotionTasks() }))

    const personaList = await run(makeSession({ content: '\u4e1c\u96ea\u83b2\u4eba\u683c\u5217\u8868' }))
    t.check('scenario persona list command is handled', personaList.sent.length > 0, JSON.stringify(personaList.sent))

    const personaListSendFailsSession = makeSession({
      content: '\u4e1c\u96ea\u83b2\u4eba\u683c\u5217\u8868',
      async send() {
        throw new Error('session send should not be called by persona commands')
      },
    })
    const personaListSendFails = await run(personaListSendFailsSession)
    t.check('scenario persona command returns through unified command result', personaListSendFails.sent.some(item => String(item).includes('\u53ef\u7528\u4eba\u683c')), JSON.stringify(personaListSendFails.sent))

    const groupPersonaFile = path.join(data.dataDir, 'ai-persona-groups.json')
    const groupPersonaBefore = fs.existsSync(groupPersonaFile) ? fs.readFileSync(groupPersonaFile, 'utf8') : null
    const groupPersona = await run(makeSession({
      userId: '12345',
      author: { id: '12345', name: 'member' },
      content: '\u4e1c\u96ea\u83b2\u7fa4\u4eba\u683c',
    }))
    checkSentNonEmpty(t, 'scenario non-admin group persona rejected with reply', groupPersona)
    const groupPersonaAfter = fs.existsSync(groupPersonaFile) ? fs.readFileSync(groupPersonaFile, 'utf8') : null
    t.check('scenario non-admin group persona does not write file', groupPersonaAfter === groupPersonaBefore, JSON.stringify({ before: groupPersonaBefore, after: groupPersonaAfter }))

    data.writeJson('ai-random-rate.json', { 10001: 0.42 })
    const nonAdminRandomRateReset = await run(makeSession({
      userId: '12345',
      author: { id: '12345', name: 'member' },
      content: '东雪莲群聊AI概率重置',
      event: { sender: { role: 'member' }, message: [] },
    }))
    checkSentNonEmpty(t, 'scenario non-admin random rate reset rejected with reply', nonAdminRandomRateReset)
    t.check('scenario non-admin random rate reset is denied by permission', nonAdminRandomRateReset.sent.some(item => String(item).includes('只有群主、群管理员或bot管理员才能管理概率')), JSON.stringify(nonAdminRandomRateReset.sent))
    t.check('scenario non-admin random rate reset does not write file', data.readJson('ai-random-rate.json')['10001'] === 0.42, JSON.stringify(data.readJson('ai-random-rate.json')))

    const nonAdminRandomRateInvalid = await run(makeSession({
      userId: '12345',
      author: { id: '12345', name: 'member' },
      content: '东雪莲群聊AI概率设置 abc',
      event: { sender: { role: 'member' }, message: [] },
    }))
    t.check('scenario non-admin random rate invalid format is permission-gated first', nonAdminRandomRateInvalid.sent.some(item => String(item).includes('只有群主、群管理员或bot管理员才能管理概率')), JSON.stringify(nonAdminRandomRateInvalid.sent))
    t.check('scenario non-admin random rate invalid does not write file', data.readJson('ai-random-rate.json')['10001'] === 0.42, JSON.stringify(data.readJson('ai-random-rate.json')))

    const groupAdminRandomRateReset = await run(makeSession({
      userId: '12345',
      author: { id: '12345', name: 'member' },
      content: '东雪莲群聊AI概率重置',
      event: { sender: { role: 'admin' }, message: [] },
    }))
    checkSentNonEmpty(t, 'scenario group admin random rate reset accepted', groupAdminRandomRateReset)
    t.check('scenario group admin random rate reset removes current group', data.readJson('ai-random-rate.json')['10001'] === undefined, JSON.stringify(data.readJson('ai-random-rate.json')))

    const voiceRateNonAdmin = await run(makeSession({
      userId: '12345',
      author: { id: '12345', name: 'member' },
      content: '东雪莲群聊语音概率设置 40%',
      event: { sender: { role: 'member' }, message: [] },
    }))
    checkSentNonEmpty(t, 'scenario non-admin voice rate switch rejected with reply', voiceRateNonAdmin)
    t.check('scenario non-admin voice rate switch does not write file', Object.keys(data.readJson('ai-random-voice-rate.json')).length === 0, JSON.stringify(data.readJson('ai-random-voice-rate.json')))

    const groupAdminVoiceRate = await run(makeSession({
      userId: '12345',
      author: { id: '12345', name: 'member' },
      content: '东雪莲群聊语音概率设置 40%',
      event: { sender: { role: 'admin' }, message: [] },
    }))
    checkSentNonEmpty(t, 'scenario group admin voice rate switch accepted', groupAdminVoiceRate)
    t.check('scenario group admin voice rate writes current group', data.readJson('ai-random-voice-rate.json')['10001'] === 0.4, JSON.stringify(data.readJson('ai-random-voice-rate.json')))
    const tts = require('../../lib/media/voice/tts')
    t.check('scenario group admin voice rate is used by random voice trigger', tts.shouldTriggerRandomVoice('10001', () => 0.399) && !tts.shouldTriggerRandomVoice('10001', () => 0.4))

    const currentVoiceRateView = await run(makeSession({ content: '东雪莲群聊语音概率查看' }))
    t.check('scenario voice rate view shows current group value', currentVoiceRateView.sent.some(item => String(item).includes('40%')), JSON.stringify(currentVoiceRateView.sent))

    const directTargetVoiceRate = await run(makeSession({
      isDirect: true,
      guildId: '',
      channelId: 'private-1',
      content: '东雪莲群聊语音概率设置 20002 25%',
    }))
    checkSentNonEmpty(t, 'scenario bot admin target voice rate switch accepted', directTargetVoiceRate)
    t.check('scenario bot admin target voice rate writes requested group', data.readJson('ai-random-voice-rate.json')['20002'] === 0.25, JSON.stringify(data.readJson('ai-random-voice-rate.json')))

    const directTargetVoiceRateView = await run(makeSession({
      isDirect: true,
      guildId: '',
      channelId: 'private-1',
      content: '东雪莲群聊语音概率查看 20002',
    }))
    t.check('scenario target voice rate view shows requested group value', directTargetVoiceRateView.sent.some(item => String(item).includes('25%')), JSON.stringify(directTargetVoiceRateView.sent))

    const targetVoiceRateReset = await run(makeSession({
      isDirect: true,
      guildId: '',
      channelId: 'private-1',
      content: '东雪莲群聊语音概率重置 20002',
    }))
    checkSentNonEmpty(t, 'scenario target voice rate reset accepted', targetVoiceRateReset)
    t.check('scenario target voice rate reset removes requested group', data.readJson('ai-random-voice-rate.json')['20002'] === undefined, JSON.stringify(data.readJson('ai-random-voice-rate.json')))

    t.check('scenario command temp files stay inside data dir', fs.existsSync(path.join(data.dataDir, 'ai-openai-key.txt')))
  })

  await withScenario({ data: { adminUserIds: ['999001'] } }, async ({ data, makeSession, run }) => {
    const oldDefaultAdmin = await run(makeSession({ content: '\u4e1c\u96ea\u83b2\u601d\u8003\u5f00' }))
    checkSentNonEmpty(t, 'scenario custom admin config rejects old default admin', oldDefaultAdmin)
    t.check('scenario custom admin config leaves thinking disabled for old default admin', data.readText('ai-enable-thinking.txt').trim() === 'off')

    const customAdmin = await run(makeSession({
      userId: '999001',
      author: { id: '999001', name: 'custom-admin', nick: 'custom-admin' },
      content: '\u4e1c\u96ea\u83b2\u601d\u8003\u5f00',
    }))
    checkSentNonEmpty(t, 'scenario custom admin config accepts configured admin', customAdmin)
    t.check('scenario custom admin config writes thinking file', data.readText('ai-enable-thinking.txt').trim() === 'on')

    const blacklistConfiguredAdmin = await run(makeSession({ content: '\u7528\u6237\u9ed1\u540d\u5355\u6dfb\u52a0 999001' }))
    checkSentNonEmpty(t, 'scenario user blacklist refuses configured admin id', blacklistConfiguredAdmin)
    t.check('scenario user blacklist does not store configured admin id', !data.readJson('ai-user-blacklist.json').includes('999001'))
  })
}

module.exports = { run }
