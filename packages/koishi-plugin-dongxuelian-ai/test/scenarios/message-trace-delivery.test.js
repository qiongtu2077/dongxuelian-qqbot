'use strict'

const { setTimeout: wait } = require('node:timers/promises')
const { withScenario } = require('./_setup')
const { mockFetch } = require('../fake/fetch')
const { seedCapabilityConfig } = require('../helpers/ai-capability-fixture')

const primary = { provider: 'opencode', model: 'deepseek-v4-flash' }
const fallback = { provider: 'deepseek', model: 'deepseek-chat' }
const answer = '水星的平均日距约为五千八百万公里。'

// --- 独立模型和发送夹具 --- //

// 在真实中间件执行异步队列期间，等到已提交的唯一消息拥有终态。
async function settledRecord(data) {
  const { flushMessageTraces } = require('../../lib/diagnostics/message-trace/context')
  const { readTracePage } = require('../../lib/diagnostics/message-trace/storage')
  const deadline = performance.now() + 6000
  let page
  do {
    await flushMessageTraces()
    page = await readTracePage(data.pathFor('message-trace'))
    if (page.total === 1 && !['processing','deferred'].includes(page.items[0]?.status)) return page.items[0]
    await wait(20)
  } while (performance.now() < deadline)
  throw new Error('追踪未正常收口：' + JSON.stringify(page))
}

// 只替换外部请求和协议回执，使用真实入口、轮次、主备判断、分段逻辑及异步文件写入。
async function withDelivery({ models, receipts, timeout = false }, check) {
  // 仅主模型超时场景推进生产计时器，真实文件写入与其他场景不使用虚拟时钟。
  await withScenario({ fakeTimers: timeout, now: Date.now() }, async ({ data, makeSession, run, clock }) => {
    seedCapabilityConfig(data, { text: timeout || models.length > 1 ? [primary, fallback] : [primary] })
    const previousFetch = global.fetch
    const previousDelay = process.env.DONGXUELIAN_SEND_GUARD_RETRY_DELAY_MS
    const mocked = mockFetch(models.map(item => typeof item === 'string' ? {
      json: { choices: [{ message: { content: item, reasoning_content: 'trace_private_reasoning' } }] },
    } : item))
    const attempts = []
    const sent = []
    global.fetch = (url, options) => {
      attempts.push(JSON.parse(options.body).model)
      if (timeout && attempts.length === 1) {
        // 必须由真实主模型时限触发 AbortSignal，普通抛错不当成超时。
        return new Promise((_, reject) => options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true }))
      }
      return mocked.fetch(url, options)
    }
    process.env.DONGXUELIAN_SEND_GUARD_RETRY_DELAY_MS = '0'
    try {
      const session = makeSession({
        content: '<at id="90000"/> 水星距离太阳有多远？', messageId: 'trace-delivery',
        // 模拟 Koishi 实际的字符串数组回执，不能将发送的正文当成编号。
        async send(text) {
          const result = receipts[sent.length]
          sent.push(String(text))
          if (result instanceof Error) throw result
          return result
        },
      })
      await run(session, { flush: false })
      if (timeout) {
        const until = performance.now() + 5000
        while (!attempts.length && performance.now() < until) await wait(5)
        if (!attempts.length) throw new Error('主模型未启动')
        await clock.tick(40000)
      }
      const row = await settledRecord(data)
      check(row, attempts, sent)
    } finally {
      global.fetch = previousFetch
      if (previousDelay === undefined) delete process.env.DONGXUELIAN_SEND_GUARD_RETRY_DELAY_MS
      else process.env.DONGXUELIAN_SEND_GUARD_RETRY_DELAY_MS = previousDelay
    }
  })
}

// --- 模型结果与失败提示 --- //

// 验证请求身份、超时回退、全部失败与空响应，提示回执不能算作正常回复。
async function modelCases(t) {
  await withDelivery({ timeout: true, models: [answer], receipts: [['42']] }, (row, attempts, sent) => {
    t.checkEqual('primary timeout then backup confirmed', row.status, 'recovered')
    t.checkEqual('attempt order and no extra calls', attempts.join(','), [primary.model, fallback.model].join(','))
    t.checkEqual('fallback sends once', sent.length, 1)
    const events = row.events.filter(event => event.module === 'model')
    t.checkEqual('single request identity across fallback', new Set(events.map(e => e.requestId)).size, 1)
    t.checkEqual('fallback sequence follows actual calls', events.map(e => e.code).join(','),
      'model.attempt,model.failure,model.fallback,model.attempt,model.success')
    t.check('primary consumed its 40 second deadline', events[1]?.elapsedMs === 40000 && events[1].reason === 'TIMEOUT')
    t.check('fallback confirmed and trace contains no model content', row.firstConfirmedAt >= row.at &&
      !JSON.stringify(row).includes('trace_private_reasoning') && !JSON.stringify(row).includes('五千八百万公里'))
  })

  const failure = { status: 503, text: 'private upstream data' }
  await withDelivery({ models: [failure, failure], receipts: [['43']] }, (row, attempts, sent) => {
    t.checkEqual('both upstream nodes failed', row.status, 'failed')
    t.checkEqual('all models attempted once', attempts.length, 2)
    t.check('failure notice was accepted but never counted as a reply', sent.length === 1 &&
      row.events.some(e => e.code === 'send.confirmed' && e.kind === 'notice') && !row.firstConfirmedAt)
    t.check('failure records exclude response body', !JSON.stringify(row).includes(failure.text))
  })

  await withDelivery({ models: [''], receipts: [['44']] }, (row, attempts) => {
    t.checkEqual('empty model response is failed', row.status, 'failed')
    t.checkEqual('empty model response reason', row.reason, 'empty_response')
    t.check('empty response has evidence and no confirmed business reply', attempts.length === 1 &&
      row.events.some(e => e.code === 'model.empty') && !row.firstConfirmedAt)
  })
}

// --- 分段发送与重试 --- //

// 让原有安全发送逻辑消费不同回执，核对每段提交与最终判定，重试不制造新的业务回复。
async function sendCases(t) {
  const denied = Object.assign(new Error('private upstream detail'), { retcode: 100 })
  await withDelivery({ models: [answer], receipts: [denied] }, (row, attempts, sent) => {
    t.checkEqual('explicit protocol refusal', row.status, 'send_failed')
    t.check('refusal observes one failed part and no retry', row.failedParts === 1 && sent.length === 1 && attempts.length === 1)
    t.check('no raw protocol exception stored', !JSON.stringify(row).includes(denied.message))
  })
  await withDelivery({ models: ['水星离太阳最近。它没有天然卫星。火星是第四颗行星。火星有两颗卫星。'], receipts: [['45'], denied] }, (row, _, sent) => {
    t.checkEqual('two parts and one refusal', row.status, 'partial')
    t.check('separate confirmed and rejected parts', sent.length === 2 && row.replyParts === 1 && row.failedParts === 1)
    t.checkEqual('submission numbers match the actual split', row.events.filter(e => e.code === 'send.submit').map(e => e.part).join(','), '1,2')
  })
  await withDelivery({ models: ['水星离太阳最近。它没有天然卫星。火星是第四颗行星。火星有两颗卫星。'], receipts: [['45'], []] }, (row, attempts, sent) => {
    t.check('second part unknown preserves first receipt without claiming full delivery', row.status === 'unknown' &&
      row.replyParts === 1 && !row.firstConfirmedAt && sent.length === 2 && attempts.length === 1)
  })
  for (const receipt of [new Error('connection closed'), []]) {
    await withDelivery({ models: [answer], receipts: [receipt] }, (row, _, sent) => {
      t.checkEqual('lost or empty receipt remains unknown', row.status, 'unknown')
      t.check('unknown does not trigger a resend or count as success', sent.length === 1 && !row.firstConfirmedAt &&
        row.events.some(e => e.code === 'send.unknown'))
    })
  }
  const rateLimit = Object.assign(new Error('risk control'), { retcode: 1200 })
  await withDelivery({ models: [answer], receipts: [rateLimit, ['46']] }, (row, attempts, sent) => {
    t.checkEqual('existing rate-limit retry resolves same part', row.status, 'replied')
    t.check('one confirmed part after sanitized retry', row.replyParts === 1 && row.failedParts === 0 && sent.length === 2 && attempts.length === 1)
    t.checkEqual('retry is not a second part', row.events.filter(e => e.code === 'send.submit').map(e => e.part).join(','), '1,1')
  })
}

// 注册生产中间件使用的合成模型、回执与错误场景。
async function run(t) {
  t.section('scenario: message trace model and delivery evidence')
  await modelCases(t)
  await sendCases(t)
}

module.exports = { run }
