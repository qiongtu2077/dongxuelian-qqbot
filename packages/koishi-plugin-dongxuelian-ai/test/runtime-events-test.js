'use strict'
const assert=require('node:assert/strict')
const fs=require('node:fs')
const {join,resolve}=require('node:path')
const {tmpdir}=require('node:os')
const {execFileSync}=require('node:child_process')

async function main(){
  const root=fs.mkdtempSync(join(tmpdir(),'lian-runtime-'))
  process.env.DONGXUELIAN_AI_DATA_DIR=root
  const runtime=resolve(__dirname,'../lib/diagnostics/message-trace/runtime.js')
  const {recordRuntime,readRuntimeEvents,observeMedia}=require(runtime)
  const action=disposal=>execFileSync(process.execPath,['-e',`const r=require(${JSON.stringify(runtime)});r.recordRuntime('service.ready','bot');${disposal?"r.recordRuntime('service.disposed','bot');":""}`])
  try {
    action(true)
    assert(!(await readRuntimeEvents()).rows.some(row=>row.code==='service.interrupted'))
    action(false)
    const before=Date.now()
    const first=(await readRuntimeEvents()).rows.filter(row=>row.code==='service.interrupted')
    assert.equal(first.length,1)
    assert(first[0].at>=before)
    assert.deepEqual((await readRuntimeEvents()).rows.filter(row=>row.code==='service.interrupted'),first)
    recordRuntime('service.ready','bot')
    assert.deepEqual((await readRuntimeEvents()).rows.filter(row=>row.code==='service.interrupted'),first)
    observeMedia('media_task_failed','media_image_analysis','private-task')
    observeMedia('media_task_done','media_image_analysis','private-task')
    const originalKill=process.kill
    try {
      process.kill=()=>{throw Object.assign(new Error(),{code:'EPERM'})}
      assert.equal((await readRuntimeEvents()).rows.filter(row=>row.code==='service.interrupted').length,1)
    } finally {process.kill=originalKill}
    const serialized=JSON.stringify(await readRuntimeEvents())
    assert(!serialized.includes('private-task') && !serialized.includes('pid'))
    assert(serialized.includes('media.available'))
    fs.writeFileSync(join(root,'message-trace','process.json'),'{broken')
    assert.equal((await readRuntimeEvents()).incomplete,true)
    console.log('PASS runtime process ownership: active, graceful, interrupted, permission-denied, repeat observation, privacy and corruption')
  } finally {fs.rmSync(root,{recursive:true,force:true})}
}
main().catch(error=>{console.error(error);process.exitCode=1})
