<template>
  <section class="card">
    <LogFeedback :error="error" :denied="denied" :incomplete="data?.incomplete || trace?.item.incomplete" :loading="busy&&!data" @authorize="authorize" @retry="refresh()" />
    <p v-if="error" class="log-muted">正常跳过保留 24 小时，其余消息明细保留 3 天，容量达到上限时会提前清理。</p>
    <div v-if="message" class="msg" role="status">{{ message }}</div>
    <textarea v-if="manual && trace" aria-label="可手动复制的脱敏记录" class="log-manual" rows="5" readonly :value="manual" @focus="selectText" />
    <template v-if="trace">
      <div class="log-heading"><h2>{{ trace.item.channelLabel }} · {{ trace.item.statusLabel }}</h2><button type="button" class="btn btn-sm" @click="copy">复制脱敏记录</button></div>
      <p>{{ trace.item.reasonLabel }}</p>
      <p class="log-muted">{{ clock(trace.item.at,trace.timeZone) }} · {{ trace.item.senderName || trace.item.senderId || '发送者未记录' }} · {{ trace.item.triggerLabel }} · {{ duration(trace.item.elapsedMs) }}</p>
      <p v-if="trace.item.preview" class="notice">{{ trace.item.preview }}</p>
      <p v-if="trace.item.replyParts || trace.item.failedParts">正常回复确认 {{ trace.item.replyParts || 0 }} 段，拒绝 {{ trace.item.failedParts || 0 }} 段</p>
      <div class="log-actions" v-if="trace.related.length"><button v-for="link in trace.related" :key="link.id" class="btn btn-sm" @click="open({view:'incident',id:link.id})">{{ link.title }} · {{ link.stateLabel }}</button></div>
      <h3>处理时间线</h3>
      <ol class="log-timeline">
        <li v-for="(event,index) in trace.item.events" :key="index">
          <time :title="clock(event.at,trace.timeZone)">+{{ duration(Math.max(0,event.at-trace.item.at)) }}</time>
          <div><strong>{{ event.label }}</strong><span v-if="event.detail"> · {{ event.detail }}</span>
            <small>{{ timings(event) }}</small>
            <details><summary>技术详情</summary><pre>{{ JSON.stringify(event,null,2) }}</pre></details>
          </div>
        </li>
      </ol>
      <details class="log-technical"><summary>追踪编号与轮次</summary>
        <dl class="log-facts"><dt>追踪</dt><dd>{{ trace.item.id }}</dd><dt>平台</dt><dd>{{ trace.item.messageId || '未记录' }}</dd><dt>轮次</dt><dd>{{ trace.item.turnId || '未创建或未记录' }}</dd></dl>
      </details>
    </template>
    <template v-if="incident && issue">
      <div class="log-heading"><h2>{{ issue.title }}</h2><span :class="['log-state',issue.severity]">{{ issue.stateLabel }}{{ issue.known ? ' · 已知悉' : '' }}</span></div>
      <p class="log-muted">{{ issue.categoryLabel }} · {{ issue.objectLabel }} · {{ issue.code }}</p>
      <dl class="log-facts">
        <dt>首次</dt><dd>{{ clock(issue.firstAt,incident.timeZone) }}</dd><dt>最近</dt><dd>{{ clock(issue.lastAt,incident.timeZone) }}</dd>
        <template v-if="issue.resolvedAt"><dt>恢复</dt><dd>{{ clock(issue.resolvedAt,incident.timeZone) }}</dd></template>
        <dt>原因</dt><dd>{{ issue.reason }}</dd><dt>影响</dt><dd>{{ issue.impact }}</dd><dt>建议</dt><dd>{{ issue.action }}</dd>
      </dl>
      <div class="log-metrics">
        <div><span>发生次数</span><strong>{{ issue.count }}</strong></div><div><span>最终失败</span><strong>{{ issue.failures }}</strong></div>
        <div><span>备用恢复</span><strong>{{ issue.recoveries }}</strong></div><div><span>恢复平均耗时</span><strong>{{ issue.recoveredMs===null?'暂无':duration(issue.recoveredMs) }}</strong></div>
      </div>
      <p v-if="issue.needsAction" class="log-muted">仍需处理。标记知悉会同步至所有设备，不会将异常改为已恢复。</p>
      <div class="log-actions">
        <button v-if="issue.traceCount" type="button" class="btn btn-primary" @click="open({view:'list',incident:issue.id})">查看全部 {{ issue.traceCount }} 条记录</button>
        <button type="button" class="btn" :disabled="saving || issue.known" @click="acknowledge">{{ issue.known?'已知悉':'标记已知悉' }}</button>
        <button v-if="switchTab && !(electron && issue.destination==='settings')" type="button" class="btn" @click="switchTab(issue.destination)">前往{{ destinations[issue.destination] }}</button>
      </div>
      <h3 v-if="issue.groupCount">受影响的群聊</h3>
      <button type="button" v-for="group in incident.items" :key="group.id" class="log-result group" @click="open({view:'list',incident:issue.id,channelId:group.id})">
        <strong>{{ group.name }}</strong><span>{{ group.count }} 次 · 查看记录</span>
      </button>
      <LogPagination v-if="incident.total>incident.limit" :page="incident" unit="个群" :busy="busy" @change="next=>{page=next;refresh()}" />
    </template>
  </section>
</template>
<script setup lang="ts">
import { computed, inject, onDeactivated, onUnmounted, ref } from 'vue'
import { acknowledgeIncident, fetchLogCenter, isAdminRequired } from '../api'
import { messageFromData } from '../types'
import type { ShowAdminDialog } from '../types'
import { clock,duration,openLog,useLogQuery } from '../services/log-center'
import type { IncidentDetail, LogLocation, TraceDetail, TraceEvent } from '../services/log-center'
import LogFeedback from './LogFeedback.vue'
import LogPagination from './LogPagination.vue'
const props=defineProps<{location:LogLocation}>()
const open=openLog(),admin=inject<ShowAdminDialog>('showAdminDialog')
const switchTab=inject<(tab:string)=>void>('switchDashboardTab'),electron=inject('isElectronDeployer',false)
const destinations:Record<string,string>={control:'终端控制',resource:'资源中心','ai-model-api':'模型设置',settings:'安全设置'}
const message=ref(''),saving=ref(false),page=ref(1)
const id=props.location.id!
const {data,busy,error,denied,refresh,authorize}=useLogQuery<TraceDetail|IncidentDetail>(signal=>fetchLogCenter<TraceDetail|IncidentDetail>(
  props.location.view==='detail'?'detail':'incident',{id,page:page.value},signal))
const trace=computed(()=>data.value && 'related' in data.value ? data.value : null)
const incident=computed(()=>data.value && 'items' in data.value ? data.value : null)
const issue=computed(()=>incident.value?.item)
function timings(event:TraceEvent) {
  return [event.attempt?`第 ${event.attempt} 次尝试`:'',event.elapsedMs!=null?'请求 '+duration(event.elapsedMs):'',
    event.queueMs!=null?'排队 '+duration(event.queueMs):'',event.runMs!=null?'执行 '+duration(event.runMs):''].filter(Boolean).join(' · ')
}
let clipboardRead:AbortController|undefined
const manual=ref('')
function selectText(event:Event) { (event.target as HTMLTextAreaElement).select() }
function leave(){clipboardRead?.abort();message.value='';manual.value=''}
onDeactivated(leave)
onUnmounted(leave)
async function copy(){
  clipboardRead?.abort()
  const request=clipboardRead=new AbortController()
  const res=await fetchLogCenter<{text:string}>('copy',{id},request.signal)
  if (request.signal.aborted) return
  if (!res.ok || !res.data?.text) {message.value=messageFromData(res.data,'复制失败');return}
  const text=res.data.text
  manual.value=''
  try {
    await navigator.clipboard.writeText(text)
    if (!request.signal.aborted) message.value='已复制脱敏记录'
  } catch {
    if (request.signal.aborted) return
    manual.value=text
    message.value='浏览器无法写入剪贴板，请从下方手动复制脱敏记录。'
  }
}
async function acknowledge(){
  if (saving.value || !issue.value || issue.value.known) return
  saving.value=true
  try {
    const res=await acknowledgeIncident(id)
    if (isAdminRequired(res)) {admin?.('标记异常知悉需要管理员验证',acknowledge);return}
    if (!res.ok) {message.value=messageFromData(res.data,'知悉未保存');return}
    await refresh()
  } finally {saving.value=false}
}
</script>
