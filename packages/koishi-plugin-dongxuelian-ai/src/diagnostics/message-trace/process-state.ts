// MODULE: 只以已登记进程确实不存在为异常退出证据，不将心跳延迟或权限拒绝当作停止。
import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
const { DATA_DIR } = require('../../core/constants') as typeof import('../../core/constants')
const root=join(DATA_DIR,'message-trace')
const file=join(root,'process.json')
const observations=join(root,'interrupted.json')
interface Owner {pid:number;id:string;at:number;disposed:boolean}
interface Exit {id:string;at:number}
const ttl=3*86400000

function readState(path:string):unknown {
  if (!statSync(path,{throwIfNoEntry:false})) return undefined
  if (statSync(path).size>1024*1024) throw new Error('process_state_too_large')
  return JSON.parse(readFileSync(path,'utf8'))
}
function writeProcessState(path:string,value:unknown) {
  mkdirSync(root,{recursive:true,mode:0o700})
  const temp=path+'.'+randomBytes(6).toString('hex')+'.tmp'
  try {writeFileSync(temp,JSON.stringify(value),{flag:'wx',mode:0o600});renameSync(temp,path)}
  finally {rmSync(temp,{force:true})}
}
function owner():Owner | undefined {
  const value=readState(file) as Owner | undefined
  if (value && (!Number.isSafeInteger(value.pid) || value.pid<1 || !Number.isSafeInteger(value.at) ||
    !/^[a-f0-9]{32}$/.test(value.id) || typeof value.disposed!=='boolean')) throw new Error('process_state_invalid')
  return value
}

export function readInterruptedProcesses(now:number):Exit[] {
  const raw=readState(observations) as Exit[] | undefined
  if (raw && (!Array.isArray(raw) || raw.some(row=>!Number.isSafeInteger(row.at) || !/^[a-f0-9]{32}$/.test(row.id)))) throw new Error('process_exit_invalid')
  const previous=(raw || []).filter(row=>row.at>now-ttl)
  const current=owner()
  if (current && !current.disposed && !previous.some(row=>row.id===current.id)) {
    try { process.kill(current.pid,0) }
    catch(error) {
      if ((error as NodeJS.ErrnoException).code==='ESRCH') {
        previous.push({id:current.id,at:now})
        if (previous.length>1000) previous.shift()
        writeProcessState(observations,previous)
      }
    }
  }
  return previous
}

export function recordProcessOwner(id:string,at:number,disposed:boolean):void {
  if (disposed) {
    const current=owner()
    if (current?.pid===process.pid) writeProcessState(file,{...current,disposed:true})
  } else {
    readInterruptedProcesses(at)
    writeProcessState(file,{pid:process.pid,id,at,disposed:false})
  }
}
