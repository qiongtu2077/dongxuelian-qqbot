'use strict'
/** 追踪持久化专项。临时目录、真实文件与独立读进程，模拟时间仅注入仓库接口。 */
const assert = require('node:assert/strict')
const { execFile } = require('node:child_process')
const fs = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { promisify } = require('node:util')
const { createTraceStore, readTracePage } = require('../lib/diagnostics/message-trace/storage')
const { loadTraceIndex, readIndexedRows } = require('../lib/diagnostics/message-trace/segments')

const DAY = 86_400_000
const START = new Date(2026, 11, 19, 12).getTime()

// --- 测试夹具 --- //

// 构造已经脱敏的追踪快照，多条消息可使用相同的平台编号。
function sample(id, status = 'replied', at = START, detail = {}) {
  return { id, at, updatedAt: at, status, messageId: '42', reason: 'fixture', pendingSends: 0,
    incomplete: false, events: [{ at, module: 'ingress', code: 'message.received' }], ...detail }
}

// 使用可控的业务时刻，不替换原生计时器和文件系统。
function pageAt(dir, now = START, query = {}) {
  return readTracePage(dir, { now: () => now, ...query })
}

// 单独进程模拟控制台，强制从机器人已发布的数据重建索引。
async function readFromDashboard(dir) {
  const { stdout } = await promisify(execFile)(process.execPath, [__filename, 'read', dir], { timeout: 10_000 })
  return JSON.parse(stdout)
}

// 返回当前所有已发布分段的路径。
async function partPaths(dir) {
  const manifest = JSON.parse(await fs.readFile(join(dir, 'manifest.json'), 'utf8'))
  return manifest.parts.map(part => join(dir, part.file))
}

// --- 持久化和读取 --- //

// 验证跨进程分页、中文字节定位、查询窗口以及默认不返回预览。
async function pagination(dir) {
  const writer = createTraceStore(dir, { now: () => START, segmentBytes: 1500 })
  try {
    for (let i = 0; i < 260; i++) writer.enqueue(sample(`id-${i}`, 'replied', START - i, { preview: '中文与表情🪷', channelId: String(i) }))
    await Promise.all([writer.flush(), writer.flush()])
    const page = await readFromDashboard(dir)
    assert.equal(page.total, 260)
    assert.equal(page.incomplete, false)
    assert.equal(page.limit, 50)
    assert.deepEqual(page.items.map(x => x.channelId), Array.from({ length: 50 }, (_, i) => String(i + 50)))
    assert.ok(page.items.every(item => !('preview' in item)))
    const selected = await pageAt(dir, START, { from: START - 4, to: START - 3, includePreview: true })
    assert.deepEqual(selected.items.map(row => [row.id, row.preview]), [['id-4', '中文与表情🪷']])
    assert.equal((await pageAt(dir, START, { id: '../manifest.json' })).total, 0)
    assert.equal((await pageAt(dir, START, { status: 'processing' })).total, 0)
    assert.ok((await partPaths(dir)).length > 1)
  } finally { await writer.close() }
}

async function filters(dir) {
  const writer = createTraceStore(dir, {now:()=>START})
  const attrs = {senderId:'010',senderName:'小明',channelId:'10001',direct:false,trigger:'mention',messageTypes:['image','quote'],
    events:[{at:START,code:'model.failure',module:'model',reason:'TIMEOUT'},{at:START,code:'resource.task',module:'resource',taskId:'job-1'}]}
  writer.enqueue(sample('ok','recovered',START-100,{...attrs,firstConfirmedAt:START}))
  writer.enqueue(sample('other','partial',START-30,{...attrs,channelId:'10002'}))
  writer.enqueue(sample('private','failed',START-20,{...attrs,direct:true}))
  writer.enqueue(sample('skip','skipped',START-10))
  await writer.close()
  const query = {from:START-100,to:START,direct:false,channelId:'10001',sender:'明',messageType:'image',trigger:'mention',reason:'TIMEOUT',status:'recovered',taskId:'job-1'}
  assert.deepEqual((await pageAt(dir,START,query)).items.map(item=>item.id),['ok'])
  for (const [key,value] of Object.entries({from:START,to:START-100,direct:true,channelId:'3',sender:'1234',messageType:'file',trigger:'quote',reason:'unknown',status:'partial',taskId:'job-2'})) {
    assert.equal((await pageAt(dir, START, {...query,[key]:value})).total,0,key)
  }
  assert.equal((await pageAt(dir,START,{includeSkipped:false})).total,3)
  assert.equal((await pageAt(dir,START,{sender:'010',ids:new Set(['private','skip'])})).total,1)
  for (const [metric,total] of Object.entries({received:4,replied:1,failed:1,latency:1,partial:1,unknown:0})) {
    assert.equal((await pageAt(dir,START,{metric})).total,total,metric)
  }
}

// 同编号仅保留最新快照，满载时新编号被丢弃，同编号仍可更新，匿名消息不占队列。
async function boundedQueue(dir) {
  const writer = createTraceStore(dir, { now: () => START, maxQueue: 2 })
  writer.enqueue(sample('a', 'processing'))
  writer.enqueue(sample('b', 'failed'))
  writer.enqueue(sample('c', 'failed'))
  writer.enqueue(sample('a', 'recovered'))
  writer.anonymous()
  await writer.flush()
  writer.enqueue(sample('a', 'processing', START - 1))
  writer.enqueue(sample('b', 'replied', START, { updatedAt: START + 1 }))
  writer.anonymous()
  await writer.close()
  writer.enqueue(sample('ignored'))
  const page = await pageAt(dir)
  assert.equal(page.incomplete, true)
  assert.equal(page.dropped, 1)
  assert.equal(page.total, 2)
  assert.deepEqual(Object.fromEntries(page.items.map(row => [row.id, row.status])), { a: 'recovered', b: 'replied' })
  assert.deepEqual(page.daily, [{ day: '2026-12-19', anonymous: 2, exceptions: { recovered: 1 } }])
}

// 历史处理中项收口，未确认业务提交保留未知，已有终态不误判。
async function restart(dir) {
  const options = { now: () => START + 10 }
  const writer = createTraceStore(dir, options)
  for (const status of ['processing', 'deferred', 'unknown', 'replied']) writer.enqueue(sample(status, status))
  writer.enqueue(sample('sending', 'processing', START, { pendingSends: 1 }))
  await writer.close()
  // 模拟进程在追加后、原子发布清单前终止，后续恢复不能把新行写在旧尾巴中间。
  const [file] = await partPaths(dir)
  await fs.appendFile(file, JSON.stringify(sample('uncommitted')) + '\n{"id":')
  assert.equal((await pageAt(dir)).total, 5)
  const restarted = createTraceStore(dir, options)
  await restarted.close()
  const page = await pageAt(dir)
  assert.equal(page.incomplete, true)
  assert.equal(page.total, 5)
  const rows = Object.fromEntries(page.items.map(row => [row.id, row]))
  for (const id of ['processing', 'deferred', 'sending']) {
    assert.equal(rows[id].status, id === 'sending' ? 'unknown' : 'cancelled')
    assert.equal(rows[id].reason, 'restart')
    assert.equal(rows[id].incomplete, true)
  }
  assert.equal(rows.unknown.reason, 'fixture')
  assert.equal(rows.replied.status, 'replied')
  assert.deepEqual(page.daily[0].exceptions, { unknown: 2 })
}

// --- 保留与容量 --- //

// 模拟停止采集后仅执行后台维护，核实明细和匿名日统计采用不同保留时限。
async function expiry(dir) {
  let now = START
  const writer = createTraceStore(dir, { now: () => now })
  try {
    writer.anonymous()
    writer.enqueue(sample('alone', 'skipped'))
    writer.enqueue(sample('normal'))
    writer.enqueue(sample('alert', 'failed'))
    writer.enqueue(sample('random', 'cancelled', START, { reason: 'queue_timeout' }))
    writer.enqueue(sample('timed', 'cancelled', START, { reason: 'run_timeout' }))
    await writer.flush()
    now += DAY
    assert.equal((await pageAt(dir, now)).total, 4)
    const [expired,earlier]=await Promise.all([pageAt(dir,now,{id:'alone'}),pageAt(dir,START,{id:'alone'})])
    assert.equal(expired.total,0)
    assert.equal(earlier.total,1)
    assert.equal((await pageAt(dir,now,{id:'alone'})).removed,1)
    await writer.flush()
    assert.ok(!(await fs.readFile((await partPaths(dir))[0], 'utf8')).includes('alone'))
    now += 2 * DAY
    await writer.flush()
    assert.equal((await partPaths(dir)).length, 0)
    const after = await pageAt(dir, now)
    assert.equal(after.removed, 5)
    assert.deepEqual(after.daily, [{ day: '2026-12-19', anonymous: 1, exceptions: { failed: 1, cancelled: 1 } }])
    now += 27 * DAY
    await writer.flush()
    assert.deepEqual((await pageAt(dir, now)).daily, [])
  } finally { await writer.close() }
}

// 匿名计数在跨零点批写时仍归属于真实接收日。
async function midnight(dir) {
  let now = new Date(2026, 11, 19, 23, 59, 59, 990).getTime()
  const writer = createTraceStore(dir, { now: () => now })
  writer.anonymous()
  now += 20
  writer.anonymous()
  await writer.close()
  assert.deepEqual((await pageAt(dir, now)).daily.map(day => [day.day, day.anonymous]), [['2026-12-19', 1], ['2026-12-20', 1]])
}

// 同一编号跨分段覆盖后按最初接收时间淘汰，过时版本不得再次被重建出来。
async function limits(dir) {
  const writer = createTraceStore(dir, { maxRecords: 2, segmentBytes: 200, now: () => START })
  writer.enqueue(sample('stale', 'processing', START - 100))
  await writer.flush()
  writer.enqueue(sample('stale', 'failed', START - 100, { updatedAt: START }))
  writer.enqueue(sample('middle', 'replied', START - 10))
  await writer.flush()
  const beforeCleanup = await loadTraceIndex(dir)
  writer.enqueue(sample('newest'))
  await writer.close()
  const page = await readFromDashboard(dir)
  assert.equal(page.total, 2)
  assert.equal(page.removed, 1)
  assert.equal(page.daily[0].exceptions.failed, 1)
  // 并发读者持有旧清单，遇到已删除的分段不返回其他消息。
  assert.deepEqual(await readIndexedRows(dir, beforeCleanup, [beforeCleanup.rows.get('stale')]), [])
  assert.equal(beforeCleanup.meta.incomplete, true)
  assert.deepEqual((await pageAt(dir)).items.map(row => row.id), ['newest', 'middle'])
  const limited = createTraceStore(dir, { maxBytes: 1600, segmentBytes: 200, now: () => START })
  for (let i = 0; i < 40; i++) limited.enqueue(sample(`count-${i}`, 'replied', START + i))
  await limited.close()
  const sizes = await Promise.all((await fs.readdir(dir)).map(file => fs.stat(join(dir, file))))
  assert.ok(sizes.reduce((sum, item) => sum + item.size, 0) <= 1600)
  const remaining = await pageAt(dir)
  assert.ok(remaining.total >= 3 && remaining.total < 40)
  assert.equal(remaining.items[0].id, 'count-39')
}

// --- 故障与恢复 --- //

// 真实文件替代数据目录以制造写失败，恢复后明确标注丢失，告警自身失败也不外溢。
async function unavailable(dir) {
  await fs.writeFile(dir, '此文件暂时占用目录位置')
  const warnings = []
  const writer = createTraceStore(dir, { now: () => START, onError(reason) { warnings.push(reason); throw new Error('warning failed') } })
  writer.enqueue(sample('lost'))
  await writer.flush()
  assert.equal((await pageAt(dir)).incomplete, true)
  await fs.unlink(dir)
  writer.enqueue(sample('survivor'))
  await writer.close()
  const page = await pageAt(dir)
  assert.deepEqual(warnings, ['trace_storage_unavailable'])
  assert.equal(page.dropped, 1)
  assert.equal(page.incomplete, true)
  assert.deepEqual(page.items.map(row => row.id), ['survivor'])
}

async function diskFull(dir) {
  const writer = createTraceStore(dir, { now: () => START })
  const original = fs.writeFile
  try {
    writer.enqueue(sample('before'))
    await writer.flush()
    fs.writeFile = async (file, ...args) => {
      if (file === join(dir, 'manifest.json.tmp')) throw Object.assign(new Error('disk full'), {code:'ENOSPC'})
      return original(file, ...args)
    }
    writer.enqueue(sample('not-published'))
    await writer.flush()
    assert.deepEqual((await pageAt(dir)).items.map(row=>row.id), ['before'])
  } finally {
    fs.writeFile = original
    writer.enqueue(sample('after'))
    await writer.close()
  }
  const page = await pageAt(dir)
  assert.equal(page.dropped, 1)
  assert.equal(page.incomplete, true)
  assert.deepEqual(page.items.map(row=>row.id).sort(), ['after','before'])
}

// 截断和整段丢失应保留其他有效消息，并允许完整的新一批继续追加。
async function damaged(dir) {
  const writer = createTraceStore(dir, { now: () => START, segmentBytes: 500 })
  for (let i = 0; i < 10; i++) writer.enqueue(sample(`record-${i}`))
  await writer.close()
  const files = await partPaths(dir)
  assert.ok(files.length > 2)
  await fs.unlink(files[0])
  const tail = files[files.length - 1]
  await fs.truncate(tail, (await fs.stat(tail)).size - 2)
  const page = await pageAt(dir)
  assert.equal(page.incomplete, true)
  assert.ok(page.total < 10 && page.total > 0)
  const recovered = createTraceStore(dir, { now: () => START })
  recovered.enqueue(sample('after'))
  await recovered.close()
  const current = await pageAt(dir)
  assert.equal(current.total, page.total + 1)
  assert.ok(current.items.some(item => item.id === 'after'))
  assert.equal(current.incomplete, true)
}

// 为每个场景分配独立数据目录，异常时也回收本轮文件。
async function main() {
  if (process.argv[2] === 'read') {
    const page = await pageAt(process.argv[3], START, { page: 2, limit: 100 })
    process.stdout.write(JSON.stringify(page))
    return
  }
  const root = await fs.mkdtemp(join(tmpdir(), 'lian-trace-storage-'))
  try {
    for (const run of [pagination, filters, boundedQueue, restart, expiry, midnight, limits, unavailable, diskFull, damaged]) {
      await run(join(root, run.name))
      console.log('通过', run.name)
    }
  } finally { await fs.rm(root, { recursive: true, force: true }) }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
