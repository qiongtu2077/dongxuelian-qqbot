<template>
  <section class="log-center" aria-label="日志中心">
    <nav class="log-tabs" aria-label="日志栏目">
      <button v-for="tab in tabs" :key="tab.view" type="button" :aria-pressed="tab.view===selected" @click="select(tab.view)">{{ tab.name }}</button>
    </nav>
    <button v-if="history.length" type="button" class="btn btn-sm log-back" @click="back">返回{{ previous }}</button>
    <KeepAlive :max="12">
      <component :is="components[location.view]" :key="key" v-bind="location.view==='raw' ? {} : {location}" />
    </KeepAlive>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, provide, ref } from 'vue'
import type { LogLocation, LogView } from '../services/log-center'
import LogPanel from './LogPanel.vue'
import MessageTraces from './MessageTraces.vue'
import LogEvents from './LogEvents.vue'
import LogDetail from './LogDetail.vue'
import './log-center.css'

const tabs=[{view:'list',name:'消息追踪'},{view:'activity',name:'运行动态'},{view:'incidents',name:'异常汇总'},{view:'raw',name:'原始日志'}] as const
const components={list:MessageTraces,activity:LogEvents,incidents:LogEvents,raw:LogPanel,detail:LogDetail,incident:LogDetail}
const selected=ref<LogView>('list')
const history=ref<LogLocation[]>([])
const location=computed<LogLocation>(()=>history.value.at(-1) || {view:selected.value})
const key=computed(()=>JSON.stringify(location.value))
const previous=computed(()=>{
  const view=history.value.at(-2)?.view || selected.value
  return tabs.find(tab=>tab.view===view)?.name || (view==='incident'?'异常详情':'追踪详情')
})
function select(view:LogView) { history.value=[]; selected.value=view }
function focusDetail() { void nextTick(()=>document.querySelector<HTMLElement>(history.value.length ? '.log-center .log-back' : '.log-tabs [aria-pressed="true"]')?.focus()) }
function back() { history.value.pop(); focusDetail() }
provide('openLog',(where:LogLocation)=>{
  const old=history.value.findIndex(item=>JSON.stringify(item)===JSON.stringify(where))
  if (old>=0) history.value.splice(old+1)
  else history.value.push(where)
  focusDetail()
})
</script>
