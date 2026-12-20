<template>
  <label>时间范围
    <select :value="range" @change="select">
      <option value="10m">最近十分钟</option><option value="1h">最近一小时</option>
      <option value="today">今天</option><option value="yesterday">昨天</option>
      <option value="all">全部留存记录</option><option value="custom">自定义时间</option>
    </select>
  </label>
  <template v-if="range==='custom'">
    <label>开始（本机时间）<input type="datetime-local" v-model="from" required /></label>
    <label>结束（不含）<input type="datetime-local" v-model="to" :min="from" required /></label>
    <button type="button" class="btn btn-sm" :disabled="!from || !to || to<=from" @click="emit('change',{range,from:new Date(from).getTime(),to:new Date(to).getTime()})">应用时间</button>
  </template>
</template>
<script setup lang="ts">
import { ref } from 'vue'
const props=defineProps<{initial:string}>()
const emit=defineEmits<{change:[value:{range:string;from?:number;to?:number}]}>()
const range=ref(props.initial),from=ref(''),to=ref('')
function select(event:Event) {
  range.value=(event.target as HTMLSelectElement).value
  if (range.value!=='custom') emit('change',{range:range.value})
}
</script>
