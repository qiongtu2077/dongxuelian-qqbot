'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { performance } = require('node:perf_hooks')
const { withScenario } = require('./scenarios/_setup')

// 用真实中间件及隔离的无触发消息测同步入口，绝不连接模型或读取真实数据。
async function measure(mode, count, rate) {
  const groups = Array.from({length:rate ? 16 : 1}, (_,i)=>String(10001+i))
  await withScenario({participationGroups:groups, data:{messageTrace:{enabled:mode==='on', preview:false}}}, async ({data, run, makeSession, harness}) => {
    const latencies = []
    const dir = data.pathFor('message-trace')
    const trace = require('../lib/diagnostics/message-trace/context')
    const dispatch = isolated ? trace.traceMiddleware(async () => {
      trace.traceMessageType({}, false)
      trace.traceEvent('rule.skip', {reason:'not_triggered'})
    }) : session => run(session,{flush:false})
    // 先预热，排除模块加载和首次初始化开销。
    const startRss = process.memoryUsage().rss
    let started
    let peakRss = startRss
    const inflight = new Set()
    for (let i = -50; i<count; i++) {
      const group = groups[Math.abs(i)%groups.length]
      const session = makeSession({guildId:group,channelId:group,content:'普通群聊 ' + i, messageId:'bench-' + i})
      if (!i) started=performance.now()
      if (i>0 && rate) {
        const delay = started + i*1000/rate - performance.now()
        if (delay>=1) await new Promise(resolve=>setTimeout(resolve,delay))
      }
      const before=performance.now()
      const pending=dispatch(session)
      if (i>=0) latencies.push(performance.now()-before)
      if (!rate || i<0) await pending
      else {
        inflight.add(pending)
        pending.then(()=>inflight.delete(pending))
        if (inflight.size>=64) await Promise.race(inflight)
      }
      if (i%50===0) peakRss=Math.max(peakRss,process.memoryUsage().rss)
    }
    await Promise.all(inflight)
    const elapsed=performance.now()-started
    await require('../lib/diagnostics/message-trace/context').flushMessageTraces()
    const rssMiB=process.memoryUsage().rss/1048576
    const heapMiB=process.memoryUsage().heapUsed/1048576
    const {readTracePage}=require('../lib/diagnostics/message-trace/storage')
    const cold=performance.now()
    const {total,dropped,incomplete,removed}=await readTracePage(dir)
    const hot=performance.now()
    const next=await readTracePage(dir,{page:2})
    const hotMs=performance.now()-hot
    if (next.incomplete || next.total!==total || next.items.length!==Math.min(50,Math.max(0,total-50))) throw new Error('分页不一致')
    const storageErrors=harness.logs.filter(log=>log.msg==='trace_storage_unavailable').length
    if (incomplete || dropped || total+removed!==(mode==='on' ? count+50 : 0)) process.exitCode=1
    const disk=fs.existsSync(dir) ? fs.readdirSync(dir,{recursive:true}).reduce((n,file)=>n+fs.statSync(path.join(dir,file)).size,0) : 0
    latencies.sort((a,b)=>a-b)
    const result={mode,isolated,count,heapMiB,coldMs:hot-cold,hotMs,syncP95ms:latencies[Math.ceil(.95*count)-1],elapsedMs:Math.round(elapsed),
      rate,perSecond:Math.round(count*1000/elapsed),peakRssMiB:Math.max(peakRss/1048576,rssMiB),rssMiB,disk,total,removed,dropped,incomplete,storageErrors}
    console.log(JSON.stringify(result))
  })
}

const mode=process.argv[2], count=Number(process.argv[3]||600), rate=Number(process.argv[4]||0)
const isolated=process.argv[5]==='trace-only'
if (!['off','on'].includes(mode) || !Number.isSafeInteger(count) || count<1 || !Number.isFinite(rate) || rate<0 || (process.argv[5] && !isolated)) {
  throw new Error('用法：off|on 消息条数 [目标条/秒] [trace-only]')
}
measure(mode,count,rate).catch(error=>{console.error(error); process.exitCode=1})
