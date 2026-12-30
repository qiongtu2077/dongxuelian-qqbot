<template>
  <div class="login-art" :class="{ portrait: current === 0 }">
    <picture v-if="!failed" :key="current">
      <source media="(max-width: 760px)" :srcset="url('small')">
      <img :src="url('large')" alt="" fetchpriority="high" @error="failed = true">
    </picture>
    <div class="art-picker" role="group" aria-label="登录插画">
      <button v-for="i in count" :key="i" type="button" :aria-label="'第 ' + i + ' 张插画'"
        :aria-pressed="current === i - 1" @click="select(i - 1)"><i></i></button>
      <button v-if="!reduceMotion" type="button" class="play" :aria-label="playing ? '暂停轮播' : '播放轮播'" @click="togglePlayback">
        <svg viewBox="0 0 16 16" aria-hidden="true"><path :d="playing ? 'M3 2h3v12H3zm7 0h3v12h-3z' : 'M3 1l11 7L3 15z'"/></svg>
      </button>
    </div>
  </div>
</template>
<script setup lang="ts">
import { ref, onMounted, onUnmounted } from 'vue'
const count = 7
const current = ref(0)
const playing = ref(false)
const failed = ref(false)
const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
const reduceMotion = ref(reduced.matches)
let timer: ReturnType<typeof setTimeout> | undefined

// --- 插画选择 ---

/** 只加载当前视口选中的一份插画。 */
function url(size: 'small' | 'large') {
  const base = `${import.meta.env.BASE_URL}backgrounds/`
  if (current.value === 0) return base + (size === 'small' ? 'lian-small.webp' : 'lian.webp')
  return `${base}login-${current.value}-${size}.webp`
}

/** 手动选择插画时停止轮播，允许重试加载失败的图片。 */
function select(index: number) {
  playing.value = false
  clearTimeout(timer)
  failed.value = false
  current.value = index
}

// --- 轮播控制 ---

/** 播放时立即切换到下一张，暂停时取消定时器。 */
function togglePlayback() {
  playing.value = !playing.value
  if (playing.value) advance()
  else clearTimeout(timer)
}

/** 循环切换插画并安排下一次播放。 */
function advance() {
  failed.value = false
  current.value = (current.value + 1) % count
  schedule()
}

/** 切出页面或请求减少动效时停止下载后续画面。 */
function schedule() {
  clearTimeout(timer)
  reduceMotion.value = reduced.matches
  if (reduceMotion.value) playing.value = false
  if (document.hidden || !playing.value) return
  timer = setTimeout(advance, 16000)
}

onMounted(() => { schedule(); document.addEventListener('visibilitychange', schedule); reduced.addEventListener('change', schedule) })
onUnmounted(() => { clearTimeout(timer); document.removeEventListener('visibilitychange', schedule); reduced.removeEventListener('change', schedule) })
</script>
