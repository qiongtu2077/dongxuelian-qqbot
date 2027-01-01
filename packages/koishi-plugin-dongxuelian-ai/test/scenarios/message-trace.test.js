'use strict'
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const { setTimeout: pause } = require('node:timers/promises')
const { withScenario } = require('./_setup')
const { mockFetch } = require('../fake/fetch')

// 等实际的异步批写完成，通过与控制台相同的公共模块读取。
async function readPage(query = {}) {
  const { flushMessageTraces } = require('../../lib/diagnostics/message-trace/context')
  await flushMessageTraces()
  return require('../../lib/public/management-runtime').loadManagementModule('diagnostics.messageTrace').queryMessageTraces(query)
}

// 避免依赖写入延迟，等指定轮次结束。
async function readFinal(id) {
  for (let i = 0; i < 150; i++) {
    const row = (await readPage()).items.find(record => record.messageId === id)
    if (row && !['deferred','processing'].includes(row.status)) return row
    await pause(20)
  }
  throw new Error('未取得终态 ' + id)
}

// --- 在线账号与隐私 --- //

/** 在真实生命周期中采样，只有当前唯一且已核对的账号可以写入昵称。 */
async function checkConnectionEvidence(t) {
  await withScenario({},async ({harness,data})=>{
    const login={user_id:123456789,nickname:'  莲莲👩‍💻\n\u202e\u0000  '}
    const bot={platform:'onebot',status:1,selfId:String(login.user_id),internal:{
      // 模拟适配器在线时的协议状态回执。
      async getStatus(){return {online:true}},
      // 重用同一份登录回执，在连续采样之间切换账号。
      async getLoginInfo(){return login},
    }}
    harness.ctx.bots=[bot]
    // 生命周期监听器异步采样，等待本轮的两个 OneBot 回执均处理完毕。
    async function sample() {
      await harness.ctx.emit('bot-status-updated',bot)
      await new Promise(resolve=>setImmediate(resolve))
      return data.readJson('bot-connection.json')
    }
    const online=await sample()
    assert.equal(online.nickname,'莲莲👩‍💻')
    assert.equal(online.accountHash,createHash('sha256').update(online.at+':'+bot.selfId).digest('hex'))
    assert(!JSON.stringify(online).includes(bot.selfId))
    login.user_id=987654789
    const mismatch=await sample()
    assert.equal(mismatch.account,'mismatch')
    assert(!('nickname' in mismatch || 'accountHash' in mismatch))
    login.user_id=Number(bot.selfId)
    bot.status=0
    assert(!('nickname' in await sample()))
    bot.status=1
    harness.ctx.bots.push({...bot})
    assert(!('nickname' in await sample()))
    const {readRuntimeEvents}=require('../../lib/diagnostics/message-trace/runtime')
    assert(!JSON.stringify((await readRuntimeEvents()).rows).includes('莲莲👩‍💻'))
    t.check('OneBot 仅在账号核对通过时写入昵称，保留组合表情并清除控制字符',true)
  })
}

// --- 真实入口与隐私 --- //

// 先走真实 Satori 分发和 Koishi 中间件，确认别名没有漏记或双记。
async function checkDispatch(t) {
  await withScenario({}, async () => {
    const { App, Bot } = require('koishi')
    const { traceMiddleware } = require('../../lib/diagnostics/message-trace/context')
    const { queryTraceOverview } = require('../../lib/diagnostics/message-trace/query')
    const app = new App()
    const bot = new Bot(app, {}, 'fixture')
    bot.selfId = '90000'
    const calls = []
    app.middleware(traceMiddleware(async session => { calls.push(session.type) }))
    try {
      await app.start()
      for (const type of ['message', 'message-created']) {
        const session = bot.session({type, user:{id:'10101'}, channel:{id:'private:10101',type:1}, message:{id:type}})
        session.content = '测试'
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(Error('消息分发超时')), 3000)
          app.once('middleware', () => { clearTimeout(timer); resolve() })
          bot.dispatch(session)
        })
      }
      assert.deepEqual(calls, ['message-created', 'message-created'])
      assert.equal((await readPage({includeSkipped:true})).total, 2)
      assert.equal((await queryTraceOverview()).today.received, 2)
      t.check('真实分发后消息明细与今日概览逐条一致',true)
    } finally { await app.stop() }
  })
}

// 早退只有一条记录，关闭参与只保留统计，机器人自身、通知及无来源的事件不计入。
async function checkIngress(t) {
  await withScenario({},async ({run,makeSession})=>{
    const result = await run(makeSession({content:'普通群聊，没有提及', messageId:'skip'}))
    await run(makeSession({userId:'90000',content:'机器人自己', messageId:'self'}))
    await run(makeSession({type:'notice',content:'通知',messageId:'notice'}))
    await run(makeSession({userId:'',author:{},content:'无来源',messageId:'no-sender'}))
    const page = await readPage()
    assert.equal(page.total,1)
    const [row] = page.items
    assert.equal(row.status,'skipped')
    assert.equal(row.reason,'not_triggered')
    assert.ok(row.turnId && !row.preview && result.nextCalled)
    t.check('普通未触发精简保存，自身消息排除',true)
  })
  await withScenario({data:{randomWhitelist:['10001'],randomRate:{10001:0}}},async ({run,makeSession})=>{
    await run(makeSession({content:'普通发言',messageId:'miss',userId:'2001'}))
    assert.equal((await readFinal('miss')).reason,'random_miss')
    t.check('随机未命中区分普通跳过',true)
  })
  await withScenario({},async ({run,makeSession,data})=>{
    data.writeJson('ai-user-blacklist.json',['2001'])
    await run(makeSession({content:'<at id="90000"/> hello',userId:'2001',messageId:'blocked'}))
    const row=await readFinal('blocked')
    assert.deepEqual([row.trigger,row.reason,row.status],['mention','blacklist','blocked'])
    assert(!row.events.some(event=>event.module==='model'))
    t.check('黑名单在入队前拦截并保留提及证据',true)
  })
  await withScenario({}, async ({run, makeSession, data})=>{
    const {todayCst}=require('../../lib/core/utils')
    data.writeJson('summary-whitelist.json',['10001'])
    data.writeJson('today-cache-10001.json',{date:todayCst(),messages:[{time:'10:00:00',ts:Date.now()-5000,
      user:'示例',userId:'10002',content:'仅用于测试的正文',messageId:'at-1',mentionUserIds:['100000000']}]})
    const command=makeSession({content:'谁艾特我',messageId:'cmd'})
    command.bot.internal.sendGroupForwardMsg=async()=>({message_id:'4242'})
    await run(command)
    const row=await readFinal('cmd')
    assert.equal(row.status,'command')
    assert(!row.firstConfirmedAt && row.events.some(e=>e.code==='send.confirmed' && e.kind==='command'))
    assert(!JSON.stringify(row).includes('仅用于测试的正文'))
    t.check('合并记录指令有独立回执，不计作聊天成功',true)
  })
  await withScenario({},async ({harness,ready})=>{
    const {readRuntimeEvents}=require('../../lib/diagnostics/message-trace/runtime')
    await ready()
    const bot={platform:'onebot',selfId:'909080807070',internal:{},dispatch(){}}
    await harness.ctx.emit('bot-connect',bot)
    assert(!(await readRuntimeEvents()).rows.some(row=>row.code==='protocol.online'))
    for (const status of [2,1,0,4,1,3,0]) {
      bot.status=status
      await harness.ctx.emit('bot-status-updated',bot)
    }
    const {rows}=await readRuntimeEvents()
    assert(rows.some(row=>row.code==='service.ready'))
    assert.deepEqual(rows.filter(row=>row.subject==='onebot').map(row=>row.code),[
      'protocol.connecting','protocol.online','protocol.offline','protocol.connecting','protocol.online','protocol.stopped'])
    assert(!JSON.stringify(rows).includes(bot.selfId))
    assert.equal((await readPage()).total,0)
    t.check('协议上线、掉线和主动停止有独立证据，不进入聊天追踪',true)
  })
  await withScenario({participation:false},async ({harness,data})=>{
    const bot={platform:'onebot',selfId:'90000',internal:{},dispatch(){throw new Error('意外放行')}}
    await harness.ctx.emit('bot-connect',bot)
    for (const [type,userId] of [['message','21415'],['message','90000'],['notice','21415']]) {
      bot.dispatch({type,userId,guildId:'76190',content:'不得收集的正文'})
    }
    const page=await readPage()
    assert.equal(page.total,0)
    assert.equal(page.daily[0].anonymous,1)
    for (const name of fs.readdirSync(data.pathFor('message-trace'))) {
      assert.doesNotMatch(data.readText('message-trace/'+name),/21415|76190|不得收集/)
    }
    t.check('关闭参与只保留匿名消息计数',true)
  })
  await withScenario({},async ({run,makeSession,data})=>{
    await run(makeSession({content:'帮助东雪莲',messageId:'reserved'}))
    await run(makeSession({content:'/other',messageId:'other'}))
    assert.equal((await readFinal('reserved')).status,'handoff')
    assert.equal((await readFinal('other')).status,'unknown')
    data.writeText('ai-paused.txt','维护中')
    await run(makeSession({content:'普通发言',messageId:'maintenance'}))
    const row=await readFinal('maintenance')
    assert.equal(row.reason,'maintenance')
    assert.equal(row.turnId,undefined)
    t.check('维护保留早退记录，明确移交与仅调用 next 分开',true)
  })
}

// 真实聊天发送确认以适配器的非空编号为准，追踪失败不改变发送次数。
async function checkRealReply(t, fault) {
  await withScenario({data:{traceStorageFault:fault}},async ({ready, run,makeSession,harness})=>{
    const previous=global.fetch
    const mock=mockFetch([{json:{choices:[{message:{content:'测试已完成'}}]}}])
    global.fetch=mock.fetch
    try {
      await ready()
      let deliveries=0
      const session=makeSession({content:'<at id="90000"/> 今天好',messageId:'mention',async send(){
        deliveries++
        return ['42']
      }})
      await run(session)
      for (let i=0;i<150 && !deliveries;i++) await pause(20)
      assert.equal(deliveries,1)
      assert.equal(mock.calls.length,1)
      if (fault) {
        assert((await readPage()).incomplete)
        assert(harness.logs.some(log=>log.msg==='trace_storage_unavailable'))
      } else {
        const row=await readFinal('mention')
        assert.deepEqual([row.trigger,row.status,row.replyParts],['mention','replied',1])
        assert(row.firstConfirmedAt>=row.at && !row.preview)
        assert.equal(row.events.filter(e=>e.code==='model.attempt').length,1)
        assert(!JSON.stringify(row).includes('测试已完成'))
        const {queryTraceOverview}=require('../../lib/diagnostics/message-trace/query')
        const overview=await queryTraceOverview()
        assert.equal(overview.today.received,1)
        assert.equal(overview.today.replied,1)
        assert.equal(overview.today.averageMs,row.firstConfirmedAt-row.at)
        assert.equal(overview.lastConfirmedAt,row.firstConfirmedAt)
        assert.equal(overview.lastReceivedAt,row.at)
        assert.equal((await readPage({metric:'replied',from:overview.today.from})).total,1)
        assert.doesNotMatch(JSON.stringify(overview),/测试已完成|今天好|senderId|tester|preview/)
        assert.equal(mock.calls.length,1)
      }
      t.check(fault?'追踪目录不可写不阻塞真实回复':'提及机器人、模型尝试与协议确认共用一条记录',true)
    } finally { global.fetch=previous }
  })
}

// --- 真实频道队列、取消与隔离 --- //

// 虚拟时间只用于推进生产队列已有的 20 秒随机等待上限。
async function checkQueue(t) {
  await withScenario({fakeTimers:true,participationGroups:['10001','10002']},async ({makeSession,clock,harness})=>{
    const { traceMiddleware,traceEvent }=require('../../lib/diagnostics/message-trace/context')
    const { createChatTurn, submitChatTurn }=require('../../lib/lifecycle/chat-turn-execution')
    const { observeSend }=require('../../lib/diagnostics/message-trace/send')
    let release
    const pauseFirst=new Promise(resolve=>{release=resolve})
    // 同一平台编号在两个群中各有独立的 turnId，后续排队切换不能继承上一轮身份。
    const enqueue=traceMiddleware(async session=>{
      const turn=createChatTurn(session.guildId,session,harness.ctx)
      submitChatTurn(turn,session,async()=>{
        if(session.messageId==='shared' && session.guildId==='10001') await pauseFirst
        traceEvent('resource.task',{taskId:session.guildId+'-'+session.messageId})
        await observeSend(()=>Promise.resolve(['10']),'reply')
      },3,{random:session.messageId==='expired',recordImages:false,isFresh:()=>true})
    })
    try {
      for (const [guildId,messageId] of [['10001','shared'],['10001','wait'],['10001','expired'],['10001','rejected'],['10002','shared']]) {
        await enqueue(makeSession({guildId,channelId:guildId,messageId,send:async()=>['11']}),()=>{})
      }
      await clock.tick(20001)
      const expired=await readFinal('expired')
      assert.deepEqual([expired.status,expired.reason],['cancelled','queue_timeout'])
      const rejected=await readFinal('rejected')
      assert.deepEqual([rejected.status,rejected.reason],['failed','queue_full'])
      assert(rejected.events.some(e=>e.kind==='notice' && e.code==='send.confirmed'))
      t.check('排队过期取消、队满提示与业务失败独立统计',true)
    } finally { release() }
    await readFinal('wait')
    const records=(await readPage()).items
    assert.equal(records.length,5)
    assert.equal(new Set(records.map(row=>row.turnId)).size,5)
    for (const row of records.filter(item=>item.status==='replied')) {
      assert.equal(row.events.find(event=>event.code==='resource.task').taskId,row.channelId+'-'+row.messageId)
      assert.deepEqual(row.events.slice(-3).map(e=>e.code), ['turn.exited','turn.finished','queue.released'])
    }
    assert.equal(records.filter(row=>row.status==='replied').length,3)
    t.check('跨群重号与同群串行的异步任务归属正确',true)
  })
}

// --- 热开关与保留期 --- //

// 模拟管理员原子替换共享配置，验证停采、恢复、全局预览和单条复制。
async function checkPrivacy(t) {
  await withScenario({},async ({run,makeSession,data})=>{
    const file='message-trace-config.json'
    const { copyMessageTrace }=require('../../lib/diagnostics/message-trace/query')
    const { previewText }=require('../../lib/diagnostics/message-trace/privacy')
    for (const secret of ['Bearer ABCDEFG','配对码 1234','token=abcd','data:image/png;base64,AAAA','<think>内部</think>','sk-test-secret-12345']) {
      assert.equal(previewText(secret),undefined)
    }
    assert.equal(previewText('🌙'.repeat(31)), '🌙'.repeat(30))
    // 用实际文件监视周期更新，不注入测试专用刷新入口。
    async function replace(config) {
      data.writeText(file+'.new',config)
      fs.renameSync(data.pathFor(file+'.new'),data.pathFor(file))
      await pause(600)
    }
    await replace('{"enabled":false,"preview":false}')
    const off=await run(makeSession({content:'帮助东雪莲'}))
    assert(off.nextCalled)
    assert.equal((await readPage()).total,0)
    await replace('{"enabled":true,"preview":true}')
    await run(makeSession({content:'帮助东雪莲',messageId:'private-check'}))
    const row=await readFinal('private-check')
    assert.equal(row.preview,'帮助东雪莲')
    assert.doesNotMatch(await copyMessageTrace(row.id),/帮助东雪莲|tester|100000000|private-check/)
    assert.equal(await copyMessageTrace(''),null)
    await replace('broken')
    await run(makeSession({content:'帮助东雪莲',messageId:'bad-config'}))
    const page=await readPage({includePreview:true})
    assert.equal(await copyMessageTrace('no-such-record'),null)
    assert.equal(page.total,1)
    assert(!page.items[0].preview)
    t.check('追踪运行时停启、坏配置停采、预览关停及脱敏复制',true)
  })
  await withScenario({},async ({run,makeSession,data})=>{
    await run(makeSession({content:'本条应过期'}))
    const [row]=(await readPage()).items
    const {readTracePage}=require('../../lib/diagnostics/message-trace/storage')
    const page=await readTracePage(data.pathFor('message-trace'),{now:()=>row.at+86400000})
    assert.equal(page.total,0)
    assert.equal(page.removed,1)
    t.check('正常跳过满 24 小时从查询范围移除',true)
  })
}

// 以下场景和发送专项一起纳入既有场景入口。
async function run(t) {
  t.section('scenario: message trace')
  await checkConnectionEvidence(t)
  await checkDispatch(t)
  await checkIngress(t)
  await checkRealReply(t,false)
  await checkRealReply(t,true)
  await checkQueue(t)
  await checkPrivacy(t)
}
module.exports={run}
