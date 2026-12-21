/** 设备控制。只允许受管服务和已知配置，历史回执不记录请求体、口令或真实账号。 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync, renameSync, existsSync, unlinkSync } from 'node:fs'
import { cpus } from 'node:os'
import { join } from 'node:path'
import { loadManagementModule } from 'koishi-plugin-dongxuelian-ai/lib/public/management-runtime'
import { mobileSession, mobileSource } from '../mobile-auth'
import { readMobileRegistry, updateMobileRegistry, controlActions, controlId, type ControlReceipt } from '../mobile-state'
import { selectedProtocol, serviceState, switchProtocol, systemctl, withProtocolLock } from '../protocol-runtime'
import { clearSlSession, connectSlAccount } from '../snowluma-client'
import { saveParticipationUpdate, readSavedGroupNames } from './participation'
import bot = require('./bot')
const { DATA_DIR } = require('../paths') as typeof import('../paths')
const { requireAdmin } = require('../auth') as typeof import('../auth')
const { collectBody, json } = require('../utils') as typeof import('../utils')

const policy = loadManagementModule('core.participationPolicy')
const { recordRuntime } = loadManagementModule('diagnostics.runtimeEvents')
const maintenance = join(DATA_DIR, 'ai-paused.txt')
const throttle = join(DATA_DIR, 'ai-throttle-config.json')
const botUnit = 'lian-koishi.service'
const executing = new Set<string>()
type Action = typeof controlActions[number]
interface Command {id:string; revision:string; action:Action; value?:boolean|number|string; groupId?:string}

// --- 进程、账号与主机采样 --- //

/** 使用两次主机累计时间的差值，不将系统负载或进程 CPU 时间当作利用率。 */
function sampleCpu() {
  return cpus().reduce((sum, cpu) => {
    sum.idle += cpu.times.idle
    sum.total += Object.values(cpu.times).reduce((a,b)=>a+b,0)
    return sum
  }, {idle:0,total:0})
}
let previous = sampleCpu()
let sampledAt = Date.now()
let percent:number|null = null

/** 同一秒的客户端共享样本。 */
export function hostCpu() {
  const now = Date.now()
  if (now - sampledAt >= 1000) {
    const next = sampleCpu()
    const total = next.total - previous.total
    const idle = next.idle - previous.idle
    percent = total > 0 && idle >= 0 && idle <= total ? Math.round(1000*(1-idle/total))/10 : null
    previous = next
    sampledAt = now
  }
  return {percent, sampledAt}
}

/** 状态证据过期后不继续显示在线。机器人的当前进程必须仍存在。 */
export function connectionEvidence(now:number) {
  const qq = bot.readKoishiSelfId()
  const unknown = { masked:qq ? '••••'+qq.slice(-3) : '', adapter:'unknown', account:'unknown', uptimeMs:null }
  try {
    const row = JSON.parse(readFileSync(join(DATA_DIR,'bot-connection.json'),'utf8'))
    if (!Number.isSafeInteger(row.pid) || row.pid<=0 || !Number.isSafeInteger(row.at) || row.at>now ||
        now-row.at>75000 || !Number.isSafeInteger(row.startedAt) || row.startedAt>row.at ||
        !['connected','connecting','offline','unknown'].includes(row.adapter) ||
        !['unknown','online','offline','mismatch'].includes(row.account)) return unknown
    process.kill(row.pid,0)
    return { masked:/^••••\d{1,3}$/.test(row.masked) ? row.masked : unknown.masked,
      adapter:row.adapter, account:row.account, uptimeMs:now-row.startedAt }
  } catch { return unknown }
}

// --- 配置快照和签收事务 --- //

/** 读取与网页共享的配置，损坏文件不当作默认设置覆盖。 */
function settings() {
  const maxPerMinute = existsSync(throttle) ? JSON.parse(readFileSync(throttle,'utf8')).maxPerMinute : 20
  if (!Number.isFinite(maxPerMinute) || maxPerMinute<1) throw new Error('无效频率')
  return { enabled:existsSync(maintenance) && !!readFileSync(maintenance,'utf8'), maxPerMinute,
    policy:policy.readParticipationPolicy(), provider:selectedProtocol(), selfId:bot.readKoishiSelfId() }
}

/** 版本包括当前配置和最后一次已受理操作，防止两台设备依据同一旧页面连续提交。 */
function digest(value:unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

/** 请求只接受具有明确语义的目标值，禁止隐式翻转。 */
function validate(body:Command) {
  if (!body || typeof body.id!=='string' || !controlId.test(body.id) ||
      typeof body.revision!=='string' || !/^[a-f0-9]{64}$/.test(body.revision) || !controlActions.includes(body.action)) return false
  switch(body.action) {
    case 'rate': return typeof body.value==='number' && Number.isSafeInteger(body.value) && body.value>0
    case 'protocol': return body.value==='sl' || body.value==='napcat'
    case 'group': return typeof body.groupId==='string' && policy.GROUP_ID_PATTERN.test(body.groupId) && typeof body.value==='boolean'
    case 'private': case 'maintenance': return typeof body.value==='boolean'
    default: return body.value===undefined
  }
}

/** 失去执行进程后，查询和下一次提交都应看到未知结果。 */
function reconcile(row:ControlReceipt) {
  if (row.state!=='running') return
  if (row.owner===process.pid) {
    if (executing.has(row.id)) return
  } else {
    try { process.kill(row.owner,0); return }
    catch (error) { if ((error as NodeJS.ErrnoException).code!=='ESRCH') throw error }
  }
  row.state='unknown'
  row.steps.push('未能保存最终结果，请核对实际状态')
}

/** 仅向发起设备返回结果和固定说明，不回显内部错误。 */
function view(row:ControlReceipt) {
  reconcile(row)
  const {id,action,state,steps,at}=row
  return {id,action,state,steps,at}
}

/** 跨进程互斥由设备注册表事务保证。控制台重启后只标记结果未知，不补发。 */
function reserve(body:Command,actor:string,source:string) {
  if (!validate(body)) throw new RangeError()
  return updateMobileRegistry(data=>{
    if (!data.devices.some(d=>d.id===actor && !d.revokedAt)) throw new RangeError()
    const rows = data.controls ??= []
    const hash = digest([body.action,body.value,body.groupId,body.revision])
    const old = rows.find(r=>r.id===body.id)
    if (old) return old.actor===actor && old.digest===hash ? {previous:old} : {error:'OPERATION_CONFLICT'}
    const last = rows[rows.length-1]
    if (last) reconcile(last)
    if (last?.state==='running') return {error:'CONTROL_BUSY'}
    const config=settings()
    if (digest([config,last?.id])!==body.revision) return {error:'CONFIG_CHANGED'}
    if (body.action==='group' && !Object.prototype.hasOwnProperty.call(config.policy.groups,body.groupId!)) throw new RangeError()
    const row:ControlReceipt={id:body.id,digest:hash,action:body.action,actor,owner:process.pid,at:Date.now(),state:'running',steps:['设备与配置版本已核对']}
    rows.push(row)
    data.controls=rows.slice(-128)
    data.audits.push({at:row.at,source,event:'control.accepted.'+body.action,actorId:actor,ok:true})
    return {accepted:row}
  })
}

/** 仅写入固定配置文件，同目录替换后由调用方回读。 */
function replace(file:string,text:string) {
  const tmp=file+'.'+randomUUID()
  writeFileSync(tmp,text,{mode:0o600,flag:'wx'})
  renameSync(tmp,file)
}

/** 使用已有参与事务和协议锁。服务命令仅作用于项目已安装的 systemd 单元。 */
async function execute(body:Command):Promise<string[]> {
  const {action,value,groupId}=body
  switch (action) {
    case 'maintenance':
      if (value) replace(maintenance,'优化中，别急')
      else if (existsSync(maintenance)) unlinkSync(maintenance)
      if (settings().enabled!==value) throw new Error()
      recordRuntime(value?'maintenance.enabled':'maintenance.disabled','maintenance')
      break
    case 'rate':
      replace(throttle, JSON.stringify({maxPerMinute:value}))
      if (settings().maxPerMinute!==value) throw new Error()
      recordRuntime('config.saved','throttle')
      break
    case 'private': case 'group':
      saveParticipationUpdate({kind:action,groupId,enabled:value as boolean})
      break
    case 'protocol': case 'protocolRestart': {
      const target=action==='protocolRestart' ? selectedProtocol() : value as 'sl'|'napcat'
      clearSlSession()
      const status=await switchProtocol(target)
      if (status.selected!==target || status[target]?.state!=='active') throw new Error()
      recordRuntime('protocol.switched',target)
      return ['协议服务已启动','请另行核对扫码登录与账号']
    }
    case 'connect': {
      if (selectedProtocol()!=='sl') throw new Error()
      const result=await withProtocolLock(connectSlAccount)
      if (!result.connected) throw new Error()
      return ['已核对 SnowLuma 账号','机器人连接已恢复']
    }
    default:
      await withProtocolLock(async()=>{
        const before=await serviceState(botUnit)
        if (before.state==='missing' || (action==='start' && before.state==='active')) throw new Error()
        await systemctl(action,botUnit)
        const after=await serviceState(botUnit)
        if (after.state!==(action==='stop'?'inactive':'active')) throw new Error()
      })
      return ['服务命令已返回',action==='stop'?'已确认服务停止':'已确认进程启动，账号需单独核对']
  }
  return ['配置已写入','回读一致']
}

/** 无论手机是否已断线，完成后更新原编号的结果。 */
async function complete(body:Command,source:string) {
  let steps:string[]
  let ok=true
  try { steps=await execute(body) }
  catch {
    ok=false
    steps=[body.action==='connect'?'未确认连接，请核对扫码账号及机器人进程':
      ['start','stop','restart','protocol','protocolRestart'].includes(body.action)?
        '服务操作未确认，请核对受管服务、运行权限和原始日志':'保存或回读失败，请刷新检查配置']
  }
  updateMobileRegistry(data=>{
    const row=data.controls!.find(item=>item.id===body.id)!
    row.state=ok?'confirmed':'failed'
    row.steps.push(...steps)
    data.audits.push({at:Date.now(),source,event:'control.'+row.state+'.'+row.action,actorId:row.actor,ok})
  })
}

// --- 路由与权限 --- //

/** 每次读取或收齐写入正文后重新检查设备和管理员权限。 */
function control(req:IncomingMessage,res:ServerResponse,_path:string,url:URL) {
  res.setHeader('Cache-Control','no-store')
  /** 在受理后立即响应，执行结果由设备按编号拉取。 */
  function handle(text?:string) {
    try {
      const actor=mobileSession(req)?.device.id
      if (!actor) return json(res,{ok:false,code:'DEVICE_REQUIRED'},403)
      if (!requireAdmin(req,res,'verified')) return
      if (text===undefined) {
        const rows=readMobileRegistry().controls || []
        const id=url.searchParams.get('id')
        const own=rows.filter(r=>r.actor===actor && (!id || r.id===id))
        const last=rows[rows.length-1]
        const config=settings()
        const {selfId,...publicConfig}=config
        return json(res,{ok:true,...publicConfig,revision:digest([config,last?.id]),groups:readSavedGroupNames(),
          operation:own.length?view(own[own.length-1]):null,managed:process.platform==='linux'})
      }
      const body:Command=JSON.parse(text)
      const source=mobileSource(req)
      const result=reserve(body,actor,source)
      if (result.error) return json(res,{ok:false,code:result.error},409)
      if (result.accepted) {
        executing.add(body.id)
        void complete(body,source).catch(()=>console.error('控制台操作结果保存失败，请核对设备记录'))
          .finally(()=>executing.delete(body.id))
      }
      json(res,{ok:true,operation:view(result.previous || result.accepted!)},202)
    } catch (error) {
      if (error instanceof SyntaxError || error instanceof RangeError) return json(res,{ok:false,code:'INVALID_CONTROL'},400)
      json(res,{ok:false,code:'CONTROL_UNAVAILABLE'},503)
    }
  }
  if (req.method==='GET') handle()
  else collectBody(req,res,handle,{maxBytes:2048})
}

export const routes={
  'GET /dashboard/api/mobile/control':control,
  'POST /dashboard/api/mobile/control':control,
}
