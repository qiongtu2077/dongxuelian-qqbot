'use strict'
const assert=require('node:assert/strict')
const {PassThrough}=require('node:stream')
const {readFileSync,readdirSync}=require('node:fs')
const {join}=require('node:path')
const {loadManagementModule}=require('koishi-plugin-dongxuelian-ai/lib/public/management-runtime')
const {RUNTIME_CODES, recordRuntime, observeMedia, readRuntimeEvents}=loadManagementModule('diagnostics.runtimeEvents')
const {describeRuntime,collectSignals}=require('../lib/trace-signals')
const {aggregateIncidents,incidentStats}=require('../lib/trace-incidents')
const {reminderRoutes}=require('../lib/routes/trace-incidents')
const prefix='/dashboard/api/message-trace/'

function checkTemplates() {
  const titles={
    'service.ready':'机器人插件已就绪','service.disposed':'机器人插件已卸载','service.start_failed':'机器人启动失败','service.stop_failed':'停止机器人失败',
    'service.interrupted':'观测到机器人进程停止',
    'protocol.online':'协议已上线','protocol.offline':'协议离线','protocol.connecting':'协议正在连接','protocol.stopped':'协议已主动停止',
    'protocol.switched':'协议服务已切换','protocol.switch_failed':'协议切换失败',
    'resource.critical':'可用内存进入红档','resource.available':'可用内存已退出红档',
    'media.failed':'媒体任务失败','media.available':'媒体处理已有成功记录',
    'config.saved':'配置已保存','config.failed':'配置保存失败','config.invalid':'配置读取失败','config.valid':'配置读取恢复',
    'maintenance.enabled':'已开启维护','maintenance.disabled':'已关闭维护',
    'push.report':'日报发送已确认','push.report_notice':'日报失败提示已投递','push.report_unknown':'日报发送结果未知',
    'push.reminder':'定时提醒已提交','push.reminder_failed':'定时提醒未完成',
  }
  assert.deepEqual(Object.keys(titles).sort(),Object.keys(RUNTIME_CODES).sort())
  for (const [code,title] of Object.entries(titles)) {
    const event={id:'a',code,subject:'bot',at:1,raw:'ETIMEDOUT'}
    const description=describeRuntime(event)
    assert.equal(description.title,title,code)
    for (const key of ['reason','impact','action']) assert(description[key],code+' '+key)
    assert.deepEqual(description,describeRuntime({...event,raw:'服务已经恢复'}))
    assert(!JSON.stringify(description).includes(event.raw))
  }
  assert.equal(describeRuntime({code:'protocol.offline',subject:'onebot'}).reason,'原因暂未确定')
}

function checkMerging() {
  const t=1800000
  const offline=(at,account='x')=>({id:`${account}-${at}`,code:'protocol.offline',at,subject:'onebot',account})
  const events=[offline(1),offline(t+1),offline(2*t+1),offline(t,'y'),offline(3*t+2)]
  const summarize=(extra=[],now=3*t+50)=>aggregateIncidents(collectSignals([],events.concat(extra)),now)
  const initial=summarize()
  assert.equal(initial.length,3)
  const first=initial.find(item=>item.firstAt===1)
  assert.deepEqual([first.count,first.firstAt,first.lastAt,first.state,first.needsAction],[3,1,2*t+1,'quiet',true])
  assert.equal(summarize([],2*t+2).find(item=>item.firstAt===1).state,'ongoing')
  const next=summarize([{...offline(3*t+3),code:'protocol.online'}])
  assert.equal(next.find(item=>item.firstAt===t).state,'quiet')
  assert.equal(next.filter(item=>item.state==='service' && !item.needsAction).length,2)
  assert.equal(next.find(item=>item.firstAt===1).id,first.id)
  const {stats}=incidentStats(next,1,3*t+3)
  assert.equal(stats.bins.reduce((sum,bin)=>sum+bin.count,0),5)
  const sample={id:'failure',status:'recovered',reason:'fallback_confirmed',group:'10001',at:10,firstConfirmedAt:500,updatedAt:650,
    signals:[{code:'model.failure',reason:'TIMEOUT',at:11,provider:'test',model:'original',requestId:'one'},
      {code:'model.success',fallback:true,at:300,provider:'test',model:'backup',requestId:'one'}]}
  const [fallback]=aggregateIncidents(collectSignals([sample],[]),700)
  assert.deepEqual([fallback.state,fallback.needsAction,fallback.recoveredMs],['fallback',false,490])
  const [fixed]=aggregateIncidents(collectSignals([sample,{id:'second',status:'replied',signals:[{code:'model.success',at:710,provider:'test',model:'original'}]}],[]),800)
  assert.equal(fixed.state,'service')
  const [restarted]=aggregateIncidents(collectSignals([], [{id:'exit',at:1,subject:'bot',code:'service.interrupted'},
    {id:'ready',at:2,subject:'bot',code:'service.ready'}]),3)
  assert.equal(restarted.state,'service')
  assert.equal(restarted.needsAction,false)
  assert.equal(collectSignals([{id:'a',reason:'blacklist',status:'blocked'},{id:'b',reason:'random_miss',status:'skipped'}],[]).length,0)
}

function send(routes,ids) {
  return new Promise(resolve=>{
    const req=Object.assign(new PassThrough(),{headers:{'x-device-id':'attacker-selected'}})
    const res={writeHead(status){this.status=status},end(text){resolve({status:this.status,...JSON.parse(text)})}}
    routes[ids?'POST '+prefix+'reminders/confirm':'GET '+prefix+'reminders'](req,res)
    req.end(ids?JSON.stringify({ids}):undefined)
  })
}

async function checkDevices(id,second) {
  const a={instanceId:'instance',deviceId:'phone-1'}
  const b={instanceId:'instance',deviceId:'phone-2'}
  let active=true
  const one=reminderRoutes(()=>active?a:null),two=reminderRoutes(()=>b)
  const initial=await send(one)
  assert(initial.items.some(row=>row.id===id))
  assert(initial.items.every(row=>Object.keys(row).sort().join(',')==='category,count,id'))
  assert.deepEqual(await send(one),initial)
  const confirmed=await send(one,[id])
  assert.equal(confirmed.cursor,id)
  assert.deepEqual(await send(one,[id]),confirmed)
  assert(!(await send(one)).items.some(row=>row.id===id))
  assert.deepEqual((await send(one)).active,[id])
  assert.deepEqual((await send(two)).active,[])
  assert((await send(two)).items.some(row=>row.id===id))
  assert((await send(reminderRoutes(()=>({...a,instanceId:'other'})))).items.some(row=>row.id===id))
  const during=send(one)
  active=false
  assert.equal((await during).status,403)
  assert.equal((await send(one,[second])).status,403)
  return two
}

async function exercise({dir,request,admin,login,ids}) {
  checkTemplates()
  checkMerging()
  const get=(url,identity=admin)=>request('GET',identity,undefined,prefix+url)
  const acknowledge=(id,identity=admin)=>request('POST',identity,{id},prefix+'known')
  for (const name of ['activity','incidents','incident','reminders']) {
    assert.equal((await get(name,{})).status,401)
    assert.equal((await get(name,login)).status,403)
  }
  assert.equal((await get('reminders?deviceId=phone-1',{...admin,'x-device-id':'phone-1'})).status,403)
  assert.equal((await request('POST',admin,{ids:[ids[1]]},prefix+'reminders/confirm')).status,403)
  assert.equal((await acknowledge('a'.repeat(24),login)).status,403)
  const account='private-account-value'
  recordRuntime('service.start_failed','bot')
  recordRuntime('protocol.offline','onebot',account)
  recordRuntime('resource.critical','memory')
  recordRuntime('config.invalid','participation')
  observeMedia('media_task_failed','media_image_cache','secret-task-value')
  const events=await get('activity')
  assert(events.items.some(row=>row.code==='model.backup' && row.traceId===ids[5]))
  assert(!events.items.some(row=>row.code==='message.received' || row.code==='model.success'))
  assert(!JSON.stringify(events).includes('示例正文'))
  assert(!JSON.stringify(await readRuntimeEvents()).includes(account))
  const result=await get('incidents')
  assert.equal(result.stats.categories,7)
  assert.equal(result.stats.bins.reduce((n,bin)=>n+bin.count,0),result.stats.count)
  const timeout=result.items.find(item=>item.code==='model.TIMEOUT')
  assert.deepEqual([timeout.count,timeout.recoveries,timeout.failures,timeout.recoveredMs],[2,1,1,300])
  assert.equal(timeout.state,'ongoing')
  const detail=await get('incident?id='+timeout.id)
  assert.deepEqual(detail.items,[{id:'10001',name:'测试群',count:2}])
  const links=await get('list?incident='+timeout.id)
  assert.deepEqual(links.items.map(row=>row.id).sort(),[ids[5],ids[6]])
  assert((await get('detail?id='+ids[5])).related.some(row=>row.id===timeout.id))
  assert.equal((await get('today')).focus.length,3)
  assert.equal((await get('list?incident=invalid')).status,400)
  assert.equal((await get('incidents?category=bad')).status,400)
  assert.equal((await get('activity?page=-1')).status,400)
  assert.equal((await acknowledge('f'.repeat(24))).status,404)
  const fault=result.items.find(row=>row.code==='service.start_failed')
  const device=await checkDevices(fault.id,timeout.id)
  await send(device,[fault.id,timeout.id])
  assert.equal((await send(device)).active.length,2)
  const confirmed=await Promise.all([acknowledge(timeout.id),acknowledge(fault.id),acknowledge(fault.id)])
  assert(confirmed.every(row=>row.status===200 && row.item.known))
  assert.deepEqual((await get('incident?id='+fault.id)).item,{...fault,known:true})
  assert.deepEqual((await send(device)).active,[])
  assert(!(await send(device)).items.some(row=>row.id===fault.id || row.id===timeout.id))
  assert(!(await get('today')).focus.some(row=>row.id===fault.id))
  recordRuntime('protocol.online','onebot',account)
  const protocol=(await get('incidents?category=protocol')).items[0]
  assert.equal(protocol.state,'service')
  assert(!(await send(device)).items.some(row=>row.id===protocol.id))
  const root=join(dir,'message-trace')
  for (const name of readdirSync(root).filter(name=>/^(runtime-|known\.|notified-)/.test(name))) {
    assert.doesNotMatch(readFileSync(join(root,name),'utf8'),/private-account-value|secret-task-value|示例正文|示例昵称|phone-1/)
  }
  console.log('PASS 26 runtime templates, seven incident categories, timeline links, acknowledgement and device receipt isolation')
}
module.exports={exercise}
