// MODULE: HTTPS 监听标记由进程内登记，任何请求头、代理地址或本机来源均不能伪造。
import type { IncomingMessage } from 'node:http'
const publicRequests=new WeakSet<IncomingMessage>()
const revocations=new Map<string,Set<()=>void>>()
// --- 设备撤销与在途请求 --- //

// 为进行中的请求订阅设备撤销，返回本请求的解绑函数。
export function onMobileRevoked(deviceId:string,stop:()=>void) {
  const subscribers=revocations.get(deviceId) || new Set<()=>void>()
  subscribers.add(stop)
  revocations.set(deviceId,subscribers)
  return ()=>{subscribers.delete(stop);if(!subscribers.size) revocations.delete(deviceId)}
}
// 移除设备订阅并立即通知现有连接关闭。
export function signalMobileRevoked(deviceId:string) {
  const subscribers=revocations.get(deviceId)
  revocations.delete(deviceId)
  if(subscribers) for(const stop of subscribers) stop()
}
// --- 监听来源与网页凭据 --- //

// 由加密监听器标记实际进入该入口的请求。
export function markMobileRequest(req:IncomingMessage):void {publicRequests.add(req)}
// 从进程内来源记录判断请求，拒绝依赖外部请求头。
export function isMobileRequest(req:IncomingMessage):boolean {return publicRequests.has(req)}
// 读网页凭据，设备专用令牌由设备认证层独立处理。
export function dashboardRequestToken(req:IncomingMessage):string {
  const authorization=String(req.headers.authorization || '').replace(/^Bearer\s+/i,'')
  if(authorization || !isMobileRequest(req)) return authorization
  if(req.headers['x-dashboard-password-only']!==undefined) return ''
  const cookie=String(req.headers.cookie || '').split(';').map(item=>item.trim()).find(item=>item.startsWith('lian_web='))
  return cookie?.slice(9) || ''
}
