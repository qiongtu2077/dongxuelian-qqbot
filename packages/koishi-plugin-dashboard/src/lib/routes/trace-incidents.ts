// MODULE: 运行动态和异常共用服务端快照；设备身份必须由认证层提供。
import type { IncomingMessage, ServerResponse } from 'node:http'
import { categories } from '../trace-signals'
import { incidentHeader, incidentStats, readIncidentEvidence } from '../trace-incidents'
import { knownIncidents, markKnown, pendingReminders, confirmReminders } from '../trace-receipts'
import type { DeviceIdentity } from '../trace-receipts'
import { mobileSession } from '../mobile-auth'
import { timeRange } from './trace-query'
import { readSavedGroupNames } from './participation'
const { requireAdmin } = require('../auth') as typeof import('../auth')
const { json, collectBody } = require('../utils') as typeof import('../utils')
const validId=/^[0-9a-f]{24}$/
const route='/dashboard/api/message-trace/'

function problem(res:ServerResponse,error:unknown) {
  if (error instanceof RangeError || error instanceof SyntaxError) return json(res,{ok:false,message:'请检查筛选条件或异常编号。'},400)
  return json(res,{ok:false,incomplete:true,message:'异常记录暂不可用，请检查数据目录或查看原始日志。'},503)
}

function pageOf<T>(items:T[],params:URLSearchParams) {
  const text=params.get('page') ?? '1'
  if (!/^[1-9]\d{0,4}$/.test(text)) throw new RangeError()
  const page=Number(text)
  return {items:items.slice((page-1)*50,page*50),total:items.length,page,limit:50}
}

function names() {
  try { return readSavedGroupNames() } catch { return {} as Record<string,string> }
}

async function read(req:IncomingMessage,res:ServerResponse,path:string,url:URL) {
  if (!requireAdmin(req,res)) return
  res.setHeader?.('Cache-Control','no-store')
  try {
    const {now,incidents,activity,timeZone,incomplete,daily}=await readIncidentEvidence()
    const params=url.searchParams
    const window=timeRange(params,now)
    const info={ok:true,timeZone,incomplete,window,categories}
    const category=params.get('category')
    if (category && !Object.prototype.hasOwnProperty.call(categories,category)) throw new RangeError()
    if (path===route+'activity') {
      const rows=activity.filter(row=>row.at>=window.from && row.at<window.to && (!category || row.category===category))
      const page=pageOf(rows,params)
      return json(res,{...info,...page,items:page.items.map(({id,code,category,title,reason,impact,action,objectLabel,at,traceId})=>
        ({id,code,category,title,reason,impact,action,objectLabel,at,traceId}))})
    }
    const known=knownIncidents(incidents)
    if (path===route+'incident') {
      const id=params.get('id') || ''
      if (!validId.test(id)) throw new RangeError()
      const item=incidents.find(entry=>entry.id===id)
      if (!item) return json(res,{ok:false,message:'未找到异常，关联明细可能已超过三天或因容量限制被清理。'},404)
      const labels=names()
      const groups=Array.from(item.groups,([id,count])=>({id,count,name:labels[id] || `群 ${id}`})).sort((a,b)=>b.count-a.count)
      return json(res,{...info,item:incidentHeader(item,known.has(id)),...pageOf(groups,params)})
    }
    const base=incidents.filter(item=>!category || item.category===category)
    const {items,stats}=incidentStats(base,Math.min(window.to-1,Math.max(window.from,now-3*86400000)),window.to)
    const filter=params.get('filter') || 'all'
    if (!['all','pending','recovered','unknown','known'].includes(filter)) throw new RangeError()
    const rows=items.filter(item=>filter==='all' || (filter==='known' && known.has(item.id)) ||
      (filter==='pending' && item.needsAction) || (filter==='recovered' && ['service','fallback'].includes(item.state)) ||
      (filter==='unknown' && item.state==='unknown'))
    const page=pageOf(rows,params)
    return json(res,{...info,...page,items:page.items.map(item=>incidentHeader(item,known.has(item.id))),stats,daily})
  } catch (error) { problem(res,error) }
}

function acknowledge(req:IncomingMessage,res:ServerResponse) {
  if (!requireAdmin(req,res)) return
  collectBody(req,res,async text=>{
    try {
      const id=JSON.parse(text)?.id
      if (typeof id!=='string' || !validId.test(id)) throw new RangeError()
      const {incidents}=await readIncidentEvidence()
      const item=incidents.find(row=>row.id===id)
      if (!item) return json(res,{ok:false,message:'异常不存在或已清理。'},404)
      markKnown(item)
      json(res,{ok:true,item:incidentHeader(item,true)})
    } catch(error) { problem(res,error) }
  },{maxBytes:1024})
}

type Identify = (req:IncomingMessage)=>DeviceIdentity | null
export function reminderRoutes(identify:Identify) {
  async function handle(req:IncomingMessage,res:ServerResponse,text?:string) {
    const denied=()=>json(res,{ok:false,code:'DEVICE_REQUIRED',message:'需要有效的设备授权。'},403)
    try {
      res.setHeader?.('Cache-Control','no-store')
      const device=identify(req)
      if (!device) return denied()
      const {incidents,incomplete}=await readIncidentEvidence()
      const current=identify(req)
      if (!current || device.instanceId!==current.instanceId || device.deviceId!==current.deviceId) return denied()
      if (text===undefined) return json(res,{ok:true,incomplete,...pendingReminders(device,incidents)})
      const ids=JSON.parse(text)?.ids
      if (!Array.isArray(ids) || !ids.length || ids.length>50 || new Set(ids).size!==ids.length || ids.some(id=>typeof id!=='string' || !validId.test(id))) throw new RangeError()
      json(res,{ok:true,...confirmReminders(device,incidents,ids)})
    } catch(error) { problem(res,error) }
  }
  return {
    'GET /dashboard/api/message-trace/reminders':(req:IncomingMessage,res:ServerResponse)=>handle(req,res),
    'POST /dashboard/api/message-trace/reminders/confirm':(req:IncomingMessage,res:ServerResponse)=>collectBody(req,res,body=>handle(req,res,body),{maxBytes:2048}),
  }
}

export const routes={
  'GET /dashboard/api/message-trace/activity':read,
  'GET /dashboard/api/message-trace/incidents':read,
  'GET /dashboard/api/message-trace/incident':read,
  'POST /dashboard/api/message-trace/known':acknowledge,
  ...reminderRoutes(req=>{
    const identity=mobileSession(req)
    return identity ? {deviceId:identity.device.id,instanceId:identity.instanceId} : null
  }),
}
