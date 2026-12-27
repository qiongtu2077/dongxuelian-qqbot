<template>
  <div>
    <div class="card log-toolbar">
      <div class="toolbar-head">
        <div>
          <h2><PanelIcon name="file" />原始日志</h2>
          <div class="meta">{{ entries.length }} / {{ total }} 行<span v-if="refreshing" class="meta-dot">刷新中</span></div>
        </div>
        <div class="toolbar-actions">
          <button class="icon-btn" type="button" title="刷新" @click="resetAndLoadLogs" :disabled="refreshing">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12a9 9 0 0 1-15.2 6.5"/><path d="M3 12A9 9 0 0 1 18.2 5.5"/><path d="M18 2v4h-4"/><path d="M6 22v-4h4"/></svg>
          </button>
          <button class="icon-btn" type="button" :title="autoRefresh ? '暂停自动刷新' : '开启自动刷新'" @click="autoRefresh = !autoRefresh">
            <svg v-if="autoRefresh" viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>
            <svg v-else viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>
          </button>
          <button class="icon-btn" type="button" title="复制当前结果" @click="copyResults">
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
          </button>
        </div>
      </div>

      <div class="controls-grid">
        <label class="field">
          <span>最近行数</span>
          <SelectBox v-model="limit" :options="limitOptions" @change="resetAndLoadLogs" />
        </label>
        <label class="field">
          <span>模块</span>
          <SelectBox v-model="moduleFilter" :options="moduleOptions" @change="resetAndLoadLogs" />
        </label>
        <label class="field field-wide">
          <span>搜索</span>
          <input v-model="query" @keyup.enter="resetAndLoadLogs" placeholder="关键词" />
        </label>
      </div>

      <div class="filter-row">
        <button v-for="item in levelOptions" :key="item.id" type="button" :class="['level-toggle', 'level-' + item.id.toLowerCase(), { active: levels.includes(item.id) }]" @click="toggleLevel(item.id)">
          {{ item.id }} {{ item.label }}
        </button>
        <label class="check-pill"><input type="checkbox" v-model="errorsOnly" @change="resetAndLoadLogs" /> 仅错误</label>
        <label class="check-pill"><input type="checkbox" v-model="debugEnabled" @change="saveDebugToggle" /> 调试日志</label>
      </div>
      <div v-if="message" class="msg" :class="message.type">{{ message.text }}</div>
    </div>

    <div class="card log-output">
      <div v-if="loading && !entries.length" class="empty">加载中...</div>
      <div v-else-if="!entries.length" class="empty">暂无匹配日志</div>
      <div v-else ref="logListRef" class="log-list themed-scrollbar">
        <div v-for="entry in entries" :key="entry.id" :class="['log-line', 'level-' + entry.level.toLowerCase()]">
          <span class="level-mark">{{ entry.level }}</span>
          <span class="log-time">{{ entry.time || '--:--:--' }}</span>
          <span class="log-module">{{ entry.module }}</span>
          <span class="log-text">{{ entry.message || entry.text }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<script lang="ts">
import PanelIcon from './PanelIcon.vue'
import { inject, nextTick, onActivated, onDeactivated, onMounted, onUnmounted, ref, watch } from 'vue'
import { fetchLogs, fetchLoggingConfig, saveLoggingConfig } from '../api'
import type { MessageState, ShowAdminDialog } from '../types'
import { asRecord, messageFromData } from '../types'
import SelectBox from './SelectBox.vue'

interface LogEntry {
  id: number
  level: string
  time?: string
  module?: string
  message?: string
  text?: string
}

interface LoadLogsOptions {
  reset?: boolean
}

export default {
  name: 'LogPanel',
  components: { PanelIcon, SelectBox },
  setup() {
    const showAdminDialog = inject<ShowAdminDialog>('showAdminDialog')
    const entries = ref<LogEntry[]>([])
    const total = ref(0)
    const loading = ref(false)
    const refreshing = ref(false)
    const message = ref<MessageState | null>(null)
    const limit = ref(200)
    const limits = [100, 200, 500, 1000, 3000, 6000]
    const limitOptions = limits.map(n => ({ value: n, label: String(n) }))
    const moduleFilter = ref('all')
    const moduleOptions = [
      { value: 'all', label: '全部' },
      { value: 'dongxuelian-ai', label: 'dongxuelian-ai' },
      { value: 'koishi', label: 'koishi' },
      { value: 'onebot', label: 'onebot' },
      { value: 'napcat', label: 'napcat' },
      { value: 'dashboard', label: 'dashboard' },
    ]
    const query = ref('')
    const errorsOnly = ref(false)
    const autoRefresh = ref(true)
    const debugEnabled = ref(false)
    const savingDebug = ref(false)
    const levels = ref<string[]>(['I', 'W', 'E', 'D'])
    const lastId = ref(0)
    const lastFilterKey = ref('')
    const loaded = ref(false)
    const idleRefreshes = ref(0)
    const refreshDelay = ref(5000)
    const logListRef = ref<HTMLElement | null>(null)
    const levelOptions = [
      { id: 'I', label: '信息' },
      { id: 'W', label: '警告' },
      { id: 'E', label: '错误' },
      { id: 'D', label: '调试' },
    ]
    let timer: ReturnType<typeof setTimeout> | null = null
    let active = false
    let current: AbortController | undefined
    let configRead: AbortController | undefined

    async function loadConfig() {
      configRead?.abort()
      const request = configRead = new AbortController()
      const res = await fetchLoggingConfig(request.signal)
      if (request.signal.aborted || savingDebug.value) return
      const data = asRecord(res.data)
      const config = asRecord(data.config)
      if (res.ok && data.config) debugEnabled.value = !!config.enabled
    }

    function scrollLogsToBottom() {
      nextTick(() => {
        const el = logListRef.value
        if (el) el.scrollTop = el.scrollHeight
      })
    }

    function normalizeEntries(value: unknown): LogEntry[] {
      if (!Array.isArray(value)) return []
      return value.map((item, index) => {
        const row = asRecord(item)
        return {
          id: Number(row.id) || index + 1,
          level: String(row.level || 'I'),
          time: typeof row.time === 'string' ? row.time : '',
          module: typeof row.module === 'string' ? row.module : '',
          message: typeof row.message === 'string' ? row.message : '',
          text: typeof row.text === 'string' ? row.text : '',
        }
      })
    }

    async function loadLogs(options: LoadLogsOptions = {}) {
      if (!active || document.hidden || (current && !options.reset)) return
      current?.abort()
      const request = current = new AbortController()
      const reset = !!options.reset
      const incremental = !reset && loaded.value && lastFilterKey.value
      loading.value = reset || !loaded.value
      refreshing.value = true
      try {
        const res = await fetchLogs({
          limit: limit.value,
          levels: levels.value,
          module: moduleFilter.value,
          q: query.value.trim(),
          errorsOnly: errorsOnly.value ? 1 : '',
          since: incremental ? lastId.value : '',
          filterKey: incremental ? lastFilterKey.value : '',
        }, request.signal)
        if (request.signal.aborted) return
        if (res.ok) {
          if (message.value?.type === 'err') message.value = null
          const data = asRecord(res.data)
          const nextEntries = normalizeEntries(data.entries)
          const newEntries = normalizeEntries(data.newEntries)
          const canMerge = incremental && newEntries.length > 0 && !data.filterChanged
          if (canMerge) {
            if (newEntries.length) {
              const seen = new Set(entries.value.map(item => item.id))
              const merged = entries.value.concat(newEntries.filter(item => !seen.has(item.id)))
              entries.value = merged.slice(-limit.value)
            }
          } else {
            entries.value = nextEntries.slice(-limit.value)
          }
          total.value = Number(data.total) || entries.value.length
          lastId.value = Number(data.lastId) || entries.value[entries.value.length - 1]?.id || 0
          lastFilterKey.value = typeof data.filterKey === 'string' ? data.filterKey : ''
          loaded.value = true
          if (Number(data.newCount) > 0) { idleRefreshes.value = 0; refreshDelay.value = 5000 }
          else { idleRefreshes.value += 1; refreshDelay.value = idleRefreshes.value >= 3 ? 10000 : 5000 }
          if (data.config) debugEnabled.value = !!asRecord(data.config).enabled
          scrollLogsToBottom()
        } else {
          message.value = { type: 'err', text: messageFromData(res.data, '日志读取失败') }
        }
      } finally {
        if (current === request) {
          current = undefined
          loading.value = false
          refreshing.value = false
        }
      }
    }

    function resetLogCursor() {
      lastId.value = 0
      lastFilterKey.value = ''
      loaded.value = false
      idleRefreshes.value = 0
      refreshDelay.value = 5000
    }

    function resetAndLoadLogs() {
      resetLogCursor()
      loadLogs({ reset: true })
    }

    function toggleLevel(level: string) {
      if (levels.value.includes(level)) levels.value = levels.value.filter(item => item !== level)
      else levels.value = [...levels.value, level]
      resetAndLoadLogs()
    }

    async function saveDebugToggle() {
      if (savingDebug.value) return
      savingDebug.value = true
      configRead?.abort()
      const desired = !!debugEnabled.value
      const doSave = async () => {
        const res = await saveLoggingConfig({ enabled: desired })
        if (res.code === 'ADMIN_REQUIRED') {
          debugEnabled.value = !desired
          if (showAdminDialog) showAdminDialog('修改调试日志开关需要管理员密码', doSave)
          return
        }
        if (res.ok) {
          const data = asRecord(res.data)
          debugEnabled.value = !!asRecord(data.config).enabled
          message.value = { type: 'ok', text: messageFromData(data, '已保存') }
          resetAndLoadLogs()
        } else {
          debugEnabled.value = !desired
          message.value = { type: 'err', text: messageFromData(res.data, '保存失败') }
        }
      }
      try { await doSave() } finally { savingDebug.value = false }
    }

    async function copyResults() {
      const text = entries.value.map(item => item.text || item.message || '').join('\n')
      try {
        await navigator.clipboard.writeText(text)
        message.value = { type: 'ok', text: '已复制当前日志' }
      } catch {
        message.value = { type: 'err', text: '复制失败' }
      }
    }

    function startTimer() {
      stopTimer()
      if (!active || document.hidden || !autoRefresh.value) return
      timer = setTimeout(async () => {
        await loadLogs()
        startTimer()
      }, refreshDelay.value)
    }
    function stopTimer() { if (timer) clearTimeout(timer); timer = null }
    function suspend() {
      stopTimer()
      current?.abort()
      configRead?.abort()
      current = undefined
      loading.value = refreshing.value = false
    }
    function visibility() {
      if (document.hidden) return suspend()
      void loadConfig()
      if (!loaded.value || autoRefresh.value) void loadLogs({reset:!loaded.value})
      startTimer()
      scrollLogsToBottom()
    }
    function activate() {
      if (active) return
      active = true
      document.addEventListener('visibilitychange', visibility)
      visibility()
    }
    function deactivate() {
      active = false
      document.removeEventListener('visibilitychange', visibility)
      suspend()
    }
    watch(autoRefresh, enabled => { if (enabled) { void loadLogs(); startTimer() } else stopTimer() })
    onMounted(activate)
    onActivated(activate)
    onDeactivated(deactivate)
    onUnmounted(deactivate)

    return { entries, total, loading, refreshing, message, limit, limits, limitOptions, moduleFilter, moduleOptions, query, errorsOnly, autoRefresh, debugEnabled, levels, levelOptions, logListRef, loadLogs, resetAndLoadLogs, toggleLevel, saveDebugToggle, copyResults }
  }
}
</script>

<style scoped>
.log-toolbar { display: flex; flex-direction: column; gap: 16px; }
.toolbar-head { display: flex; justify-content: space-between; align-items: center; gap: 16px; }
.toolbar-actions { display: flex; gap: 8px; align-items: center; }
.meta { display: flex; gap: 8px; align-items: center; color: var(--text3); font-size: 13px; }
.meta-dot { color: var(--accent); font-weight: 800; }
.controls-grid { display: grid; grid-template-columns: minmax(100px, 160px) minmax(110px, 180px) minmax(140px, 1fr); gap: 12px; align-items: end; }
.field { min-width: 0; display: flex; flex-direction: column; gap: 6px; color: var(--text2); font-size: 13px; }
.field :deep(.sb-wrap), .field input { width: 100%; }
.filter-row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.level-toggle, .check-pill {
  border: 1px solid var(--border);
  background: var(--input);
  color: var(--text2);
  border-radius: 6px;
  padding: 6px 10px;
  font-weight: 700;
  font-size: 12px;
  cursor: pointer;
}
.level-toggle.active { border-color: var(--accent); color: var(--text); background: var(--accentDim); }
.check-pill { display: inline-flex; gap: 6px; align-items: center; cursor: pointer; }
.check-pill input { flex: 0 0 auto; width: auto; }
.log-output { min-height: 380px; }
.log-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 64vh;
  overflow: auto;
  padding-right: 6px;
  font-family: ui-monospace, SFMono-Regular, Consolas, 'Microsoft YaHei Mono', monospace;
  font-size: 12px;
}
.log-line { display: grid; grid-template-columns: 34px minmax(20ch, 22ch) minmax(13ch, 16ch) minmax(0, 1fr); gap: 10px; align-items: start; padding: 8px 10px; border-radius: 6px; background: rgba(255,255,255,0.03); border: 1px solid transparent; }
.level-mark { font-weight: 900; text-align: center; border-radius: 4px; color: var(--on-accent); background: var(--accent); }
.level-w .level-mark { background: var(--warning); color: var(--card); }
.level-e .level-mark { background: var(--danger); color: var(--card); }
.level-d .level-mark { background: var(--info); color: var(--card); }
.log-time, .log-module, .log-text { min-width: 0; }
.log-time { color: var(--text3); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.log-module { color: var(--accent); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-weight: 800; }
.log-text { color: var(--text2); white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.45; }
.empty { color: var(--text3); text-align: center; padding: 80px 0; }
@media (max-width: 760px) {
  .toolbar-head { align-items: flex-start; flex-direction: column; }
  .controls-grid { grid-template-columns: 1fr; }
  .log-list { max-height: 52vh; }
  .log-line { grid-template-columns: 34px minmax(0, 1fr); }
  .log-time, .log-module { grid-column: 2; }
  .log-text { grid-column: 1 / -1; }
}

</style>
