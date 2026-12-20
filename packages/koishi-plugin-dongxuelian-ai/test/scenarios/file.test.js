const path = require('path')
const fs = require('fs')
const asyncFs = require('node:fs/promises')
const { withScenario } = require('./_setup')
const { AI_ROOT, reloadPlugin } = require('../fake/file')
const { flushAsync } = require('../fake/koishi')
const { mockFetch } = require('../fake/fetch')
const { checkSentExcludes, checkSentIncludes } = require('../helpers/assert')

function atBot(session, content = '') {
  return `<at id="${session.selfId}"/> ${content}`
}

function findQueuedFileAnalysis(channelKey, messageId) {
  const mediaQueue = require(path.join(AI_ROOT, 'lib', 'media', 'backpressure', 'media-queue.js'))
  const pending = mediaQueue.listPendingMediaTasks('media_file_analysis', 20)
  const running = (mediaQueue.getMediaBackpressureStatus().running || [])
    .filter(task => task && task.kind === 'media_file_analysis')
  return [...pending, ...running]
    .find(task => task && task.channelKey === channelKey && task.messageId === messageId)
}

async function withFetch(mocked, fn) {
  const originalFetch = global.fetch
  const originalWarn = console.warn
  global.fetch = mocked.fetch
  console.warn = () => {}
  try {
    return await fn()
  } finally {
    global.fetch = originalFetch
    console.warn = originalWarn
  }
}

// 通过真实共享消息入口计量磁盘批次，并与逐条提交的场景结果比对。
async function testSceneBatchAndSummaryWhitelist(t) {
  await withScenario({ fakeTimers: true }, async ({ makeSession, data }) => {
    const scene = require('../../lib/routing/group-scene-index')
    const conversation = require('../../lib/conversation')
    const channel = '10001'
    const batchFile = scene.getSceneFilePath(channel)
    const serialFile = scene.getSceneFilePath('serial-reference')
    const whitelist = data.pathFor('summary-whitelist.json')
    const session = makeSession({ guildId: channel, channelId: channel })
    const now = Date.now()
    const seedTime = now - 160 * 11 * 60 * 1000
    const initial = Array.from({ length: 160 }, (_, index) => {
      const ts = seedTime + index * 11 * 60 * 1000
      const messageId = 'old-' + index
      return { id: 'scene-' + messageId, channelKey: channel, startTs: ts, endTs: ts, messageIds: [messageId],
        speakers: ['群友'], speakerCount: 1, snippets: [{ messageId, ts, speakerName: '群友', role: 'user', content: '历史消息' }] }
    })
    fs.mkdirSync(scene.GROUP_SCENE_DIR, { recursive: true })
    const seed = JSON.stringify({ version: 1, updatedAt: seedTime, scenes: initial })
    fs.writeFileSync(batchFile, seed)
    fs.writeFileSync(serialFile, seed)

    const originals = { read: asyncFs.readFile, rename: asyncFs.rename, sync: fs.readFileSync }
    let sceneReads = 0
    let sceneWrites = 0
    let whitelistReads = 0
    asyncFs.readFile = function countSceneRead(file, ...args) {
      if (file === batchFile) sceneReads++
      return originals.read.call(this, file, ...args)
    }
    asyncFs.rename = function countSceneWrite(source, file) {
      if (file === batchFile) sceneWrites++
      return originals.rename.call(this, source, file)
    }
    fs.readFileSync = function countWhitelistRead(file, ...args) {
      if (file === whitelist) whitelistReads++
      return originals.sync.call(this, file, ...args)
    }
    try {
      const entries = Array.from({ length: 60 }, (_, index) => ({
        messageId: 'scene-batch-' + index,
        replyToId: index ? 'scene-batch-' + (index - 1) : '',
        speakerName: '测试成员' + index % 13,
        content: index === 59 ? '批量场景链接 https://private.example/path?token=fixture-hidden' : '批量场景消息 ' + index,
        hasMessageRecordCue: index === 58,
        ts: now,
      }))
      for (const { speakerName, content, ...metadata } of entries) conversation.saveSharedChannelTurn(session, speakerName, content, 'user', metadata)
      const immediate = await scene.readGroupContext(channel, { query: '批量场景链接' })
      t.check('scene batch persists sixty messages in three replacements with four reads including lookup',
        sceneReads === 4 && sceneWrites === 3, JSON.stringify({ sceneReads, sceneWrites }))
      t.check('unchanged summary whitelist is parsed once for sixty plain messages', whitelistReads === 1, String(whitelistReads))
      t.check('scene search sees newly admitted messages and keeps credentials out',
        immediate.includes('批量场景链接') && !immediate.includes('private.example') && !immediate.includes('fixture-hidden'))

      for (const entry of entries) {
        const stored = scene.appendGroupSceneEntry('serial-reference', entry)
        await scene.readGroupContext('serial-reference')
        await stored
      }
      const batch = JSON.parse(originals.sync(batchFile, 'utf8'))
      const serial = JSON.parse(originals.sync(serialFile, 'utf8'))
      batch.scenes.at(-1).channelKey = 'serial-reference'
      t.check('scene batches preserve serial scene merge fields and caps',
        JSON.stringify(batch) === JSON.stringify(serial) && batch.scenes.length === 160
        && batch.scenes.at(-1).snippets.length === 16 && batch.scenes.at(-1).anchors.some(anchor => anchor.type === 'forward'))

      // 验证同一条消息热路径即时识别新增、原子替换、坏文件和删除。
      const updates = [[10001], ['10001'], '{broken', ['10001'], null, ['10001'], 'x'.repeat(256 * 1024 + 1)]
      const expectedCounts = [0, 1, 1, 2, 2, 3, 3]
      for (let index = 0; index < updates.length; index++) {
        const next = updates[index]
        if (next === null) fs.unlinkSync(whitelist)
        else {
          fs.writeFileSync(whitelist + '.tmp', typeof next === 'string' ? next : JSON.stringify(next))
          fs.renameSync(whitelist + '.tmp', whitelist)
        }
        conversation.saveSharedChannelTurn(session, '群友', '白名单测试', 'user', { messageId: 'whitelist-' + index })
        const count = conversation.channelTodayCache.get(channel)?.messages.length || 0
        t.check('summary whitelist immediate membership transition ' + index, count === expectedCounts[index], JSON.stringify({ count }))
      }
      await scene.readGroupContext(channel)
    } finally {
      asyncFs.readFile = originals.read
      asyncFs.rename = originals.rename
      fs.readFileSync = originals.sync
    }
  })
}

// 验证延迟、查询屏障、重试、跨群并行以及卸载后的磁盘恢复。
async function testSceneBatchLifecycle(t) {
  await withScenario({ fakeTimers: true }, async ({ clock, harness }) => {
    const scene = require('../../lib/routing/group-scene-index')
    const file = scene.getSceneFilePath('first')
    const originals = { write: asyncFs.writeFile, rename: asyncFs.rename }
    const commits = []
    let nextWrite
    let nextRenameFailures = 0
    let renameAttempts = 0
    asyncFs.writeFile = async function controlWrite(fileName, ...args) {
      if (fileName === file + '.tmp' && nextWrite) {
        const wait = nextWrite
        nextWrite = null
        await wait
      }
      return originals.write.call(this, fileName, ...args)
    }
    asyncFs.rename = async function trackCommit(temp, destination) {
      if (destination === file) {
        renameAttempts++
        if (nextRenameFailures > 0) {
          nextRenameFailures--
          throw new Error('fixture scene rename failure')
        }
      }
      await originals.rename.call(this, temp, destination)
      if (path.dirname(destination) === path.dirname(file)) commits.push(destination)
    }
    // 生成固定时间的可检索条目。
    const append = (channel, id) => scene.appendGroupSceneEntry(channel, {
      messageId: id, content: '独立标记 ' + id, speakerName: '测试者', ts: Date.now(),
    })
    let release
    try {
      let persisted = false
      const single = append('first', 'single-entry').then(ok => { persisted = ok })
      await clock.tick(249)
      t.check('single scene waits until its deadline', !persisted && !fs.existsSync(file))
      await clock.tick(1)
      await single
      t.check('single scene is durably written at the timer boundary', persisted && commits.length === 1)

      const atBoundary = Array.from({ length: 21 }, (_, index) => append('first', 'border-' + index))
      await Promise.all(atBoundary.slice(0, 20))
      t.check('twenty of twenty-one messages commit before the tail deadline', commits.length === 2)
      await scene.readGroupContext('first')
      await atBoundary[20]
      t.check('twenty-first entry is flushed by immediate lookup', commits.length === 3)

      const beforeIdleSearch = commits.length
      // 读时没有待写队列，之后接收的满批也要等这个查询取完快照。
      const idleLookup = scene.readGroupContext('idle-read', { query: 'afteridle' })
      const idleWrites = Array.from({ length: 20 }, () => append('idle-read', 'afteridle'))
      const idleResult = await idleLookup
      t.check('an idle lookup is ordered before messages admitted after the query',
        !idleResult.includes('afteridle') && commits.length === beforeIdleSearch)
      await Promise.all(idleWrites)

      nextWrite = new Promise(resolve => { release = resolve })
      const before = append('first', 'querybefore')
      const lookup = scene.readGroupContext('first', { query: 'querybefore' })
      const after = append('first', 'queryafter')
      const other = append('other', 'other-group')
      await clock.tick(250)
      await other
      t.check('blocked scene writer does not block another group', commits.includes(scene.getSceneFilePath('other')))
      release()
      const result = await lookup
      t.check('scene lookup boundary sees prior entries and excludes those accepted afterward',
        result.includes('querybefore') && !result.includes('queryafter'), result)
      await Promise.all([before, after])

      nextRenameFailures = 1
      const firstAttempt = renameAttempts
      const retry = append('first', 'retry-once')
      await scene.readGroupContext('first')
      t.check('transient rename retries exactly once', await retry && renameAttempts === firstAttempt + 2)
      const afterRetry = await scene.loadGroupScenes('first')
      t.check('retry does not duplicate snippets', afterRetry.scenes.flatMap(entry => entry.snippets)
        .filter(snippet => snippet.messageId === 'retry-once').length === 1)

      nextRenameFailures = 2
      const failed = append('first', 'failed-twice').then(() => '', error => error.message)
      const next = scene.readGroupContext('first', { query: 'failed-twice' })
      const following = append('first', 'after-failure')
      t.check('persistent failure rejects its batch and does not expose unsaved snippets',
        (await failed).includes('fixture scene rename failure') && !(await next).includes('failed-twice'))
      t.check('persistent failure leaves no temporary snapshot', !fs.existsSync(file + '.tmp'))

      const tail = append('first', 'unload-pending')
      await harness.ctx.emit('dispose')
      t.check('normal unload writes all previously admitted scenes and stops accepting',
        await following && await tail && await append('first', 'after-dispose') === false)
      reloadPlugin()
      const restored = await require('../../lib/routing/group-scene-index').loadGroupScenes('first')
      const ids = restored.scenes.flatMap(entry => entry.snippets).map(snippet => snippet.messageId)
      t.check('cold restart reads the final parseable snapshot in original order',
        ids.includes('unload-pending') && ids.indexOf('after-failure') < ids.indexOf('unload-pending')
        && !ids.includes('failed-twice') && !ids.includes('after-dispose'))
      await flushAsync()
    } finally {
      release?.()
      asyncFs.writeFile = originals.write
      asyncFs.rename = originals.rename
    }
  })
}

async function run(t) {
  t.section('scenario: file history and natural reading')
  await testSceneBatchAndSummaryWhitelist(t)
  await testSceneBatchLifecycle(t)

  await withScenario({}, async ({ makeSession, run, data }) => {
    const session = makeSession({
      content: '',
      messageId: 'file-private-silent-1',
      isDirect: true,
      guildId: undefined,
      channelId: undefined,
      event: { sender: { role: 'member' }, message: [{ type: 'file', data: { name: '私聊文件.txt', file: 'private-file-token', size: 12, mime: 'text/plain' } }] },
    })
    const result = await run(session, { flushTicks: 20 })
    const store = require(path.join(AI_ROOT, 'lib', 'media', 'file', 'file-store.js'))
    const conversation = require(path.join(AI_ROOT, 'lib', 'conversation.js'))
    const channelKey = conversation.getChannelKey(session)
    const entry = await store.getFileEntry(channelKey, 'file-private-silent-1')
    t.check('scenario private pure file uses user-isolated channel key', channelKey === `private:${session.userId}`, channelKey)
    t.check('scenario private pure file stores metadata', entry && entry.fileName === '私聊文件.txt' && entry.fileId === 'private-file-token', JSON.stringify(entry))
    t.check('scenario private pure file stays silent', result.sent.length === 0, JSON.stringify(result.sent))
    const fileHistoryNames = fs.readdirSync(data.pathFor('file-history'))
    t.check('scenario private pure file history uses safe filename', fileHistoryNames.includes(`private_${session.userId}.json`) && !fileHistoryNames.some(name => String(name).includes(':')), JSON.stringify(fileHistoryNames))
  })

  await withScenario({}, async ({ makeSession, data }) => {
    const store = require(path.join(AI_ROOT, 'lib', 'media', 'file', 'file-store.js'))
    const conversation = require(path.join(AI_ROOT, 'lib', 'conversation.js'))
    await store.storeFile('private', 'legacy-private-a', {
      fileName: 'A-user.txt',
      fileSize: 1,
      mimeType: 'text/plain',
      ext: 'txt',
      fileId: 'legacy-a',
      conversationKey: 'private::user-a',
      userId: 'user-a',
      skipped: false,
    })
    await store.storeFile('private', 'legacy-private-b', {
      fileName: 'B-user.txt',
      fileSize: 1,
      mimeType: 'text/plain',
      ext: 'txt',
      fileId: 'legacy-b',
      conversationKey: 'private::user-b',
      userId: 'user-b',
      skipped: false,
    })
    const sessionA = makeSession({ isDirect: true, guildId: undefined, channelId: undefined, userId: 'user-a', author: { id: 'user-a', name: 'A' } })
    const keyA = conversation.getChannelKey(sessionA)
    const recentA = await store.getRecentFiles(keyA, 10)
    t.check('scenario legacy private file history is readable for same direct user', recentA.some(file => file.messageId === 'legacy-private-a'), JSON.stringify(recentA))
    t.check('scenario legacy private file history does not cross direct users', recentA.every(file => file.userId === 'user-a'), JSON.stringify(recentA))
    t.check('scenario file history legacy private store remains readable', fs.existsSync(data.pathFor('file-history', 'private.json')), JSON.stringify(fs.readdirSync(data.pathFor('file-history'))))
  })

  await withScenario({}, async ({ makeSession, run, data }) => {
    const incidentPath = data.pathFor('incident-files', 'amis-public.txt')
    await fs.promises.mkdir(path.dirname(incidentPath), { recursive: true })
    await fs.promises.writeFile(incidentPath, '真实内容：爱弥斯是联络员，不是星穹铁道角色；不准按文件名猜。\n重点：临时模拟必须读文件。', 'utf8')

    const mocked = mockFetch([
      { json: { choices: [{ message: { content: '呀吼～文件里说了什么呀？我还没看到呢！' } }] } },
      { json: { choices: [{ message: { content: 'NO' } }] } },
      { json: { choices: [{ message: { content: '呀吼～文件里说的是爱弥斯新角色技能介绍。' } }] } },
    ])
    const originalFetch = global.fetch
    const originalWarn = console.warn
    global.fetch = mocked.fetch
    console.warn = () => {}
    try {
      const api = require(path.join(AI_ROOT, 'lib', 'core', 'api.js'))
      const originalCallGetFile = api.callGetFile
      api.callGetFile = async id => String(id) === '945276682' ? { file: incidentPath } : null
      try {
        const beforeSession = makeSession({
          content: '这个文件里说了什么',
          messageId: 'incident-0505-before-file',
          isDirect: true,
          guildId: undefined,
          channelId: undefined,
          event: { sender: { role: 'member' }, message: [{ type: 'text', attrs: { content: '这个文件里说了什么' } }] },
        })
        const beforeResult = await run(beforeSession, { flushTicks: 80 })
        await beforeSession.waitForSend(message => String(message).includes('还没看到'), 10000)
        t.check('scenario incident no-file question asks naturally instead of guessing', beforeResult.sent.some(message => String(message).includes('还没看到')), JSON.stringify(beforeResult.sent))

        const fileSession = makeSession({
          content: '',
          messageId: '945276682',
          isDirect: true,
          guildId: undefined,
          channelId: undefined,
          event: { sender: { role: 'member' }, message: [{ type: 'file', data: { name: '3.3版本-爱弥斯-公用.txt', file: '3.3版本-爱弥斯-公用.txt', size: 0, mime: '' } }] },
        })
        const fileResult = await run(fileSession, { flushTicks: 20 })
        t.check('scenario incident pure private file remains silent', fileResult.sent.length === 0, JSON.stringify(fileResult.sent))

        const followSession = makeSession({
          content: '这个文件里面的内容是什么',
          messageId: 'incident-0505-follow-up',
          isDirect: true,
          guildId: undefined,
          channelId: undefined,
          event: { sender: { role: 'member' }, message: [{ type: 'text', attrs: { content: '这个文件里面的内容是什么' } }] },
        })
        const followResult = await run(followSession, { flushTicks: 200 })
        await followSession.waitForSend(message => String(message).includes('媒体分析队列'), 10000)
        checkSentIncludes(t, 'scenario incident file follow-up queues media analysis', followResult, '媒体分析队列')
        checkSentIncludes(t, 'scenario incident file follow-up tells user to retry later', followResult, '稍后再读取')
        const queued = findQueuedFileAnalysis(`private:${followSession.userId}`, '945276682')
        t.check('scenario incident file follow-up enqueues S6 file analysis',
          queued && queued.kind === 'media_file_analysis' && ['pending', 'running'].includes(queued.status) &&
            queued.fileId === '3.3版本-爱弥斯-公用.txt' &&
            queued.payload && queued.payload.fileName === '3.3版本-爱弥斯-公用.txt' &&
            queued.payload.fileSize === 0 && queued.payload.ext === 'txt' &&
            queued.payload.userId === followSession.userId,
          JSON.stringify(queued))
        checkSentExcludes(t, 'scenario incident file follow-up does not leak unanalyzed file content', followResult, '爱弥斯是联络员')
        checkSentExcludes(t, 'scenario incident file follow-up does not include anti-guessing content before analysis', followResult, '不准按文件名猜')
        checkSentExcludes(t, 'scenario incident file follow-up does not hallucinate skill intro', followResult, '技能介绍')
        t.check('scenario incident file follow-up does not ask model to retell queued evidence',
          !mocked.calls.some(call => (call.requestBody?.messages || []).some(item => String(item.content || '').includes('爱弥斯是联络员'))),
          JSON.stringify(mocked.calls.map(call => call.requestBody?.messages?.slice(-3))))
      } finally {
        api.callGetFile = originalCallGetFile
      }
    } finally {
      global.fetch = originalFetch
      console.warn = originalWarn
    }
  })

  await withScenario({}, async ({ makeSession, run, data }) => {
    const firstPath = data.pathFor('incident-files', 'old-plan.md')
    const latestPath = data.pathFor('incident-files', 'agent-route-plan.md')
    await fs.promises.mkdir(path.dirname(firstPath), { recursive: true })
    await fs.promises.writeFile(firstPath, '旧文件内容：不要读取这一份。', 'utf8')
    await fs.promises.writeFile(latestPath, '真实内容：行动路由要先读取用户上传文件，不准把工具计划当回复发出去。', 'utf8')

    const mocked = mockFetch([
      { json: { choices: [{ message: { content: 'web_fetch url https://example.com/2026-05-24-Agent行动路由文件发送与Cron提醒待审核方案.md' } }] } },
    ])
    const originalFetch = global.fetch
    const originalWarn = console.warn
    global.fetch = mocked.fetch
    console.warn = () => {}
    try {
      const api = require(path.join(AI_ROOT, 'lib', 'core', 'api.js'))
      const originalCallGetFile = api.callGetFile
      const requestedIds = []
      api.callGetFile = async id => {
        requestedIds.push(String(id))
        if (String(id) === 'old-file-id') return { file: firstPath }
        if (String(id) === 'latest-file-id') return { file: latestPath }
        return null
      }
      try {
        await run(makeSession({
          content: '',
          messageId: 'old-file-id',
          isDirect: true,
          guildId: undefined,
          channelId: undefined,
          event: { sender: { role: 'member' }, message: [{ type: 'file', data: { name: '旧计划.md', file: 'old-file-id', size: 0, mime: 'text/markdown' } }] },
        }), { flushTicks: 20 })
        await run(makeSession({
          content: '',
          messageId: 'latest-file-id',
          isDirect: true,
          guildId: undefined,
          channelId: undefined,
          event: { sender: { role: 'member' }, message: [{ type: 'file', data: { name: '2026-05-24-Agent行动路由文件发送与Cron提醒待审核方案.md', file: 'latest-file-id', size: 0, mime: 'text/markdown' } }] },
        }), { flushTicks: 20 })

        const followSession = makeSession({
          content: '这里面说了啥',
          messageId: 'latest-file-follow-up',
          isDirect: true,
          guildId: undefined,
          channelId: undefined,
          event: { sender: { role: 'member' }, message: [{ type: 'text', attrs: { content: '这里面说了啥' } }] },
        })
        const followResult = await run(followSession, { flushTicks: 220 })
        await followSession.waitForSend(message => String(message).includes('媒体分析队列'), 10000)
        checkSentIncludes(t, 'scenario short file follow-up queues latest uploaded file', followResult, '媒体分析队列')
        checkSentIncludes(t, 'scenario short file follow-up tells user to retry later', followResult, '稍后再读取')
        const queued = findQueuedFileAnalysis(`private:${followSession.userId}`, 'latest-file-id')
        t.check('scenario short file follow-up enqueues latest uploaded file',
          queued && queued.kind === 'media_file_analysis' && ['pending', 'running'].includes(queued.status) &&
            queued.fileId === 'latest-file-id' &&
            queued.payload && queued.payload.fileName === '2026-05-24-Agent行动路由文件发送与Cron提醒待审核方案.md' &&
            queued.payload.fileSize === 0 && queued.payload.ext === 'md' &&
            queued.payload.userId === followSession.userId,
          JSON.stringify(queued))
        checkSentExcludes(t, 'scenario short file follow-up does not leak unanalyzed file content', followResult, '真实内容：行动路由要先读取用户上传文件')
        checkSentExcludes(t, 'scenario short file follow-up never sends web_fetch plan', followResult, 'web_fetch url')
        t.check('scenario short file follow-up queues latest file id without sync download', !requestedIds.includes('latest-file-id'), JSON.stringify(requestedIds))
        t.check('scenario short file follow-up avoids sync downloading older file', !requestedIds.includes('old-file-id'), JSON.stringify(requestedIds))
        t.check('scenario short file follow-up does not ask model to retell evidence', mocked.calls.length === 1, JSON.stringify(mocked.calls.map(call => call.requestBody?.messages || [])))
      } finally {
        api.callGetFile = originalCallGetFile
      }
    } finally {
      global.fetch = originalFetch
      console.warn = originalWarn
    }
  })

  await withScenario({}, async ({ makeSession, run }) => {
    const mocked = mockFetch([
      { json: { choices: [{ message: { content: '这个文件大概是在讲说课流程。' } }] } },
    ])
    await withFetch(mocked, async () => {
      const session = makeSession({
        content: '文件里面说了什么',
        messageId: 'file-text-segment-fallback',
        isDirect: true,
        guildId: undefined,
        channelId: undefined,
        event: { sender: { role: 'member' }, message: [{ type: 'text', data: {}, attrs: { content: '文件里面说了什么' } }] },
      })
      const result = await run(session, { flushTicks: 120 })
      await session.waitForSend(message => String(message).includes('这个文件大概'))
      checkSentIncludes(t, 'scenario text attrs segment still reaches chat', result, '这个文件大概')
      t.check('scenario text attrs segment preserves user content for model', mocked.calls[0]?.requestBody?.messages?.some(item => String(item.content || '').includes('文件里面说了什么')), JSON.stringify(mocked.calls[0]?.requestBody?.messages || []))
    })
  })

  await withScenario({}, async ({ makeSession, run }) => {
    const mocked = mockFetch([
      { json: { choices: [{ message: { content: '', tool_calls: [{ id: 'tc-file', type: 'function', function: { name: 'analyze_file', arguments: '{}' } }] } }] } },
      { json: { choices: [{ message: { content: '第二条是课堂安排。' } }] } },
    ])
    await withFetch(mocked, async () => {
      const session = makeSession({
        content: '文件第二条是什么',
        messageId: 'file-natural-chat-tool',
        isDirect: true,
        guildId: undefined,
        channelId: undefined,
        event: { sender: { role: 'member' }, message: [{ type: 'text', attrs: { content: '文件第二条是什么' } }] },
      })
      const store = require(path.join(AI_ROOT, 'lib', 'media', 'file', 'file-store.js'))
      const conversation = require(path.join(AI_ROOT, 'lib', 'conversation.js'))
      const channelKey = conversation.getChannelKey(session)
      await store.storeFile(channelKey, 'natural-file-1', {
        fileName: '说课.md',
        fileSize: 20,
        mimeType: 'text/markdown',
        ext: 'md',
        url: '',
        fileId: 'file-token-natural',
        conversationKey: conversation.getConversationKey(session),
        userId: session.userId,
        skipped: false,
      })
      await store.markFileAnalyzed(channelKey, 'natural-file-1', '[用户上传文件: 说课.md]\n---文件内容开始---\n说课流程\n课堂安排\n---文件内容结束---')
      const result = await run(session, { flushTicks: 160 })
      await session.waitForSend(message => String(message).includes('第二条是课堂安排'), 10000)
      checkSentIncludes(t, 'scenario natural file follow-up answers concrete file question', result, '第二条是课堂安排')
      checkSentExcludes(t, 'scenario natural file follow-up does not use fixed summary', result, '内容大致是')
      checkSentExcludes(t, 'scenario natural file follow-up hides wrapper', result, '---文件内容开始---')
      const firstTools = mocked.calls[0]?.requestBody?.tools || []
      t.check('scenario natural file follow-up exposes analyze_file tool', firstTools.some(item => item.function?.name === 'analyze_file'), JSON.stringify(firstTools))
      const secondMessages = mocked.calls[1]?.requestBody?.messages || []
      t.check('scenario natural file follow-up retells from file evidence', mocked.calls.length === 2 && secondMessages.some(item => item.role === 'tool' && String(item.content || '').includes('课堂安排')), JSON.stringify(mocked.calls.map(call => call.requestBody?.messages || [])))
      t.check('scenario natural file follow-up keeps anti-guess guard as system hint', secondMessages.some(item => item.role === 'system' && String(item.content || '').includes('只能依据') && String(item.content || '').includes('不要按文件名') && String(item.content || '').includes('原始用户问题')), JSON.stringify(secondMessages))
    })
  })

  await withScenario({}, async ({ makeSession, run }) => {
    const mocked = mockFetch([
      { json: { choices: [{ message: { content: '', tool_calls: [{ id: 'tc-file-multiple', type: 'function', function: { name: 'analyze_file', arguments: '{}' } }] } }] } },
    ])
    await withFetch(mocked, async () => {
      const session = makeSession({
        content: '这些材料分别是什么',
        messageId: 'file-terminal-multiple',
        isDirect: true,
        guildId: undefined,
        channelId: undefined,
        event: { sender: { role: 'member' }, message: [{ type: 'text', attrs: { content: '这些材料分别是什么' } }] },
      })
      const store = require(path.join(AI_ROOT, 'lib', 'media', 'file', 'file-store.js'))
      const conversation = require(path.join(AI_ROOT, 'lib', 'conversation.js'))
      const channelKey = conversation.getChannelKey(session)
      for (const [messageId, fileName] of [['multi-file-a', 'A计划.txt'], ['multi-file-b', 'B计划.txt']]) {
        await store.storeFile(channelKey, messageId, {
          fileName,
          fileSize: 20,
          mimeType: 'text/plain',
          ext: 'txt',
          url: '',
          fileId: `${messageId}-token`,
          conversationKey: conversation.getConversationKey(session),
          userId: session.userId,
          skipped: false,
        })
        await store.markFileAnalyzed(channelKey, messageId, `[用户上传文件: ${fileName}]\n---文件内容开始---\n${fileName} 的正文\n---文件内容结束---`)
      }
      const result = await run(session, { flushTicks: 160 })
      await session.waitForSend(message => String(message).includes('可能相关的文件'), 10000)
      checkSentIncludes(t, 'scenario terminal multiple file evidence asks visible clarification', result, '可能相关的文件')
      checkSentIncludes(t, 'scenario terminal multiple file evidence includes file names', result, 'A计划.txt')
      checkSentExcludes(t, 'scenario terminal multiple file evidence hides message ids', result, 'messageId')
      checkSentExcludes(t, 'scenario terminal multiple file evidence hides tool instruction', result, '再次调用')
      t.check('scenario terminal multiple file evidence does not ask model to retell failure', mocked.calls.length === 1, JSON.stringify(mocked.calls.map(call => call.requestBody?.messages || [])))
    })
  })

  await withScenario({}, async ({ makeSession, run, data }) => {
    data.writeJson('ai-tool-config.json', {
      version: 2,
      channels: {
        qq: { enabled: true, tools: { get_current_time: true, calculate: true, analyze_file: false, create_reminder: false } },
        dashboard: { enabled: true, tools: {} },
      },
      autoRoute: { qq: { enabled: false }, dashboard: { enabled: false } },
      dangerousPolicy: 'confirm',
      enabledSkills: [],
      readFileRoots: [],
    })
    try { require(path.join(AI_ROOT, 'lib', 'agent', 'config.js')).resetAgentConfigCache() } catch {}
    const mocked = mockFetch([
      { json: { choices: [{ message: { content: '', tool_calls: [{ id: 'tc-file-disabled', type: 'function', function: { name: 'analyze_file', arguments: '{}' } }] } }] } },
      { json: { choices: [{ message: { content: '这个渠道现在没开读文件工具。' } }] } },
    ])
    await withFetch(mocked, async () => {
      const session = makeSession({
        content: '文件里面说了什么',
        messageId: 'file-tool-disabled',
        isDirect: true,
        guildId: undefined,
        channelId: undefined,
        event: { sender: { role: 'member' }, message: [{ type: 'text', attrs: { content: '文件里面说了什么' } }] },
      })
      const store = require(path.join(AI_ROOT, 'lib', 'media', 'file', 'file-store.js'))
      const conversation = require(path.join(AI_ROOT, 'lib', 'conversation.js'))
      const channelKey = conversation.getChannelKey(session)
      await store.storeFile(channelKey, 'disabled-file-1', {
        fileName: '禁用后不应读取.md',
        fileSize: 20,
        mimeType: 'text/markdown',
        ext: 'md',
        url: '',
        fileId: 'file-token-disabled',
        conversationKey: conversation.getConversationKey(session),
        userId: session.userId,
        skipped: false,
      })
      await store.markFileAnalyzed(channelKey, 'disabled-file-1', '[用户上传文件: 禁用后不应读取.md]\n---文件内容开始---\nSECRET_DISABLED_FILE_CONTENT\n---文件内容结束---')
      const result = await run(session, { flushTicks: 160 })
      await session.waitForSend(message => String(message).includes('没开读文件工具'), 10000)
      const firstTools = mocked.calls[0]?.requestBody?.tools || []
      t.check('scenario disabled analyze_file is hidden from chat tools', !firstTools.some(item => item.function?.name === 'analyze_file'), JSON.stringify(firstTools))
      const toolMessages = mocked.calls[1]?.requestBody?.messages?.filter(item => item.role === 'tool') || []
      t.check('scenario disabled analyze_file tool_call is rejected before execution', toolMessages.some(item => String(item.content || '').includes('当前渠道未启用')), JSON.stringify(toolMessages))
      checkSentExcludes(t, 'scenario disabled analyze_file does not leak file content', result, 'SECRET_DISABLED_FILE_CONTENT')
    })
  })

  await withScenario({}, async ({ makeSession, run, data }) => {
    const session = makeSession({
      content: '',
      messageId: 'file-empty-1',
      event: {
        sender: { role: 'member' },
        message: [{ type: 'file', data: { name: 'notes.txt', file: 'file-token-1', size: 12, mime: 'text/plain' } }],
      },
    })
    const result = await run(session, { flushTicks: 20 })
    const store = require(path.join(AI_ROOT, 'lib', 'media', 'file', 'file-store.js'))
    const entry = await store.getFileEntry(session.guildId, 'file-empty-1')
    t.check('scenario empty group file stores metadata before early return', entry && entry.fileName === 'notes.txt' && entry.fileId === 'file-token-1', JSON.stringify(entry))
    const conversation = require(path.join(AI_ROOT, 'lib', 'conversation.js'))
    const shared = conversation.channelSharedCache.get(session.guildId) || []
    t.check('scenario empty group file enters shared context anchor', shared.some(item => String(item.content || '').includes('[文件: notes.txt')), JSON.stringify(shared))
    const sceneIndex = require(path.join(AI_ROOT, 'lib', 'routing', 'group-scene-index.js'))
    const note = sceneIndex.buildActiveGroupSceneNote(session.guildId, shared, session.userId, { currentText: '太大了' })
    t.check('scenario file anchor appears in active group scene', note.includes('notes.txt') && note.includes('当前群聊现场'), note)
    t.check('scenario empty group file does not send proactive reply', result.sent.length === 0, JSON.stringify(result.sent))
    t.check('scenario file history file created', fs.existsSync(data.pathFor('file-history', `${session.guildId}.json`)), data.dataDir)
  })

  await withScenario({}, async ({ makeSession, data }) => {
    const session = makeSession({ guildId: 'scene-forward-1', channelId: 'scene-forward-1', userId: 'sender-1' })
    const sceneIndex = require(path.join(AI_ROOT, 'lib', 'routing', 'group-scene-index.js'))
    const forwardEntry = {
      userId: session.userId,
      speakerName: '转发者',
      content: '【转发消息：霉雨：网易云能听周杰伦了；璃夏：真的吗】',
      role: 'user',
      messageId: 'forward-scene-msg-1',
      hasMessageRecordCue: true,
      ts: Date.now(),
    }
    await sceneIndex.appendGroupSceneEntry(session.guildId, forwardEntry)
    const sceneData = await sceneIndex.loadGroupScenes(session.guildId)
    const latest = (sceneData.scenes || []).slice(-1)[0]
    const note = sceneIndex.buildActiveGroupSceneNote(session.guildId, [forwardEntry], session.userId, { currentText: '这段什么意思' })
    t.check('scenario forward record is marked as external material in active scene', note.includes('合并转发材料') && note.includes('里面的昵称不是本群当前发言人'), note)
    t.check('scenario forward record does not count as current scene speaker', latest && Array.isArray(latest.speakers) && !latest.speakers.includes('转发者') && latest.speakerCount === 0, JSON.stringify(latest))
    t.check('scenario forward record keeps forward anchor for retrieval without raw speaker promotion', latest && (latest.anchors || []).some(anchor => anchor.type === 'forward' && anchor.label === '合并转发'), JSON.stringify(latest))
  })

  await withScenario({}, async ({ makeSession, run }) => {
    const session = makeSession({
      content: '[CQ:file,file=lesson.md,name=说课.md,size=18,url=https://example.test/lesson.md]',
      messageId: 'file-cq-only-1',
      event: { sender: { role: 'member' }, message: [] },
    })
    const result = await run(session, { flushTicks: 20 })
    const store = require(path.join(AI_ROOT, 'lib', 'media', 'file', 'file-store.js'))
    const entry = await store.getFileEntry(session.guildId, 'file-cq-only-1')
    t.check('scenario CQ content-only file stores metadata', entry && entry.fileName === '说课.md' && entry.fileId === 'lesson.md', JSON.stringify(entry))
    t.check('scenario CQ content-only file stays silent in group', result.sent.length === 0, JSON.stringify(result.sent))
  })

  await withScenario({}, async ({ makeSession, run }) => {
    const session = makeSession({
      content: '',
      messageId: 'file-elements-1',
      elements: [{ type: 'file', attrs: { name: '课件.txt', file: 'file-token-elements', size: 20, mime: 'text/plain' } }],
      event: { sender: { role: 'member' }, message: { elements: [{ type: 'file', attrs: { name: '课件.txt', file: 'file-token-elements', size: 20, mime: 'text/plain' } }] } },
    })
    const result = await run(session, { flushTicks: 20 })
    const store = require(path.join(AI_ROOT, 'lib', 'media', 'file', 'file-store.js'))
    const entry = await store.getFileEntry(session.guildId, 'file-elements-1')
    t.check('scenario Koishi elements file stores metadata', entry && entry.fileName === '课件.txt' && entry.fileId === 'file-token-elements', JSON.stringify(entry))
    t.check('scenario Koishi elements file stays silent in group', result.sent.length === 0, JSON.stringify(result.sent))
  })

  await withScenario({}, async ({ makeSession, run }) => {
    const session = makeSession({
      content: '',
      messageId: 'file-mixed-sources-1',
      elements: [{ type: 'file', attributes: { name: '混合来源.txt', file: 'file-token-mixed', size: 30, mime: 'text/plain' } }],
      event: { sender: { role: 'member' }, message: [{ type: 'text', attrs: { content: '' } }] },
    })
    const result = await run(session, { flushTicks: 20 })
    const store = require(path.join(AI_ROOT, 'lib', 'media', 'file', 'file-store.js'))
    const entry = await store.getFileEntry(session.guildId, 'file-mixed-sources-1')
    t.check('scenario mixed segment sources file stores metadata', entry && entry.fileName === '混合来源.txt' && entry.fileId === 'file-token-mixed', JSON.stringify(entry))
    t.check('scenario mixed segment sources file stays silent in group', result.sent.length === 0, JSON.stringify(result.sent))
  })

  await withScenario({}, async ({ makeSession, run }) => {
    const fileSession = makeSession({
      content: '',
      messageId: 'file-read-1',
      event: {
        sender: { role: 'member' },
        message: [{ type: 'file', data: { name: 'plan.txt', file: 'file-token-2', size: 20, mime: 'text/plain' } }],
      },
    })
    await run(fileSession, { flushTicks: 20 })
    const store = require(path.join(AI_ROOT, 'lib', 'media', 'file', 'file-store.js'))
    await store.markFileAnalyzed(fileSession.guildId, 'file-read-1', '[用户上传文件: plan.txt]\n---文件内容开始---\n第一行计划\n第二行细节\n---文件内容结束---')

    const readerSession = makeSession({
      content: atBot(fileSession, '读文件'),
      messageId: 'file-read-command',
    })
    const result = await run(readerSession, { flushTicks: 80 })
    await readerSession.waitForSend(message => String(message).includes('plan.txt'))
    checkSentIncludes(t, 'scenario read file command sends natural summary', result, 'plan.txt 的内容大致是')
    checkSentExcludes(t, 'scenario read file command hides wrapper start', result, '---文件内容开始---')
    checkSentExcludes(t, 'scenario read file command hides wrapper label', result, '[用户上传文件:')
  })

  await withScenario({}, async ({ makeSession, run }) => {
    const mocked = mockFetch([
      { json: { choices: [{ message: { content: 'NO' } }] } },
      { json: { choices: [{ message: { content: '文件里说先做 A，再补 B。' } }] } },
    ])
    await withFetch(mocked, async () => {
      const session = makeSession({
        content: atBot(makeSession(), '刚才那个文件总结一下'),
        messageId: 'file-agent-ask',
      })
      const store = require(path.join(AI_ROOT, 'lib', 'media', 'file', 'file-store.js'))
      await store.storeFile(session.guildId, 'file-agent-1', {
        fileName: 'plan.txt',
        fileSize: 20,
        mimeType: 'text/plain',
        ext: 'txt',
        url: '',
        fileId: 'file-token-3',
        conversationKey: `${session.guildId}:${session.userId}`,
        userId: session.userId,
        skipped: false,
      })
      await store.markFileAnalyzed(session.guildId, 'file-agent-1', '[用户上传文件: plan.txt]\n---文件内容开始---\n先做 A\n再补 B\n---文件内容结束---')
      const result = await run(session, { flushTicks: 120 })
      await session.waitForSend(message => String(message).includes('先做 A'), 10000)
      checkSentIncludes(t, 'scenario file follow-up can be answered by model from evidence', result, '先做 A')
      checkSentExcludes(t, 'scenario file follow-up does not use fixed summary', result, '内容大致是')
      checkSentExcludes(t, 'scenario file follow-up hides wrapper', result, '---文件内容开始---')
      const evidencePrompt = JSON.stringify(mocked.calls[1]?.requestBody?.messages || [])
      t.check('scenario file follow-up retells evidence through model', mocked.calls.length === 2 && evidencePrompt.includes('先做 A') && evidencePrompt.includes('只能依据'), JSON.stringify(mocked.calls.map(call => call.requestBody?.messages || [])))
      t.check('scenario file follow-up anti-guess prompt is system role', (mocked.calls[1]?.requestBody?.messages || []).some(item => item.role === 'system' && String(item.content || '').includes('原始用户问题')), JSON.stringify(mocked.calls[1]?.requestBody?.messages || []))
    })
  })

  await withScenario({}, async ({ makeSession, run }) => {
    const mocked = mockFetch([
      { json: { choices: [{ message: { content: '', tool_calls: [{ id: 'tc-context', type: 'function', function: { name: 'read_group_context', arguments: '{"query":"8.52MB 太大 生成 卡死","maxAgeMinutes":30}' } }] } }] } },
      { json: { choices: [{ message: { content: '8.52MB 那个文件确实偏大，刚才你们是在担心生成会卡。' } }] } },
    ])
    await withFetch(mocked, async () => {
      const conversation = require(path.join(AI_ROOT, 'lib', 'conversation.js'))
      const base = { guildId: '10001', channelId: '10001', selfId: '90000' }
      conversation.saveSharedChannelTurn({ ...base, userId: 'u-a', author: { id: 'u-a' } }, 'ㅤ', '[文件: voice.zip 8.52MB]', 'user', { messageId: 'ctx-file-1' })
      conversation.saveSharedChannelTurn({ ...base, userId: 'u-b', author: { id: 'u-b' } }, '水落烟雨', '希望能生成吧', 'user', { messageId: 'ctx-file-2' })
      conversation.saveSharedChannelTurn({ ...base, userId: 'u-b', author: { id: 'u-b' } }, '水落烟雨', '感觉很大概率卡死', 'user', { messageId: 'ctx-file-3' })
      await new Promise(resolve => setImmediate(resolve))
      const session = makeSession({
        content: atBot(makeSession(), '那个会卡吗'),
        messageId: 'file-context-ask',
      })
      const result = await run(session, { flushTicks: 160 })
      await session.waitForSend(message => String(message).includes('8.52MB'))
      checkSentIncludes(t, 'scenario read_group_context tool answers old file follow-up', result, '8.52MB')
      const calls = mocked.calls
      t.check('scenario read_group_context is exposed to chat model', calls[0]?.requestBody?.tools?.some(item => item.function?.name === 'read_group_context'), JSON.stringify(calls[0]?.requestBody?.tools || []))
      const toolMessages = calls[1]?.requestBody?.messages?.filter(item => item.role === 'tool') || []
      t.check('scenario read_group_context returns old file scene as tool result', toolMessages.some(item => String(item.content || '').includes('voice.zip') && String(item.content || '').includes('卡死')), JSON.stringify(toolMessages))
    })
  })

  await withScenario({}, async ({ makeSession, run, data }) => {
    data.writeJson('ai-tool-config.json', {
      version: 2,
      channels: {
        qq: { enabled: true, tools: { create_uploaded_file_variant: true, read_group_context: true, analyze_file: true } },
        dashboard: { enabled: true, tools: {} },
      },
      autoRoute: { qq: { enabled: false }, dashboard: { enabled: false } },
      dangerousPolicy: 'auto',
      enabledSkills: [],
      readFileRoots: [],
    })
    try { require(path.join(AI_ROOT, 'lib', 'agent', 'config.js')).resetAgentConfigCache() } catch {}
    const sourcePath = data.pathFor('uploaded-files', 'amis-public.txt')
    await fs.promises.mkdir(path.dirname(sourcePath), { recursive: true })
    await fs.promises.writeFile(sourcePath, '爱弥斯文件正文', 'utf8')
    const mocked = mockFetch([
      { json: { choices: [{ message: { content: '', tool_calls: [{ id: 'tc-file-variant', type: 'function', function: { name: 'create_uploaded_file_variant', arguments: '{"name":"1","sendBack":true}' } }] } }] } },
      { json: { choices: [{ message: { content: '已经改名发回去了。' } }] } },
    ])
    await withFetch(mocked, async () => {
      const store = require(path.join(AI_ROOT, 'lib', 'media', 'file', 'file-store.js'))
      const groupSession = makeSession({
        content: atBot(makeSession(), '把刚刚这个文件标题重命名为1然后发给我'),
        messageId: 'file-variant-ask',
      })
      await store.storeFile(groupSession.guildId, 'file-variant-source', {
        fileName: '3.3版本-爱弥斯-公用.txt',
        fileSize: 24,
        mimeType: 'text/plain',
        ext: 'txt',
        url: '',
        fileId: 'file-variant-token',
        conversationKey: groupSession.guildId,
        userId: groupSession.userId,
        skipped: false,
      })
      await store.setLocalPath(groupSession.guildId, 'file-variant-source', sourcePath)
      const chatTools = require(path.join(AI_ROOT, 'lib', 'chat', 'chat-tools.js'))
      t.check('scenario uploaded file variant exposes chat tool for rename intent', chatTools.getChatToolDefinitions({ userText: '把刚刚这个文件标题重命名为1然后发给我' }).some(item => item.function?.name === 'create_uploaded_file_variant'))
      t.check('scenario uploaded file variant exposes chat tool without file-word heuristic', chatTools.getChatToolDefinitions({ userText: '把刚才那个 PDF 另存成 1 发回来' }).some(item => item.function?.name === 'create_uploaded_file_variant'))
      t.check('scenario uploaded file variant exposes chat tool for docx intent', chatTools.getChatToolDefinitions({ userText: '把刚才那个 docx 重命名成 1 发回来' }).some(item => item.function?.name === 'create_uploaded_file_variant'))
      t.check('scenario uploaded file variant exposes chat tool for pptx intent', chatTools.getChatToolDefinitions({ userText: '把刚才那个 pptx 改名成 1 发给我' }).some(item => item.function?.name === 'create_uploaded_file_variant'))
      t.check('scenario uploaded file variant stays hidden for random replies', !chatTools.getChatToolDefinitions({ userText: '把刚才那个 PDF 另存成 1 发回来', randomTriggered: true }).some(item => item.function?.name === 'create_uploaded_file_variant'))
      const sendFileTool = require(path.join(AI_ROOT, 'lib', 'agent', 'tools', 'send-file-to-user.js'))
      const originalExecute = sendFileTool.execute
      const uploadCalls = []
      sendFileTool.execute = async (params, context = {}) => originalExecute(params, {
        ...context,
        callOneBot: async (action, callParams) => {
          uploadCalls.push({ action, params: callParams })
          return { ok: true }
        },
      })
      try {
        const result = await run(groupSession, { flushTicks: 160 })
        await groupSession.waitForSend(message => String(message).includes('已经改名发回去了'), 10000)
        checkSentIncludes(t, 'scenario uploaded file variant natural reply', result, '已经改名发回去了')
        const toolMessages = mocked.calls[1]?.requestBody?.messages?.filter(item => item.role === 'tool') || []
        t.check('scenario uploaded file variant creates 1.txt copy', toolMessages.some(item => /1\.txt/.test(String(item.content || ''))), JSON.stringify(toolMessages))
        t.check('scenario uploaded file variant infers group upload target', uploadCalls.some(call => call.action === 'upload_group_file' && String(call.params.group_id) === groupSession.guildId && /1\.txt$/.test(String(call.params.name || ''))), JSON.stringify(uploadCalls))
      } finally {
        sendFileTool.execute = originalExecute
      }
    })
  })

  await withScenario({}, async ({ makeSession, run, data }) => {
    const sourcePath = data.pathFor('uploaded-files', 'confirm-variant.txt')
    await fs.promises.mkdir(path.dirname(sourcePath), { recursive: true })
    await fs.promises.writeFile(sourcePath, '需要确认的文件正文', 'utf8')
    const mocked = mockFetch([
      { json: { choices: [{ message: { content: '', tool_calls: [{ id: 'tc-file-variant-confirm', type: 'function', function: { name: 'create_uploaded_file_variant', arguments: '{"name":"1","sendBack":true}' } }] } }] } },
      { json: { choices: [{ message: { content: '需要你确认一下工具调用。' } }] } },
    ])
    await withFetch(mocked, async () => {
      const store = require(path.join(AI_ROOT, 'lib', 'media', 'file', 'file-store.js'))
      const groupSession = makeSession({
        content: atBot(makeSession(), '把刚刚这个文件标题重命名为1然后发给我'),
        messageId: 'file-variant-confirm-ask',
      })
      await store.storeFile(groupSession.guildId, 'file-variant-confirm-source', {
        fileName: '确认文件.txt',
        fileSize: 24,
        mimeType: 'text/plain',
        ext: 'txt',
        url: '',
        fileId: 'file-variant-confirm-token',
        conversationKey: groupSession.guildId,
        userId: groupSession.userId,
        skipped: false,
      })
      await store.setLocalPath(groupSession.guildId, 'file-variant-confirm-source', sourcePath)
      const result = await run(groupSession, { flushTicks: 160 })
      await groupSession.waitForSend(message => String(message).includes('确认'), 10000)
      checkSentIncludes(t, 'scenario uploaded file variant confirm sends pending prompt', result, '确认')
      const pending = require(path.join(AI_ROOT, 'lib', 'agent', 'pending.js'))
      const items = pending.listPendingTools()
      t.check('scenario uploaded file variant confirm queues pending tool', items.some(item => item.toolName === 'create_uploaded_file_variant' && item.argsSummary.includes('sendBack')), JSON.stringify(items))
      const created = items.find(item => item.toolName === 'create_uploaded_file_variant')
      if (created) pending.clearPendingToolById(created.id)
      t.check('scenario uploaded file variant confirm does not create output immediately', !fs.existsSync(data.pathFor('agent-user-files')), data.pathFor('agent-user-files'))
    })
  })

  await withScenario({}, async ({ makeSession, run, data }) => {
    data.writeJson('ai-tool-config.json', {
      version: 2,
      channels: {
        qq: { enabled: true, tools: { create_uploaded_file_variant: true, read_group_context: true, analyze_file: true } },
        dashboard: { enabled: true, tools: {} },
      },
      autoRoute: { qq: { enabled: false }, dashboard: { enabled: false } },
      dangerousPolicy: 'auto',
      enabledSkills: [],
      readFileRoots: [],
    })
    try { require(path.join(AI_ROOT, 'lib', 'agent', 'config.js')).resetAgentConfigCache() } catch {}
    const sourcePath = data.pathFor('uploaded-files', 'rename-after-refusal.txt')
    await fs.promises.mkdir(path.dirname(sourcePath), { recursive: true })
    await fs.promises.writeFile(sourcePath, '爱弥斯文件正文', 'utf8')
    const mocked = mockFetch([
      { json: { choices: [{ message: { content: '重命名文件这种事，我帮不了你。' } }] } },
      { json: { choices: [{ message: { content: '', tool_calls: [{ id: 'tc-file-variant-retry', type: 'function', function: { name: 'create_uploaded_file_variant', arguments: '{"name":"1","sendBack":true}' } }] } }] } },
      { json: { choices: [{ message: { content: '已经重命名并发回去了。' } }] } },
    ])
    await withFetch(mocked, async () => {
      const store = require(path.join(AI_ROOT, 'lib', 'media', 'file', 'file-store.js'))
      const groupSession = makeSession({
        content: atBot(makeSession(), '帮我重命名成1然后发给我'),
        messageId: 'file-variant-refusal-ask',
      })
      await store.storeFile(groupSession.guildId, 'file-variant-refusal-source', {
        fileName: '3.3版本-爱弥斯-公用.txt',
        fileSize: 24,
        mimeType: 'text/plain',
        ext: 'txt',
        url: '',
        fileId: 'file-variant-refusal-token',
        conversationKey: groupSession.guildId,
        userId: groupSession.userId,
        skipped: false,
      })
      await store.setLocalPath(groupSession.guildId, 'file-variant-refusal-source', sourcePath)
      const sendFileTool = require(path.join(AI_ROOT, 'lib', 'agent', 'tools', 'send-file-to-user.js'))
      const originalExecute = sendFileTool.execute
      const uploadCalls = []
      sendFileTool.execute = async (params, context = {}) => originalExecute(params, {
        ...context,
        callOneBot: async (action, callParams) => {
          uploadCalls.push({ action, params: callParams })
          return { ok: true }
        },
      })
      try {
        const result = await run(groupSession, { flushTicks: 180 })
        await groupSession.waitForSend(message => String(message).includes('已经重命名并发回去了'), 10000)
        checkSentIncludes(t, 'scenario uploaded file variant refusal retry sends natural reply', result, '已经重命名并发回去了')
        t.check('scenario uploaded file variant refusal retry calls model again with correction hint', mocked.calls.length >= 3 && (mocked.calls[1]?.requestBody?.messages || []).some(item => String(item.content || '').includes('刚才你拒绝了')), JSON.stringify(mocked.calls.map(call => call.requestBody?.messages?.slice(-3))))
        t.check('scenario uploaded file variant refusal retry uploads group file', uploadCalls.some(call => call.action === 'upload_group_file' && String(call.params.group_id) === groupSession.guildId && /1\.txt$/.test(String(call.params.name || ''))), JSON.stringify(uploadCalls))
      } finally {
        sendFileTool.execute = originalExecute
      }
    })
  })

  await withScenario({}, async ({ makeSession, run, data }) => {
    data.writeJson('ai-tool-config.json', {
      version: 2,
      channels: {
        qq: { enabled: true, tools: { create_uploaded_file_variant: true, read_group_context: true, analyze_file: true } },
        dashboard: { enabled: true, tools: {} },
      },
      autoRoute: { qq: { enabled: false }, dashboard: { enabled: false } },
      dangerousPolicy: 'auto',
      enabledSkills: [],
      readFileRoots: [],
    })
    try { require(path.join(AI_ROOT, 'lib', 'agent', 'config.js')).resetAgentConfigCache() } catch {}
    const sourcePath = data.pathFor('uploaded-files', 'rename-direct-fallback.docx')
    await fs.promises.mkdir(path.dirname(sourcePath), { recursive: true })
    await fs.promises.writeFile(sourcePath, 'fake docx bytes for fallback test')
    const mocked = mockFetch([
      { json: { choices: [{ message: { content: '重命名文件这种事，我帮不了你。' } }] } },
      { json: { choices: [{ message: { content: '我还是不能改名或发文件。' } }] } },
    ])
    await withFetch(mocked, async () => {
      const store = require(path.join(AI_ROOT, 'lib', 'media', 'file', 'file-store.js'))
      const groupSession = makeSession({
        content: atBot(makeSession(), '帮我重命名成1然后发给我'),
        messageId: 'file-variant-direct-fallback-ask',
      })
      await store.storeFile(groupSession.guildId, 'file-variant-direct-fallback-source', {
        fileName: '简历.docx',
        fileSize: 28,
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        ext: 'docx',
        url: '',
        fileId: 'file-variant-direct-fallback-token',
        conversationKey: groupSession.guildId,
        userId: groupSession.userId,
        skipped: false,
      })
      await store.setLocalPath(groupSession.guildId, 'file-variant-direct-fallback-source', sourcePath)
      const sendFileTool = require(path.join(AI_ROOT, 'lib', 'agent', 'tools', 'send-file-to-user.js'))
      const originalExecute = sendFileTool.execute
      const uploadCalls = []
      sendFileTool.execute = async (params, context = {}) => originalExecute(params, {
        ...context,
        callOneBot: async (action, callParams) => {
          uploadCalls.push({ action, params: callParams })
          return { ok: true }
        },
      })
      try {
        const result = await run(groupSession, { flushTicks: 180 })
        await groupSession.waitForSend(message => String(message).includes('已经重命名并发回去了'), 10000)
        checkSentIncludes(t, 'scenario uploaded file variant direct fallback sends natural reply', result, '已经重命名并发回去了')
        t.check('scenario uploaded file variant direct fallback preserves docx extension', uploadCalls.some(call => call.action === 'upload_group_file' && String(call.params.group_id) === groupSession.guildId && /1\.docx$/.test(String(call.params.name || ''))), JSON.stringify(uploadCalls))
        t.check('scenario uploaded file variant direct fallback does not need model tool call', !mocked.calls.some(call => (call.requestBody?.messages || []).some(item => item.role === 'tool')), JSON.stringify(mocked.calls.map(call => call.requestBody?.messages?.slice(-3))))
      } finally {
        sendFileTool.execute = originalExecute
      }
    })
  })

  await withScenario({}, async ({ data }) => {
    const sourcePath = data.pathFor('uploaded-files', 'a-private-note.txt')
    await fs.promises.mkdir(path.dirname(sourcePath), { recursive: true })
    await fs.promises.writeFile(sourcePath, 'A 的文件正文', 'utf8')
    const store = require(path.join(AI_ROOT, 'lib', 'media', 'file', 'file-store.js'))
    const variantTool = require(path.join(AI_ROOT, 'lib', 'agent', 'tools', 'create-uploaded-file-variant.js'))
    const sendFileTool = require(path.join(AI_ROOT, 'lib', 'agent', 'tools', 'send-file-to-user.js'))
    const channelKey = '10001'
    await store.storeFile(channelKey, 'file-variant-owner-msg-a', {
      fileName: 'a-private-note.txt',
      fileSize: 16,
      mimeType: 'text/plain',
      ext: 'txt',
      url: '',
      fileId: 'file-variant-owner-token',
      conversationKey: channelKey,
      userId: 'userA',
      skipped: false,
    })
    await store.setLocalPath(channelKey, 'file-variant-owner-msg-a', sourcePath)

    const originalExecute = sendFileTool.execute
    const uploadCalls = []
    sendFileTool.execute = async (params, context = {}) => {
      uploadCalls.push({ params, context })
      return `已发送文件：${params.name || params.path || ''}`
    }
    try {
      let blockedMessage = ''
      try {
        await variantTool.execute({ name: 'renamed.txt', sendBack: true }, {
          channelKey,
          groupId: channelKey,
          isDirect: false,
          userId: 'userB',
          channel: 'qq',
        })
      } catch (error) {
        blockedMessage = String(error && error.message || error || '')
      }
      t.check('scenario uploaded file variant blocks cross-user recent file without evidence', /不确定要处理哪一个文件/.test(blockedMessage), blockedMessage)
      t.check('scenario uploaded file variant blocked cross-user recent file does not send', uploadCalls.length === 0, JSON.stringify(uploadCalls))
      t.check('scenario uploaded file variant blocked cross-user recent file does not create output', !fs.existsSync(data.pathFor('agent-user-files')), data.pathFor('agent-user-files'))

      await variantTool.execute({ name: 'same-owner.txt', sendBack: true }, {
        channelKey,
        groupId: channelKey,
        isDirect: false,
        userId: 'userA',
        channel: 'qq',
      })
      await variantTool.execute({ messageId: 'file-variant-owner-msg-a', name: 'by-message-id.txt', sendBack: true }, {
        channelKey,
        groupId: channelKey,
        isDirect: false,
        userId: 'userB',
        channel: 'qq',
      })
      await variantTool.execute({ keyword: 'private-note', name: 'by-keyword.txt', sendBack: true }, {
        channelKey,
        groupId: channelKey,
        isDirect: false,
        userId: 'userB',
        channel: 'qq',
      })
      t.check('scenario uploaded file variant allows same-owner recent file', uploadCalls.some(call => /same-owner\.txt$/.test(String(call.params.name || ''))), JSON.stringify(uploadCalls))
      t.check('scenario uploaded file variant allows explicit messageId across users', uploadCalls.some(call => /by-message-id\.txt$/.test(String(call.params.name || ''))), JSON.stringify(uploadCalls))
      t.check('scenario uploaded file variant allows explicit keyword across users', uploadCalls.some(call => /by-keyword\.txt$/.test(String(call.params.name || ''))), JSON.stringify(uploadCalls))
    } finally {
      sendFileTool.execute = originalExecute
    }
  })

  // L14: 文件追问弱锚点只从 fresh 文件自动选；过期/他人文件不自动补读
  {
    const guard = require('../../lib/media/file/file-followup-state')
    const now = 1_000_000_000_000
    const WIN = 30 * 60 * 1000
    const freshSelf = { messageId: 'fresh-self', fileName: 'a.pdf', userId: 'u1', ts: now - 5 * 60 * 1000 }
    const freshOther = { messageId: 'fresh-other', fileName: 'b.pdf', userId: 'u2', ts: now - 5 * 60 * 1000 }
    const oldSelf = { messageId: 'old-self', fileName: 'c.pdf', userId: 'u1', ts: now - 2 * 60 * 60 * 1000 }
    // 同用户 fresh 文件仍自动选
    t.check('L14 picks same-user fresh file', guard.selectActiveFileAnchor([freshSelf], { now, userId: 'u1' })?.messageId === 'fresh-self')
    // 全部过期：模糊追问不自动补读，返回 null（交澄清）
    t.check('L14 returns null when all files stale (group)', guard.selectActiveFileAnchor([oldSelf], { now, userId: 'u1' }) === null)
    // 只有他人 fresh 文件：当前用户模糊追问不自动读他人文件
    t.check('L14 does not auto-read other-user fresh file', guard.selectActiveFileAnchor([freshOther], { now, userId: 'u1' }) === null)
    // 他人 fresh + 自己过期：不选他人 fresh，也不选自己过期
    t.check('L14 ignores other-fresh and own-stale on vague followup', guard.selectActiveFileAnchor([freshOther, oldSelf], { now, userId: 'u1' }) === null)
    // 私聊（无 userId）：fresh[0] 仍可选
    t.check('L14 private chat falls back to fresh file', guard.selectActiveFileAnchor([freshSelf], { now })?.messageId === 'fresh-self')
    // 私聊全部过期：返回 null
    t.check('L14 private chat returns null when stale', guard.selectActiveFileAnchor([oldSelf], { now }) === null)
    // 自然说法“讲了什么”也应算文件追问，不该只认“说了什么/写了什么”
    t.check('L14 natural wording file follow-up is recognized', guard.looksLikeFileFollowup('这个文件里讲了什么', [freshSelf]) === true)
  }
}

module.exports = { run }
