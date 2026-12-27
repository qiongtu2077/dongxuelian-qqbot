<template>
  <div class="card">
    <div class="log-heading">
      <h2><PanelIcon name="pulse" tone="teal" />{{ activity?'运行动态':'异常汇总' }}</h2>
      <button class="btn btn-sm" @click="go(1)" :disabled="busy">刷新</button>
    </div>
    <div class="log-filters">
      <LogRange :initial="range.range" @change="value=>{range=value;go(1)}" />
      <label>类别<select v-model="category" @change="go(1)"><option value="">全部类别</option><option v-for="(name,id) in data?.categories" :key="id" :value="id">{{ name }}</option></select></label>
      <label v-if="!activity">处理状态<select v-model="filter" @change="go(1)"><option value="all">全部状态</option><option value="pending">仍需处理</option><option value="recovered">已恢复</option><option value="known">已知悉</option><option value="unknown">结果未知</option></select></label>
    </div>
    <LogFeedback :error="error" :denied="denied" :incomplete="data?.incomplete" :loading="busy&&!data" @authorize="authorize" @retry="refresh()" />
    <template v-if="data">
      <p class="log-muted">{{ data.timeZone }} · {{ data.window.from ? clock(data.window.from,data.timeZone,false) : '最近三天' }} 至 {{ clock(data.window.to-1,data.timeZone,false) }}</p>
      <template v-if="incidents">
        <div class="log-metrics">
          <div><span>范围内异常</span><strong>{{ incidents.stats.count }} 次</strong></div>
          <div><span>仍需处理</span><strong>{{ incidents.stats.pending }} 项</strong></div>
          <div><span>备用恢复</span><strong>{{ incidents.stats.recovered }} 次</strong></div>
          <div><span>结果未知</span><strong>{{ incidents.stats.unknown }} 次</strong></div>
        </div>
        <figure class="log-trend" v-if="incidents.stats.count">
          <figcaption>异常趋势 · {{ incidents.stats.categories }} 类，涉及 {{ incidents.stats.groups }} 个群</figcaption>
          <div class="log-bars">
            <div v-for="bin in incidents.stats.bins" :key="bin.at" :title="clock(bin.at,data.timeZone,false)+' 起 '+bin.count+' 次'">
              <small>{{ bin.count }}</small><i :style="{height:`${Math.max(1,bin.count/maxCount*58)}px`}"></i>
            </div>
          </div>
          <div class="log-axis"><small>{{ clock(incidents.stats.bins[0].at,data.timeZone,false) }}</small><small>{{ clock(data.window.to-1,data.timeZone,false) }}</small></div>
        </figure>
        <p class="log-muted">相同事件、相同对象，相邻间隔不超过 30 分钟归为一项。下方展示与所选时间相交的整项记录。</p>
        <button v-for="item in incidents.items" :key="item.id" type="button" class="log-result incident" @click="open({view:'incident',id:item.id})">
          <span :class="['log-state',item.severity]">{{ severity[item.severity] }} · {{ item.categoryLabel }}</span>
          <span><strong>{{ item.title }}</strong><small>{{ item.objectLabel }} · 最近 {{ clock(item.lastAt,data.timeZone) }}</small></span>
          <span>{{ item.count }} 次<small>{{ item.failures }} 次失败 · {{ item.recoveries }} 次恢复</small></span>
          <span>{{ item.stateLabel }}<small>{{ item.known ? '已知悉' : item.needsAction && item.state!=='open' ? '仍需处理' : '' }}</small></span>
        </button>
        <details v-if="incidents.daily.length" class="log-technical"><summary>近 30 天消息异常统计</summary>
          <p v-for="day in incidents.daily" :key="day.day">{{ day.day }} · {{ dailyText(day.exceptions) }}</p>
        </details>
      </template>
      <template v-else>
        <article v-for="row in activityRows" :key="row.id" class="log-event">
          <div class="log-heading"><strong>{{ row.title }}</strong><small>{{ clock(row.at,data.timeZone) }} · {{ row.objectLabel }}</small></div>
          <dl class="log-facts"><dt>原因</dt><dd>{{ row.reason }}</dd><dt>影响</dt><dd>{{ row.impact }}</dd><dt>建议</dt><dd>{{ row.action }}</dd></dl>
          <div class="log-heading"><code>{{ row.code }}</code><button v-if="row.traceId" class="log-link" @click="open({view:'detail',id:row.traceId})">查看关联消息</button></div>
        </article>
      </template>
      <p v-if="!data.items.length" class="log-empty">{{ activity?'所选范围内没有运行变化。':'所选范围内未发现匹配的异常。' }}</p>
      <LogPagination :page="data" :busy="busy" unit="项" @change="go" />
    </template>
  </div>
</template>
<script setup lang="ts">
import PanelIcon from './PanelIcon.vue'
import { computed, ref } from 'vue'
import { fetchLogCenter } from '../api'
import { clock, openLog, useLogQuery } from '../services/log-center'
import type { LogLocation, IncidentPage, Activity, LogPage } from '../services/log-center'
import LogRange from './LogRange.vue'
import LogPagination from './LogPagination.vue'
import LogFeedback from './LogFeedback.vue'

const props=defineProps<{location:LogLocation}>()
const open=openLog()
const activity=props.location.view==='activity'
const severity:Record<string,string>={high:'严重',medium:'注意',low:'提示'}
const range=ref<{range:string;from?:number;to?:number}>({range:'today'})
const category=ref(''),filter=ref('all')
let page=1,snapshot:number|undefined
type Response=IncidentPage | (LogPage<Activity> & {categories:Record<string,string>})
const {data,busy,error,denied,refresh,authorize}=useLogQuery<Response>(signal=>fetchLogCenter<Response>(activity?'activity':'incidents',{
  ...range.value,category:category.value,filter:activity?undefined:filter.value,page,snapshot},signal))
const incidents=computed(()=>data.value && 'stats' in data.value ? data.value : null)
const activityRows=computed(()=>data.value && !('stats' in data.value) ? data.value.items : [])
const maxCount=computed(()=>Math.max(1,...(incidents.value?.stats.bins.map(b=>b.count) || [])))
function go(next:number) {page=next;snapshot=page>1?data.value?.window.snapshot:undefined;void refresh()}
function dailyText(counts:Record<string,number>){
  const labels:Record<string,string>={failed:'回复失败',send_failed:'发送失败',partial:'部分成功',recovered:'自动恢复',unknown:'结果未知',cancelled:'异常取消'}
  return Object.entries(counts).map(([state,n])=>`${labels[state] || state} ${n}`).join(' · ') || '无异常记录'
}
</script>
