<template>
  <div class="directory-page">
    <header class="directory-tools" :class="{ 'directory-cover': $slots.directoryTitle }">
      <template v-if="$slots.directoryTitle">
        <CoverArt />
        <div class="cover-byline" aria-hidden="true">DONGXUELIAN <i></i> QQ BOT</div>
        <slot name="directoryTitle" />
      </template>
      <label class="search-field">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="7"/><path d="m16 16 5 5"/></svg>
        <input v-model="search" type="search" aria-label="搜索功能与指令" placeholder="输入功能名、命令或关键词" />
      </label>
    </header>
    <section aria-labelledby="feature-directory">
      <div class="directory-heading">
        <h2 id="feature-directory" class="section-heading" tabindex="-1">功能介绍 <span v-if="!loading && !failed">{{ filtered.length }}</span></h2>
        <button type="button" class="jump-link" aria-label="跳到指令列表" @click="focusSection('command-directory')">
          指令速查 <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v17m-7-7 7 7 7-7"/></svg>
        </button>
      </div>
      <p v-if="loading" class="empty">正在读取功能…</p>
      <p v-else-if="failed" class="msg err" role="alert">功能目录暂不可用 <button class="btn btn-sm" @click="loadFeatures">重试</button></p>
      <p v-else-if="!filtered.length" class="empty">无匹配功能</p>
      <div v-else class="feature-grid">
        <article v-for="f in filtered" :id="'feat-' + f.id" :key="f.id" class="card feature-card" :class="{ expanded: activeId === f.id }">
          <h3>
            <button type="button" class="feature-toggle" :aria-expanded="activeId === f.id" @click="activeId = activeId === f.id ? '' : f.id">
              <span class="feature-icon" :data-color="icons[f.id]?.[0]">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path :d="icons[f.id]?.[1] || icons['ai-chat'][1]"/></svg>
              </span>
              {{ f.title }}
              <svg class="chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
            </button>
          </h3>
          <p class="feature-summary">{{ f.summary }}</p>
          <div v-if="activeId === f.id" class="feature-details">
            <p>{{ f.detail }}</p>
            <template v-if="f.usage"><h4>使用方法</h4><pre class="usage">{{ f.usage }}</pre></template>
            <template v-if="f.related?.length"><h4>关联功能</h4><div class="related-features">
              <button v-for="id in f.related" :key="id" class="btn btn-sm" @click="openRelated(id)">{{ features.find(item => item.id === id)?.title || id }}</button>
            </div></template>
          </div>
        </article>
      </div>
    </section>
    <CommandList :query="search" />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { fetchFeatures } from '../api'
import type { FeatureInfo } from '../types'
import CommandList from './CommandList.vue'
import CoverArt from './CoverArt.vue'

// 按功能编号配色，搜索和展开关联项时保持一致。
const icons: Record<string, [string, string]> = {
  'ai-chat': ['purple', 'M21 11a9 8 0 0 1-12 7.55L4 21l1.3-4.9A9 8 0 1 1 21 11ZM8 11h.2m3.7 0h.2m3.7 0h.2'],
  'model-switch': ['blue', 'm12 3 10 5-10 5L2 8Zm-10 9 10 5 10-5M2 16l10 5 10-5'],
  'api-keys': ['pink', 'M14 13a5.5 5.5 0 1 0-3-3l-8 8v3h4v-3h3Zm2-6h.2'],
  'web-search': ['aqua', 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM3 12h18M12 3q-8 9 0 18 8-9 0-18Z'],
  'daily-report': ['orange', 'M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2ZM8 16v-4m4 4V8m4 8v-6'],
  'who-at-me': ['blue', 'M16 12a4 4 0 1 0-8 0 4 4 0 1 0 8 0Zm0-4v5a2.5 2.5 0 0 0 5 0v-1a9 9 0 1 0-4 7.5'],
  'ai-cache': ['blue', 'M20 6c0 4-16 4-16 0s16-4 16 0Zm0 0v12c0 4-16 4-16 0V6m16 6c0 4-16 4-16 0'],
  'unbounded-whitelist': ['aqua', 'm12 2 8 4v5q0 7-8 11-8-4-8-11V6Zm-4 9 3 3 5-5'],
  persona: ['pink', 'M14 8a4 4 0 1 0-8 0 4 4 0 1 0 8 0ZM3 20c0-7 14-7 14 0m3-16v6m-3-3h6'],
  'hostile-mode': ['orange', 'M13 2 4 14h7l-1 8 10-13h-8Z'],
  'test-mode': ['purple', 'M8 3h8m-6 0v7L4 19q-1 2 2 2h12q3 0 2-2l-6-9V3M8 14h8'],
  repeat: ['aqua', 'M3 11V8q0-2 2-2h15l-4-4m4 4-4 4m5 3v3q0 2-2 2H4l4 4m-4-4 4-4'],
  mood: ['pink', 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM8 14q4 5 8 0M9 9v1m6-1v1'],
  memory: ['blue', 'M5 5q0-2 2-2h12v18H7a2 2 0 0 1 0-4h12M5 5v14m4-12h6m-6 4h4'],
  collection: ['purple', 'M11 8a4 4 0 1 0-8 0 4 4 0 1 0 8 0ZM1 20c0-7 13-7 13 0m1-16a4 4 0 0 1 0 8m2 3q5 1 5 5'],
  sensitive: ['orange', 'M12 3 2 20h20Zm0 6v4m0 3v.2'],
  whitelist: ['aqua', 'M9 6h12M9 12h12M9 18h12M3 6h1m-1 6h1m-1 6h1'],
}

const features = ref<FeatureInfo[]>([])
const search = ref('')
const activeId = ref('')
const loading = ref(true)
const failed = ref(false)
const filtered = computed(() => {
  const term = search.value.trim().toLowerCase()
  return features.value.filter(item => [item.title, item.summary, item.detail].some(text => text.toLowerCase().includes(term)))
})

/** 只重试功能来源，指令列表独立加载及筛选。 */
async function loadFeatures() {
  loading.value = true
  try {
    const response = await fetchFeatures()
    failed.value = !response.ok || !response.data
    if (response.ok && response.data) features.value = response.data
  } catch { failed.value = true }
  finally { loading.value = false }
}

/** 导航到标题，并为键盘用户同步焦点。 */
function focusSection(id: string) {
  const target = document.getElementById(id)
  target?.focus({ preventScroll: true })
  target?.scrollIntoView({ block: 'start' })
}

/** 清掉可能隐藏关联卡片的筛选，再展开并定位原编号。 */
async function openRelated(id: string) {
  search.value = ''
  activeId.value = id
  await nextTick()
  const target = document.getElementById('feat-' + id)
  target?.querySelector('button')?.focus({ preventScroll: true })
  target?.scrollIntoView({ block: 'start' })
}

onMounted(loadFeatures)
</script>
