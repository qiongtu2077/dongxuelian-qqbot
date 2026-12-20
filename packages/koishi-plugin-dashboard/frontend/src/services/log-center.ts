import { inject, onActivated, onDeactivated, onMounted, onUnmounted, ref, shallowRef } from 'vue'
import { isAdminRequired } from '../api'
import type { ApiResult, ShowAdminDialog } from '../types'
import { messageFromData } from '../types'

export type LogView = 'list' | 'activity' | 'incidents' | 'raw' | 'detail' | 'incident'
export interface LogLocation { view: LogView; id?: string; incident?: string; channelId?: string; metric?: string }
export interface LogResponse { message?:string; incomplete?:boolean; timeZone?:string }
export interface LogPage<Row> extends LogResponse {
  items:Row[]; total:number; limit:number; page:number; window:{from:number;to:number;snapshot:number}
}
export interface TraceEvent {
  at:number; label:string; detail:string; module:string; code:string; elapsedMs?:number; queueMs?:number; runMs?:number
  taskId?:string; attempt?:number; provider?:string; deadline?:number; preprocessMs?:number; purpose?:string
}
export interface TraceItem {
  id:string; at:number; direct:boolean; channelId?:string; senderId?:string; senderName?:string; channelLabel:string
  status:string; statusLabel:string; reasonLabel:string; preview?:string; typeLabels:string[]; triggerLabel:string
  elapsedMs:number; replyParts?:number; failedParts?:number; turnId?:string; messageId?:string; incomplete:boolean; events:TraceEvent[]
}
export interface TracePage extends LogPage<TraceItem> {
  anonymousDays:{day:string;anonymous:number}[]; removed:number; dropped:number; oldestAt:number|null
  filters:Record<string,Record<string,string>>
}
export interface Activity { id:string; code:string; at:number; category:string; objectLabel:string; title:string; reason:string; impact:string; action:string; traceId?:string }
export interface Incident extends Omit<Activity,'at'|'traceId'> {
  known:boolean; categoryLabel:string; stateLabel:string; state:string; severity:string; needsAction:boolean
  firstAt:number; lastAt:number; count:number; failures:number; recoveries:number; recoveredMs:number|null
  unknown:number; groupCount:number; traceCount:number; destination:string; resolvedAt?:number
}
export interface IncidentPage extends LogPage<Incident> {
  categories:Record<string,string>
  stats:{count:number;categories:number;groups:number;pending:number;unknown:number;recovered:number;bins:{at:number;count:number}[]}
  daily:{day:string; exceptions:Record<string,number>}[]
}
export interface IncidentDetail extends LogPage<{id:string;count:number;name:string}> {item:Incident}
export interface TraceDetail extends LogResponse { item:TraceItem; related:Pick<Incident,'id'|'title'|'stateLabel'>[]; removed:number }
export interface Overview extends LogResponse { today:{received:number;replied:number;failed:number;partial:number;unknown:number;averageMs:number|null} }
export interface LogSettings extends LogResponse { config:{enabled:boolean;preview:boolean};previewNotice:string }

export function clock(ms:number,zone?:string,seconds=true) {
  return new Intl.DateTimeFormat('zh-CN',{timeZone:zone,month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',
    second:seconds?'2-digit':undefined,hourCycle:'h23'}).format(ms)
}
export function duration(ms:number) { return ms<1000 ? `${ms} 毫秒` : `${(ms/1000).toFixed(1)} 秒` }
export function openLog() { return inject<(where:LogLocation)=>void>('openLog')! }

export function useLogQuery<T extends LogResponse>(request:(signal:AbortSignal)=>Promise<ApiResult<T|null>>, interval=15000) {
  const data=shallowRef<T|null>(null)
  const busy=ref(false), error=ref(''), denied=ref(false)
  const admin=inject<ShowAdminDialog>('showAdminDialog')
  let active=false
  let controller:AbortController|undefined
  let timer:ReturnType<typeof setTimeout>|undefined

  function stop() {
    clearTimeout(timer)
    controller?.abort()
    controller=undefined
    busy.value=false
  }
  async function refresh(clear=false) {
    stop()
    if (!active || document.hidden) return
    if (clear) data.value=null
    const current=controller=new AbortController()
    busy.value=true
    const response=await request(current.signal)
    if (current.signal.aborted) return
    busy.value=false
    denied.value=isAdminRequired(response)
    error.value=response.ok ? '' : messageFromData(response.data,'暂时无法读取，请重试。')
    data.value=response.ok ? response.data : null
    if (interval && !denied.value) timer=setTimeout(()=>void refresh(),interval)
  }
  function visible() {
    if (document.hidden) { stop(); data.value=null }
    else void refresh()
  }
  function activate() {
    if (active) return
    active=true
    document.addEventListener('visibilitychange',visible)
    visible()
  }
  function deactivate() {
    active=false
    document.removeEventListener('visibilitychange',visible)
    stop()
    data.value=null
  }
  onMounted(activate)
  onActivated(activate)
  onDeactivated(deactivate)
  onUnmounted(deactivate)
  return {data,busy,error,denied,refresh,authorize:()=>admin?.('查看日志需要管理员验证',()=>refresh())}
}
