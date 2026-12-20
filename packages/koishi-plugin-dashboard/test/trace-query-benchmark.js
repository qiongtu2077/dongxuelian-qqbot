'use strict'
const assert=require('node:assert/strict')
const fs=require('node:fs')
const {tmpdir}=require('node:os')
const {join}=require('node:path')
const {execFileSync}=require('node:child_process')
const {request}=require('./message-trace-test')

async function writeSample(root) {
  const {createTraceStore}=require('../../koishi-plugin-dongxuelian-ai/lib/diagnostics/message-trace/storage')
  const writer=createTraceStore(join(root,'message-trace'))
  const start=Date.now()-30000000
  try {
    for(let i=0;i<30000;i++) {
      const at=start+i*1000
      const id=(i+1).toString(16).padStart(32,'0')
      const status=i%10===0 ? 'failed' : i%2 ? 'skipped':'replied'
      const row={id,status,at,updatedAt:at+200,direct:false,incomplete:false,pendingSends:0,channelId:String(10000+i%11),
        senderId:'40000',messageTypes:['text'],events:[],reason:'not_triggered'}
      if (status!=='skipped') {
        row.reason=status==='replied'?'protocol_confirmed':'chat_failed'
        row.trigger='mention'
        const model={module:'model',requestId:id,provider:'fixture',model:status==='failed'?'busy':'available',purpose:'chat'}
        row.events.push({...model,at,code:'model.attempt'},{...model,at:at+150,code:status==='failed'?'model.failure':'model.success',reason:status==='failed'?'TIMEOUT':undefined})
        if (status==='replied') row.firstConfirmedAt=at+200
      } else row.events.push({at,code:'rule.skip',module:'policy',reason:row.reason})
      writer.enqueue(row)
      if (i%500===499) await writer.flush()
    }
  } finally { await writer.close() }
}

async function readSample() {
  const auth=require('../lib/auth')
  const headers={authorization:'Bearer '+auth.createToken(),'x-admin-token':auth.createAdminToken()}
  const query=async name=>{
    const res=await request('GET',headers,undefined,'/dashboard/api/message-trace/'+name)
    assert.equal(res.status,200,name)
    assert.equal(res.incomplete,false,name)
    return res
  }
  const before=process.memoryUsage().rss
  require('../lib/router')
  const initialized=process.memoryUsage().rss
  const start=performance.now()
  const [list,today,incidents,activity]=await Promise.all(['list','today','incidents','activity'].map(query))
  const coldMs=performance.now()-start
  assert.equal(list.total,15000)
  assert.equal(list.items.length,50)
  assert.equal(today.focus.length,1)
  assert.equal(activity.total,0)
  assert.equal(incidents.total,1)
  const item=incidents.items[0]
  assert.deepEqual([item.traceCount,item.failures,item.groupCount],[3000,3000,11])
  const elapsed=[]
  for(let i=1;i<=10;i++) {
    const begin=performance.now()
    const [page,related,detail]=await Promise.all([query('list?all=1&page='+i),query(`list?incident=${item.id}&reason=TIMEOUT&page=${i}`),query('incident?id='+item.id)])
    elapsed.push(performance.now()-begin)
    assert.equal(page.total,30000)
    assert.equal(related.total,3000)
    assert.equal(related.items.length,50)
    assert(related.items.every(row=>row.status==='failed' && !row.events))
    assert.equal(detail.total,11)
    assert.equal(parseInt(page.items[0].id,16),30000-(i-1)*50)
  }
  const rss=process.memoryUsage().rss
  console.log(JSON.stringify({coldMs,hotMaxMs:Math.max(...elapsed),rssDeltaMiB:(rss-before)/1048576,queryRssMiB:(rss-initialized)/1048576,records:30000,failures:item.failures,queries:34}))
}

async function main(){
  if (process.argv[2]==='read') return readSample()
  const root=fs.mkdtempSync(join(tmpdir(),'dashboard-log-benchmark-'))
  try {
    Object.assign(process.env,{DONGXUELIAN_AI_DATA_DIR:root,KOISHI_DIR:root,KOISHI_APP_DIR:root,GLOBAL_LOCAL_MODE:''})
    await writeSample(root)
    execFileSync(process.execPath,[__filename,'read'],{stdio:'inherit',timeout:120000})
  } finally {fs.rmSync(root,{recursive:true,force:true})}
}
main().catch(error=>{console.error(error);process.exitCode=1})
