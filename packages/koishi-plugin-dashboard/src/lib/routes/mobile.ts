// MODULE: 首台设备通过本机或受信 SSH 配对，已配对手机可签名进入设备管理。
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createPairing, cancelPairing, pairDevice, deviceChallenge, authenticateDevice, mobileSession, mobileSource,
  beginMobileMigration, authorizeMobileMigration, manualPairingInfo,
  mobileLoginLimited, recordMobileLogin, revokeMobileDevice, closeMobileSession, MobileAuthError } from '../mobile-auth'
import { ensureMobileIdentity, publicMobileIdentity } from '../mobile-identity'
import { readMobileRegistry, updateMobileRegistry } from '../mobile-state'
import { isMobileRequest } from '../mobile-transport'
import { isSshRequest, hasTrustedDashboardAccess } from '../trusted-access'
import { forgetReminders } from '../trace-receipts'
import { routes as controlRoutes } from './mobile-control'
const { requireAdmin } = require('../auth') as typeof import('../auth')
const { json,collectBody,isLoopbackAddress } = require('../utils') as typeof import('../utils')

// --- 管理与登录的来源边界 --- //

// 仅可通过受信入口管理配对信息，签发和取消还需要管理员复核。
function trustedPairing(req:IncomingMessage,res:ServerResponse):boolean {
  if (mobileSession(req)?.session.tools) return true
  if(isMobileRequest(req) || (!isSshRequest(req) && !isLoopbackAddress(mobileSource(req)))) {
    json(res,{ok:false,message:'请通过服务器本机或受信 SSH 通道管理配对码。',code:'TRUSTED_PAIRING_REQUIRED'},403)
    return false
  }
  return requireAdmin(req,res,req.method === 'GET' ? 'normal' : 'verified')
}
// 仅返回稳定的公开错误，避免回显认证材料和服务器文件路径。
function errorResponse(res:ServerResponse,error:unknown) {
  if(error instanceof MobileAuthError) return json(res,{ok:false,code:error.code,message:error.message},error.status)
  if(error instanceof RangeError || error instanceof SyntaxError || error instanceof TypeError) return json(res,{ok:false,code:'INVALID_REQUEST',message:'请求格式无效。'},400)
  json(res,{ok:false,code:'DEVICE_STORE_UNAVAILABLE',message:'设备认证暂不可用，请检查数据目录和证书。'},503)
}

// 旧通道只负责取证，不在共享套接字上签发可用的 HTTPS 会话。
function migrationOperation(req:IncomingMessage,res:ServerResponse,path:string) {
  res.setHeader('Cache-Control','no-store')
  if (!isSshRequest(req) || !hasTrustedDashboardAccess(req,path)) {
    return json(res,{ok:false,code:'MIGRATION_TRANSPORT_REQUIRED',message:'迁移仅限旧设备的受信隧道'},403)
  }
  try {
    if (mobileLoginLimited('ssh')) return json(res,{ok:false,code:'LOGIN_LOCKED',message:'迁移失败次数过多，请稍后再试'},429)
  } catch (error) { return errorResponse(res,error) }
  collectBody(req,res,text=>{
    try {
      const body = JSON.parse(text)
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new TypeError()
      const result = path.endsWith('/challenge') ? beginMobileMigration(body) : authorizeMobileMigration(body)
      if (result.purpose === 'migrate') recordMobileLogin('migration.proved','ssh',true)
      json(res,{ok:true,...result})
    } catch (error) {
      try { recordMobileLogin('migration.failed','ssh',false) } catch { return errorResponse(res,new Error()) }
      errorResponse(res,error)
    }
  },{maxBytes:8192})
}

// 公网入口只允许核对、单次兑换和登录，不允许为旧设备签发迁移资格。
function publicOperation(req:IncomingMessage,res:ServerResponse,path:string) {
  res.setHeader?.('Cache-Control','no-store')
  if(!isMobileRequest(req)) return json(res,{ok:false,message:'请通过已核对指纹的 HTTPS 入口连接。'},403)
  const source=mobileSource(req)
  try {
    if(mobileLoginLimited(source)) return json(res,{ok:false,code:'LOGIN_LOCKED',message:'连续验证失败，请十五分钟后重试。'},429)
    if(path.endsWith('/info')) return json(res,{ok:true,...publicMobileIdentity()})
  } catch(error){return errorResponse(res,error)}
  collectBody(req,res,text=>{
    try {
      const body=JSON.parse(text)
      if(!body || typeof body!=='object'||Array.isArray(body)) throw new TypeError()
      if (path.endsWith('/pairing-info')) return json(res,{ok:true,...manualPairingInfo(body)})
      const result=path.endsWith('/pair') ? pairDevice(body,source) :
        path.endsWith('/migrate') ? pairDevice(body,source,'migrate') :
        path.endsWith('/challenge') ? deviceChallenge(body) : authenticateDevice(body,source)
      if('token' in result) {
        recordMobileLogin(path.endsWith('/pair')?'pairing.success':'login.success',source,true,result.deviceId)
        if (!result.tools) res.setHeader?.('Set-Cookie',`lian_device=${result.token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=86400`)
      }
      json(res,{ok:true,...result})
    } catch(error) {
      try {recordMobileLogin('device.failed',source,false)} catch {return errorResponse(res,new Error())}
      errorResponse(res,error)
    }
  },{maxBytes:8192})
}

// --- 设备管理 --- //

// 对管理端仅返回展示字段，不暴露设备公钥或旧授权摘要。
function deviceList(req:IncomingMessage,res:ServerResponse) {
  if(!requireAdmin(req,res)) return
  res.setHeader?.('Cache-Control','no-store')
  try {
    const data=readMobileRegistry()
    const deviceSession=mobileSession(req)
    const current=deviceSession?.device.id
    json(res,{ok:true,maxDevices:data.maxDevices,canPair:!!deviceSession?.session.tools||(!isMobileRequest(req)&&(isSshRequest(req)||isLoopbackAddress(mobileSource(req)))),
      devices:data.devices.map(({key,legacy,...device})=>({...device,current:device.id===current})),
      audits:data.audits.slice(-100).reverse()})
  } catch(error){errorResponse(res,error)}
}

// 待用列表不含明文配对码，管理写入前重新核对会话，防止慢请求越过凭据轮换。
function managePairing(req:IncomingMessage,res:ServerResponse) {
  if(!trustedPairing(req,res)) return
  res.setHeader?.('Cache-Control','no-store')
  try {
    ensureMobileIdentity()
    if(req.method==='GET') {
      const pending=readMobileRegistry().pairings.filter(item=>!item.legacy&&!item.cancelled&&!item.deviceId&&item.expiresAt>Date.now())
      return json(res,{ok:true,...publicMobileIdentity(),pairings:pending.map(({id,createdAt,expiresAt})=>({id,createdAt,expiresAt}))})
    }
  } catch(error){return errorResponse(res,error)}
  collectBody(req,res,text=>{
    try {
      if (!trustedPairing(req,res)) return
      const body=JSON.parse(text)
      if(req.method==='DELETE') {cancelPairing(body?.id,mobileSource(req));return json(res,{ok:true})}
      json(res,{ok:true,pairing:createPairing(body?.address,body?.name,mobileSource(req))})
    } catch(error){errorResponse(res,error)}
  },{maxBytes:2048})
}

// 收齐请求体后核验当前身份，防止读取期间权限过期。本机解绑不接受其他设备编号。
function changeDevice(req:IncomingMessage,res:ServerResponse,path:string) {
  collectBody(req,res,text=>{
    try {
      const actorId=mobileSession(req)?.device.id
      const self=path.endsWith('/unbind')
      if (self && !actorId) return json(res,{ok:false,code:'DEVICE_REQUIRED'},403)
      if (!self && !requireAdmin(req,res,'verified')) return
      const body=JSON.parse(text||'{}')
      if(path.endsWith('/policy')) {
        if(!Number.isInteger(body.maxDevices)||body.maxDevices<1||body.maxDevices>100) throw new RangeError()
        updateMobileRegistry(data=>{data.maxDevices=body.maxDevices;data.audits.push({at:Date.now(),source:mobileSource(req),actorId,event:'device.policy',ok:true})})
      } else {
        const id=self ? actorId : body.id
        if(typeof id!=='string'||!/^[a-f0-9]{64}$/.test(id)) throw new RangeError()
        const instanceId=publicMobileIdentity().instanceId
        revokeMobileDevice(id,mobileSource(req),actorId)
        forgetReminders({instanceId,deviceId:id})
        if(self) res.setHeader?.('Set-Cookie','lian_device=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0')
      }
      json(res,{ok:true})
    } catch(error){errorResponse(res,error)}
  },{maxBytes:1024})
}

// 退出会话不删除设备授权。
function logoutMobile(req:IncomingMessage,res:ServerResponse) {
  if(!isMobileRequest(req)) return json(res,{ok:false},403)
  try {
    closeMobileSession(req)
    res.setHeader('Set-Cookie',['lian_web=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0','lian_device=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0'])
    json(res,{ok:true})
  } catch(error){errorResponse(res,error)}
}

export const routes={
  ...controlRoutes,
  'POST /dashboard/api/mobile/logout':logoutMobile,
  'GET /dashboard/api/mobile/info':publicOperation,
  'POST /dashboard/api/mobile/pairing-info':publicOperation,
  'POST /dashboard/api/mobile/pair':publicOperation,
  'POST /dashboard/api/mobile/migrate':publicOperation,
  'POST /dashboard/api/mobile/migration/challenge':migrationOperation,
  'POST /dashboard/api/mobile/migration/authorize':migrationOperation,
  'POST /dashboard/api/mobile/challenge':publicOperation,
  'POST /dashboard/api/mobile/authenticate':publicOperation,
  'GET /dashboard/api/mobile/devices':deviceList,
  'POST /dashboard/api/mobile/revoke':changeDevice,
  'POST /dashboard/api/mobile/unbind':changeDevice,
  'PUT /dashboard/api/mobile/policy':changeDevice,
  'GET /dashboard/api/mobile/pairings':managePairing,
  'POST /dashboard/api/mobile/pairings':managePairing,
  'DELETE /dashboard/api/mobile/pairings':managePairing,
}
