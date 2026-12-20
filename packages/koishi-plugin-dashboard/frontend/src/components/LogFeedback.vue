<template>
  <div v-if="denied" class="msg">需要管理员权限查看此栏目。 <button class="btn btn-sm" type="button" @click="emit('authorize')">验证管理员</button></div>
  <div v-else-if="error" role="alert" class="msg err">{{ error }} <button class="btn btn-sm" type="button" @click="emit('retry')">重试</button></div>
  <div v-else-if="incomplete" class="msg warn" role="status">记录可能不完整，请核对写入状态、磁盘空间和保留范围。</div>
  <p v-else-if="loading" role="status" class="log-muted">正在读取记录…</p>
</template>
<script setup lang="ts">
defineProps<{error:string;denied:boolean;incomplete?:boolean;loading:boolean}>()
const emit=defineEmits<{authorize:[];retry:[]}>()
</script>
