<template>
  <div>
    <div class="card" v-if="!location.incident && !location.metric && data?.today">
      <div class="log-heading"><h2><PanelIcon name="chart" tone="blue" />今日消息</h2><small>{{ data.timeZone }} · 按接收时间统计</small></div>
      <div class="log-metrics">
        <button type="button" v-for="metric in metrics" :key="metric.id" @click="open({view:'list',metric:metric.id})">
          <span>{{ metric.label }}</span><strong>{{ metric.value }}</strong>
        </button>
      </div>
      <div class="log-actions">
        <button class="log-link" @click="open({view:'list',metric:'partial'})">部分成功 {{ data.today.partial }}</button>
        <button class="log-link" @click="open({view:'list',metric:'unknown'})">结果未知 {{ data.today.unknown }}</button>
      </div>
    </div>
    <div class="card">
      <div class="log-heading">
        <h2><PanelIcon name="chat" tone="blue" />{{ title }}</h2>
        <div class="log-actions">
          <template v-if="data?.config">
            <label class="log-check"><input type="checkbox" :checked="data.config.enabled" :disabled="saving" @change="changeConfig('enabled',$event)" />消息追踪</label>
            <label class="log-check"><input type="checkbox" :checked="data.config.preview" :disabled="saving" @change="changeConfig('preview',$event)" />全局正文预览</label>
          </template>
          <button class="btn btn-sm" :disabled="busy" @click="resetPage">刷新</button>
        </div>
      </div>
      <div v-if="saved" class="msg" role="status">{{ saved }}</div>
      <div v-if="data && !data.config" class="msg warn">追踪设置暂不可读，请检查服务器配置。</div>
      <div v-if="data?.config?.enabled===false" class="msg warn">追踪已暂停。历史记录仍按保留期限清理。</div>
      <form class="log-filters" @submit.prevent="apply">
        <LogRange :key="resetKey" :initial="range.range" @change="setRange" />
        <label>会话<select v-model="draft.session"><option value="">所有会话</option><option value="group">群聊</option><option value="private">私聊</option></select></label>
        <label>会话编号<input v-model.trim="draft.channelId" maxlength="128" placeholder="群号或私聊编号" /></label>
        <label>发送者<input v-model.trim="draft.sender" maxlength="128" placeholder="昵称或账号" /></label>
        <label v-for="field in fields" :key="field.key">{{ field.title }}
          <select v-model="draft[field.key]"><option value="">全部</option>
            <option v-for="(label,key) in data?.filters[field.labels]" :key="key" :value="key">{{ label }}</option>
          </select>
        </label>
        <label class="log-check"><input type="checkbox" v-model="draft.all" @change="apply" />全部消息（含正常跳过）</label>
        <div class="log-actions"><button type="submit" class="btn btn-primary">筛选</button><button class="btn" type="button" @click="reset">重置</button></div>
      </form>
      <LogFeedback :error="error" :denied="denied" :incomplete="data?.incomplete" :loading="busy&&!data" @authorize="authorize" @retry="refresh()" />
      <template v-if="data">
        <div class="log-muted log-range">{{ data.window.from ? clock(data.window.from,data.timeZone,false) : '留存范围内' }} 至 {{ clock(data.window.to-1,data.timeZone,false) }} · {{ data.timeZone }}<br />正常跳过保留 24 小时，其余明细 3 天，最多 3 万条或 100 MiB。累计清理 {{ data.removed }} 条，丢弃 {{ data.dropped }} 条。</div>
        <p class="log-muted" v-if="anonymous">参与已关闭的会话仅计匿名汇总：所选日期全天共 {{ anonymous }} 条，不按用户或时段细分。</p>
        <p v-if="!data.items.length" class="log-empty">{{ data.message }}</p>
        <button v-for="row in data.items" :key="row.id" type="button" class="log-result" @click="open({view:'detail',id:row.id})">
          <span class="log-stamp">{{ clock(row.at,data.timeZone) }}<small>{{ duration(row.elapsedMs) }}</small></span>
          <span><strong>{{ row.channelLabel }}</strong><small>{{ row.senderName || row.senderId || '发送者未记录' }} · {{ row.typeLabels.join('、') || '类型未记录' }}</small></span>
          <span><strong>{{ row.reasonLabel }}</strong><small>{{ row.preview || row.triggerLabel }}{{ row.incomplete ? ' · 记录不完整' : '' }}</small></span>
          <span :class="['log-state',row.status]">{{ row.statusLabel }}</span>
        </button>
        <LogPagination :page="data" :busy="busy" unit="条" @change="go" />
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import PanelIcon from './PanelIcon.vue'
import { computed, inject, reactive, ref } from 'vue'
import { fetchLogCenter, isAdminRequired, saveTraceConfig } from '../api'
import { messageFromData } from '../types'
import type { ShowAdminDialog } from '../types'
import { clock, duration, openLog, useLogQuery } from '../services/log-center'
import type { LogLocation, TracePage, LogSettings, Overview } from '../services/log-center'
import LogRange from './LogRange.vue'
import LogPagination from './LogPagination.vue'
import LogFeedback from './LogFeedback.vue'

const props=defineProps<{location:LogLocation}>()
const open=openLog()
const admin=inject<ShowAdminDialog>('showAdminDialog')
const fields=[{key:'status',title:'处理状态',labels:'statusLabels'},{key:'messageType',title:'消息类型',labels:'typeLabels'},
  {key:'trigger',title:'触发方式',labels:'triggerLabels'},{key:'reason',title:'原因',labels:'reasonLabels'}] as const
const titles:Record<string,string>={received:'今日收到',replied:'今日已确认回复',failed:'今日回复失败',latency:'今日回复耗时样本',unknown:'今日结果未知',partial:'今日部分成功'}
const title=computed(()=>props.location.incident ? '关联消息' : titles[props.location.metric || ''] || '消息追踪')
const initial=()=>({sender:'',channelId:props.location.channelId || '',session:props.location.channelId?'group':'',status:'',messageType:'',trigger:'',reason:'',all:props.location.metric==='received'})
const draft=reactive(initial())
let filters=initial(),page=1,snapshot:number|undefined
const resetKey=ref(0), saving=ref(false),saved=ref('')
type WindowRange={range:string;from?:number;to?:number}
const range=ref<WindowRange>({range:props.location.metric?'today':'all'})
type Results=TracePage & Partial<LogSettings & Overview>
const {data,busy,error,denied,refresh,authorize}=useLogQuery<Results>(async signal=>{
  const {incident,metric}=props.location
  const [list,settings,summary]=await Promise.all([
    fetchLogCenter<TracePage>('list',{...filters,all:filters.all?1:0,...range.value,page,snapshot,incident,metric},signal),
    fetchLogCenter<LogSettings>('config',{},signal),
    incident || metric ? null : fetchLogCenter<Overview>('today',{},signal),
  ])
  if (!list.ok || !list.data) return list
  return {ok:true,data:{...list.data,config:settings.ok?settings.data?.config:undefined,previewNotice:settings.data?.previewNotice,
    today:summary?.ok?summary.data?.today:undefined}}
})
const metrics=computed(()=>{
  const today=data.value?.today
  if (!today) return []
  return [{id:'received',label:'收到消息',value:today.received},{id:'replied',label:'实际回复',value:today.replied},
    {id:'failed',label:'回复失败',value:today.failed},{id:'latency',label:'平均回复耗时',value:today.averageMs===null?'暂无':duration(today.averageMs)}]
})
const anonymous=computed(()=>data.value?.anonymousDays.reduce((sum,item)=>sum+item.anonymous,0) || 0)
function go(next:number) { snapshot=next>1?data.value?.window.snapshot:undefined;page=next;void refresh() }
function resetPage(){go(1)}
function apply(){filters={...draft}; resetPage()}
function setRange(value:WindowRange){range.value=value;apply()}
function reset(){Object.assign(draft,initial());resetKey.value++;setRange({range:props.location.metric?'today':'all'})}
function changeConfig(key:'enabled'|'preview',event:Event) {
  const config=data.value?.config
  if (!config || saving.value) return
  const checkbox=event.target as HTMLInputElement
  const desired=checkbox.checked
  checkbox.checked=config[key]
  const confirmPreview=key==='preview' && desired
  if (confirmPreview && !window.confirm(`${data.value?.previewNotice}\n最多保留前 30 字，普通跳过不保存正文。`)) return
  async function commit() {
    if (!config || !data.value || saving.value) return
    saving.value=true
    try {
      const result=await saveTraceConfig({...config,[key]:desired,confirmPreview})
      if (isAdminRequired(result)) {admin?.('修改追踪设置需要管理员验证',commit);return}
      saved.value=result.ok ? '追踪设置已保存' : messageFromData(result.data,'保存失败')
      if (result.ok) await refresh(true)
    } finally { saving.value=false }
  }
  void commit()
}
</script>
