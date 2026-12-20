<template>
  <div v-if="page" class="log-paging">
    <span>共 {{ page.total }} {{ unit }} · 第 {{ page.page }} 页</span>
    <button class="btn btn-sm" type="button" :disabled="busy || page.page<=1" @click="emit('change',page.page-1)">上一页</button>
    <button class="btn btn-sm" type="button" :disabled="busy || page.page*page.limit>=page.total" @click="emit('change',page.page+1)">下一页</button>
  </div>
</template>
<script setup lang="ts">
import type { LogPage } from '../services/log-center'
defineProps<{page:LogPage<unknown>|null;busy:boolean;unit:string}>()
const emit=defineEmits<{change:[page:number]}>()
</script>
