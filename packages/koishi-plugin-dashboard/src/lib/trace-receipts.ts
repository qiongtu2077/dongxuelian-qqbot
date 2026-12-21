// MODULE: 独立控制台进程原子保存全局知悉和设备提醒回执，不授予设备身份。
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { loadManagementModule } from 'koishi-plugin-dongxuelian-ai/lib/public/management-runtime'
import type { Incident } from './trace-incidents'
const { DATA_DIR } = require('./paths') as typeof import('./paths')
const { eventKey } = loadManagementModule('diagnostics.runtimeEvents')
const dir=join(DATA_DIR,'message-trace')
const ttl=3*86400000
interface Receipt {id:string; key:string; lastAt:number; at:number}
interface ReceiptState {cursor:string|null; receipts:Receipt[]}
export interface DeviceIdentity { instanceId:string; deviceId:string }

function fileFor(device?:DeviceIdentity):string {
  if (!device) return join(dir,'known.json')
  return join(dir,`notified-${eventKey(JSON.stringify([device.instanceId,device.deviceId]))}.json`)
}

function load(device?:DeviceIdentity):ReceiptState {
  try {
    const state:ReceiptState=JSON.parse(readFileSync(fileFor(device),'utf8'))
    if (!Array.isArray(state.receipts) || state.receipts.some(entry=>!Number.isSafeInteger(entry.at) || !Number.isSafeInteger(entry.lastAt) ||
      !/^[0-9a-f]{24}$/.test(entry.id) || !/^[0-9a-f]{24}$/.test(entry.key))) throw new Error('无效回执')
    state.receipts=state.receipts.filter(item=>item.at>Date.now()-ttl)
    return state
  } catch(error) {
    if ((error as NodeJS.ErrnoException).code==='ENOENT') return {cursor:null,receipts:[]}
    throw error
  }
}

// 最早一条明细轮转后组编号可能改变，保留的相同对象时间段仍认作同一组。
function matches(entry:Receipt,item:Incident) {
  return entry.id===item.id || (entry.key===item.key && item.firstAt<=entry.lastAt && item.lastAt>=entry.lastAt)
}

function recorded(incidents:Incident[],receipts:Receipt[]) {
  const byKey=new Map<string,Receipt[]>()
  for (const entry of receipts) {
    const list=byKey.get(entry.key) || []
    list.push(entry)
    byKey.set(entry.key,list)
  }
  return new Set(incidents.filter(item=>byKey.get(item.key)?.some(entry=>matches(entry,item))).map(item=>item.id))
}

function save(items:Incident[],device?:DeviceIdentity):ReceiptState {
  const state=load(device)
  let changed=false
  for (const item of items) {
    const existing=state.receipts.find(entry=>matches(entry,item))
    if (existing && existing.lastAt>=item.lastAt) continue
    if (existing) { existing.lastAt=item.lastAt; existing.at=Date.now() }
    else state.receipts.push({id:item.id,key:item.key,at:Date.now(),lastAt:item.lastAt})
    state.cursor=item.id
    changed=true
  }
  if (!changed) return state
  mkdirSync(dir,{recursive:true,mode:0o700})
  const file=fileFor(device)
  const tmp=file+'.'+randomUUID()+'.tmp'
  try {
    writeFileSync(tmp,JSON.stringify(state),{mode:0o600,flag:'wx'})
    renameSync(tmp,file)
  } finally { rmSync(tmp,{force:true}) }
  return state
}

export function knownIncidents(incidents:Incident[]) { return recorded(incidents,load().receipts) }

export function markKnown(item:Incident):void { save([item]) }

/** 同时返回本设备已签收且仍需处理的编号，供手机撤下已知悉或已恢复的通知。 */
export function pendingReminders(device:DeviceIdentity, incidents:Incident[]) {
  const known=knownIncidents(incidents)
  const {cursor,receipts}=load(device)
  const delivered=recorded(incidents,receipts)
  const pending=incidents.filter(item=>item.needsAction && !known.has(item.id))
  const active=pending.filter(item=>delivered.has(item.id)).map(item=>item.id)
  const items=pending.filter(item=>!delivered.has(item.id))
    .reverse().slice(0,50).map(({id,category,count})=>({id,category,count}))
  return {cursor,items,active}
}

export function confirmReminders(device:DeviceIdentity, incidents:Incident[], ids:string[]) {
  const selected=incidents.filter(item=>ids.includes(item.id)).reverse()
  if (selected.length!==ids.length) throw new RangeError('异常编号已过期')
  return {cursor:save(selected,device).cursor}
}

export function forgetReminders(device:DeviceIdentity) { rmSync(fileFor(device),{force:true}) }
