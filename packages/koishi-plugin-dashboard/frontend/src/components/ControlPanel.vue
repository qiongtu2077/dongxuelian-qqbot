<template>
  <div class="terminal-layout">
    <div class="terminal-summary">
    <section class="card terminal-node">
      <div>
        <h2 style="margin:0 0 8px 0"><PanelIcon name="server" />Bot 运行节点</h2>
        <div style="font-size:13px;color:var(--text3)">
          Worker 并发进程：{{ status.workers || 0 }}
        </div>
      </div>
      <div>
        <span v-if="status.loading" class="badge" style="color:var(--text3)">检测中...</span>
        <span v-else :class="['badge', status.running ? 'running' : 'stopped']">
          <span :class="['status-dot', status.running ? 'active' : 'offline']"></span>
          {{ status.running ? 'Online - 运行中' : 'Offline - 已停止' }}
        </span>
      </div>
    </section>
    <StatusPanel />
    <section class="card engine-card">
      <h2><PanelIcon name="power" tone="orange" />引擎控制</h2>
      <div style="display:flex;gap:12px;flex-wrap:wrap">
        <button class="btn" @click="doStart" :disabled="acting || pendingVerify || status.running">
          {{ acting ? '节点拉起中...' : pendingVerify ? '启动验证中...' : '▶ 启动引擎' }}
        </button>
        <button class="btn btn-ghost" style="border-color:var(--danger);color:var(--danger)" @click="doStop" :disabled="acting || pendingVerify || !status.running">
          {{ acting ? '终止信号发送中...' : '■ 强制停止' }}
        </button>
      </div>
      <div v-if="resultMsg" class="msg" :class="resultMsg.type" style="margin-top:16px">{{ resultMsg.text }}</div>
    </section>
    </div>

    <div v-if="viewedProtocol !== 'sl'" class="card">
      <div>
        <h2 style="margin:0 0 16px"><PanelIcon name="network" tone="blue" />网络协议与终端配置</h2>
        <p v-if="selectedProtocol !== 'napcat'" style="font-size:13px;color:var(--text3)">当前仅查看 NapCat；请在顶部点击“启动 / 重启”后再进行 NapCat 登录或重启。</p>
        <div style="font-size:14px;color:var(--text2);margin-bottom:20px;display:flex;align-items:center;gap:8px">
          当前挂载 QQ 标识：<span class="badge running" style="font-family:monospace;font-size:14px">{{ status.qq || '未挂载' }}</span>
        </div>

        <div v-if="!embedded" class="connection-step" style="margin-bottom:24px">
          <div style="color:var(--info);font-weight:700;margin-bottom:8px;font-size:14px">Step 1：建立安全隧道 (SSH Port Forwarding)</div>
          <div style="font-size:13px;color:var(--text3);margin-bottom:12px">在宿主机终端执行以下指令，映射 6099 端口至本地。</div>
          <input v-model="sshHost" @blur="onSSHHostBlur" @change="saveSSHHost" placeholder="仅填 IP 或域名（勿粘贴 http:// 整段地址）" style="width:100%;max-width:360px;margin-bottom:12px;font-family:monospace" />
          <div class="terminal-block">
            <code id="ssh-cmd">ssh -L 6099:localhost:6099 {{ sshUser }}@{{ sshHostDisplay }}</code>
            <button class="icon-btn" type="button" @click="copyText('ssh-cmd')" title="复制命令">
              <svg viewBox="0 0 24 24" width="16" height="16"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>
            </button>
          </div>
        </div>

        <div class="connection-step" style="margin-bottom:24px">
          <div style="color:var(--accent);font-weight:700;margin-bottom:8px;font-size:14px;display:flex;align-items:center;gap:10px;flex-wrap:wrap">
            <span>NapCat 账号登录</span>
            <button class="btn btn-sm btn-ghost" type="button" @click="requestQQToken">查看 NapCat token</button>
          </div>
          <div class="terminal-block terminal-block--emphasis">
            <code id="napcat-token">{{ displayNapcatToken }}</code>
            <div style="display:flex;gap:8px">
              <button class="icon-btn" type="button" style="border:none;background:transparent" @click="showNapcatToken = !showNapcatToken" :title="showNapcatToken ? '隐藏 Token' : '显示 Token'">
                <svg viewBox="0 0 24 24" width="16" height="16">
                  <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
                  <circle cx="12" cy="12" r="3"></circle>
                  <path v-if="!showNapcatToken" d="M4 20 20 4" style="stroke:var(--danger)" />
                </svg>
              </button>
              <button class="icon-btn" type="button" @click="copyValue(napcatToken)" title="复制 Token">
                <svg viewBox="0 0 24 24" width="16" height="16"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>
              </button>
            </div>
          </div>
          <div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap">
            <button class="btn btn-sm" type="button" @click="doRestartNapcat" :disabled="restartingNapcat || protocolBusy || selectedProtocol !== 'napcat'" title="机器人运行时会同步重启并恢复其 OneBot 连接">{{ restartingNapcat ? '恢复连接中...' : '重启 NapCat' }}</button>
            <a :href="embedded ? '/webui/' : 'http://localhost:6099/webui/'" :target="embedded ? '_self' : '_blank'" class="btn btn-ghost btn-sm" style="text-decoration:none">打开扫码面板</a>
          </div>
          <div v-if="napcatRestartMsg" style="margin-top:8px;font-size:13px" :style="{color: napcatRestartMsg.type === 'ok' ? 'var(--success)' : 'var(--error)'}">{{ napcatRestartMsg.text }}</div>
        </div>

        <div style="background:color-mix(in srgb,var(--danger) 9%,var(--card));border-left:4px solid var(--danger);border-radius:0 8px 8px 0;padding:12px 16px;font-size:13px;color:var(--danger);margin-bottom:24px">
          请先扫码登录新账号，确认在线后再更新机器人账号。
        </div>

        <div>
          <div style="color:var(--info);font-weight:700;margin-bottom:8px;font-size:14px">更新机器人账号</div>
          <div class="account-change" style="display:flex;gap:12px;max-width:400px;align-items:center">
            <input v-model="newSelfId" placeholder="输入新的监听 QQ 号" style="font-family:monospace" />
            <button class="btn btn-sm" @click="saveSelfId()" :disabled="savingSelfId" style="white-space:nowrap">{{ savingSelfId ? '更换并重启中...' : '更换 QQ 号并重启机器人' }}</button>
          </div>
          <div v-if="selfIdMsg" style="margin-top:12px;font-size:13px" :style="{color: selfIdMsg.type === 'ok' ? 'var(--success)' : 'var(--error)'}">{{ selfIdMsg.text }}</div>
        </div>

        <div v-if="copiedMsg" style="margin-top:16px;font-size:13px;color:var(--accent);text-align:center;font-weight:700;animation:fadeIn 0.2s">{{ copiedMsg }}</div>
      </div>
    </div>

    <SnowLumaLogin v-else />

    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center">
        <div>
          <h2 style="margin:0 0 4px"><PanelIcon name="tool" tone="orange" />维护模式</h2>
          <div style="font-size:13px;color:var(--text3)">开启后 bot 回复"优化中"，不触发 AI</div>
        </div>
        <label style="position:relative;display:inline-block;width:48px;height:26px;cursor:pointer">
          <input type="checkbox" v-model="maintenanceOn" @change="toggleMaintenance()" :disabled="maintLoading" style="opacity:0;width:0;height:0" />
          <span :style="{
            position:'absolute',inset:0,background:maintenanceOn ? 'var(--success)' : 'var(--border)',borderRadius:'13px',transition:'.2s'
          }">
            <span :style="{
              position:'absolute',top:'3px',left:maintenanceOn ? '25px' : '3px',width:'20px',height:'20px',background:'#fff',borderRadius:'50%',transition:'.2s',boxShadow:'0 2px 4px rgba(0,0,0,0.2)'
            }"></span>
          </span>
        </label>
      </div>
    </div>

    <div class="card">
      <h2><PanelIcon name="sliders" tone="orange" />发送节流</h2>
      <div style="font-size:13px;color:var(--text3);margin-bottom:8px">每分钟最多发送消息数，超出部分静默丢弃，防止风控（每个群独立计算）</div>
      <div class="row">
        <label>每分钟上限</label>
        <input v-model.number="throttleMax" type="number" min="1" max="60" style="width:80px" />
      </div>
      <button class="btn" @click="saveThrottleConfig" :disabled="savingThrottle">{{ savingThrottle ? '保存中...' : '保存节流配置' }}</button>
      <div v-if="throttleMsg" class="msg" :class="throttleMsg.type">{{ throttleMsg.text }}</div>
    </div>
    <ParticipationControls />
  </div>
</template>

<script lang="ts">
import PanelIcon from './PanelIcon.vue'
import { computed, ref, onMounted, inject } from 'vue'
import { botStatus, startBot, stopBot, fetchMaintenance, setMaintenance, fetchQQToken, fetchSSHInfo, fetchSelfId, updateSelfId, fetchThrottle, saveThrottle, restartNapcat } from '../api'
import type { MessageState, ShowAdminDialog } from '../types'
import { asRecord, errorMessage, messageFromData } from '../types'
import ParticipationControls from './ParticipationControls.vue'
import SnowLumaLogin from './SnowLumaLogin.vue'
import StatusPanel from './StatusPanel.vue'
import { selectedProtocol, viewedProtocol, protocolBusy } from '../services/protocol-state'

interface BotStatusData {
  loading: boolean
  running: boolean
  workers: number
  qq?: string
}

export default {
  name: 'ControlPanel',
  components: { PanelIcon, ParticipationControls, SnowLumaLogin, StatusPanel },
  setup() {
    const embedded = inject('embedded', ref(false))
    const showAdminDialog = inject<ShowAdminDialog>('showAdminDialog')

    const status = ref<BotStatusData>({ loading: true, running: false, workers: 0 })
    const acting = ref(false)
    const pendingVerify = ref(false)
    const resultMsg = ref<MessageState | null>(null)
    const maintenanceOn = ref(false)
    const maintLoading = ref(false)
    const throttleMax = ref(20)
    const savingThrottle = ref(false)
    const throttleMsg = ref<MessageState | null>(null)
    const napcatToken = ref('')
    const tokenIsReal = ref(false)
    const showNapcatToken = ref(false)
    const copiedMsg = ref('')
    const restartingNapcat = ref(false)
    const napcatRestartMsg = ref<MessageState | null>(null)
    const displayNapcatToken = computed(() => {
      if (!tokenIsReal.value) return napcatToken.value || '点击查看 NapCat token 后显示'
      return showNapcatToken.value ? napcatToken.value : maskSecret(napcatToken.value)
    })

    function maskSecret(value: string) {
      const raw = String(value || '')
      if (!raw) return '加载中...'
      if (raw.length <= 3) return raw
      return raw.slice(0, 3) + '*'.repeat(raw.length - 3)
    }

    function normalizeSSHHost(raw: unknown) {
      let s = String(raw ?? '').trim()
      if (!s) return ''
      s = s.replace(/^https?:\/\//i, '')
      s = s.split('/')[0].split('?')[0].split('#')[0]
      let host = s
      const atIdx = host.lastIndexOf('@')
      if (atIdx >= 0) host = host.slice(atIdx + 1)
      host = host.replace(/:([0-9]+)$/, '')
      return host.trim()
    }

    const sshHost = ref(normalizeSSHHost(localStorage.getItem('dashboard_ssh_host') || ''))

    const sshHostDisplay = computed(() => {
      const h = normalizeSSHHost(sshHost.value)
      return h || '服务器IP'
    })

    const sshUser = ref('root')
    const newSelfId = ref('')
    const currentSelfId = ref('')
    const savingSelfId = ref(false)
    const selfIdMsg = ref<MessageState | null>(null)

    async function loadStatus() {
      const res = await botStatus()
      if (res.ok) {
        const data = asRecord(res.data)
        status.value = {
          loading: false,
          running: !!data.running,
          workers: Number(data.workers) || 0,
          qq: typeof data.qq === 'string' ? data.qq : undefined,
        }
      }
      else status.value = { loading: false, running: false, workers: 0 }
    }
    async function loadMaintenance() {
      const res = await fetchMaintenance()
      if (res.ok) maintenanceOn.value = !!asRecord(res.data).enabled
    }
    async function loadQQToken() {
      const res = await fetchQQToken()
      if (res.code === 'ADMIN_REQUIRED') {
        if (showAdminDialog) showAdminDialog('查看 NapCat Token 需要管理员密码', loadQQToken)
        napcatToken.value = '点击[查看 NapCat token]后显示'
        tokenIsReal.value = false
        return
      }
      const data = asRecord(res.data)
      if (res.ok && typeof data.token === 'string') {
        napcatToken.value = data.token
        tokenIsReal.value = true
      }
    }
    function requestQQToken() {
      loadQQToken()
    }
    async function loadSSHInfo() {
      const res = await fetchSSHInfo()
      if (res.code === 'ADMIN_REQUIRED') {
        if (showAdminDialog) showAdminDialog('查看 SSH 信息需要管理员密码', loadSSHInfo)
        return
      }
      const data = asRecord(res.data)
      if (res.ok && res.data) {
        if (data.host && !sshHost.value) sshHost.value = normalizeSSHHost(data.host)
        if (typeof data.user === 'string') sshUser.value = data.user
      }
    }
    async function loadSelfId() {
      const res = await fetchSelfId()
      const data = asRecord(res.data)
      if (res.ok && data.selfId) {
        currentSelfId.value = String(data.selfId)
        newSelfId.value = currentSelfId.value
      }
    }
    // Confirms and updates the QQ account while allowing one administrator retry.
    async function saveSelfId(confirmed = false, retried = false) {
      if (!newSelfId.value.trim() || !/^\d+$/.test(newSelfId.value.trim())) {
        selfIdMsg.value = { type: 'err', text: '无效 QQ 号' }; return
      }
      const targetSelfId = newSelfId.value.trim()
      if (!confirmed && !window.confirm(`即将把机器人 QQ 从 ${currentSelfId.value || '未配置'} 更换为 ${targetSelfId}。机器人会短暂离线并完成重启健康检查，是否继续？`)) return
      savingSelfId.value = true; selfIdMsg.value = null
      try {
        const res = await updateSelfId(targetSelfId)
        if (res.code === 'ADMIN_REQUIRED') {
          if (!retried && showAdminDialog) showAdminDialog('更换 QQ 号需要管理员密码', () => saveSelfId(true, true))
          else selfIdMsg.value = { type: 'err', text: '管理员验证后更换 QQ 号仍被拒绝' }
          savingSelfId.value = false
          return
        }
        selfIdMsg.value = { type: res.ok ? 'ok' : 'err', text: messageFromData(res.data, res.ok ? 'QQ 号已更换，机器人已重新上线' : '更换失败') }
        if (res.ok) currentSelfId.value = targetSelfId
      } catch (e) { selfIdMsg.value = { type: 'err', text: errorMessage(e) }
      } finally { savingSelfId.value = false }
    }

    function saveSSHHost() {
      sshHost.value = normalizeSSHHost(sshHost.value)
      localStorage.setItem('dashboard_ssh_host', sshHost.value)
    }

    function onSSHHostBlur() {
      saveSSHHost()
    }

    onMounted(() => { loadStatus(); loadMaintenance(); if (!embedded.value) loadSSHInfo(); loadSelfId(); loadThrottle() })

    async function loadThrottle() {
      const res = await fetchThrottle()
      if (res.ok) throttleMax.value = Number(asRecord(res.data).maxPerMinute) || 20
    }

    async function saveThrottleConfig() {
      savingThrottle.value = true; throttleMsg.value = null
      const val = Number.parseInt(String(throttleMax.value), 10)
      if (isNaN(val) || val < 1) { throttleMsg.value = { type: 'err', text: '每分钟上限必须 >= 1' }; savingThrottle.value = false; return }
      const res = await saveThrottle({ maxPerMinute: val })
      if (res.code === 'ADMIN_REQUIRED') { if (showAdminDialog) showAdminDialog('保存节流配置需要管理员密码', saveThrottleConfig); savingThrottle.value = false; return }
      if (res.ok) throttleMsg.value = { type: 'ok', text: '节流配置已保存' }
      else throttleMsg.value = { type: 'err', text: messageFromData(res.data, '保存失败') }
      savingThrottle.value = false
    }

    function copyText(id: string) {
      const el = document.getElementById(id)
      if (!el) return
      const text = el.textContent || el.innerText
      try {
        navigator.clipboard.writeText(text.trim()).then(() => {
          copiedMsg.value = '已复制'
          setTimeout(() => copiedMsg.value = '', 2000)
        }).catch(() => fallbackCopy(text))
      } catch { fallbackCopy(text) }
    }

    function copyValue(value: string) {
      if (!tokenIsReal.value) {
        window.alert('不验证密码就想获得token？')
        return
      }
      const text = String(value || '').trim()
      if (!text) return
      try {
        navigator.clipboard.writeText(text).then(() => {
          copiedMsg.value = '已复制'
          setTimeout(() => copiedMsg.value = '', 2000)
        }).catch(() => fallbackCopy(text))
      } catch { fallbackCopy(text) }
    }

    function fallbackCopy(text: string) {
      const ta = document.createElement('textarea')
      ta.value = text.trim()
      ta.style.position = 'fixed'; ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      try { document.execCommand('copy'); copiedMsg.value = '已复制' } catch { /* non-critical: clipboard fallback is best-effort */ }
      document.body.removeChild(ta)
      setTimeout(() => copiedMsg.value = '', 2000)
    }

    async function doStart() {
      acting.value = true; resultMsg.value = null
      try {
        const res = await startBot()
        if (res.code === 'ADMIN_REQUIRED') {
          if (showAdminDialog) showAdminDialog('启动 Bot 需要管理员密码', doStart)
          acting.value = false
          return
        }
        resultMsg.value = { type: res.ok ? 'ok' : 'err', text: messageFromData(res.data, res.ok ? '已发送启动命令，等待 15 秒验证...' : '启动失败') }
        if (res.ok) {
          pendingVerify.value = true
          setTimeout(() => { loadStatus(); pendingVerify.value = false }, 15000)
        } else loadStatus()
      } catch (e) { resultMsg.value = { type: 'err', text: errorMessage(e) }
      } finally { acting.value = false }
    }

    async function doStop() {
      acting.value = true; resultMsg.value = null
      try {
        const res = await stopBot()
        if (res.code === 'ADMIN_REQUIRED') {
          if (showAdminDialog) showAdminDialog('停止 Bot 需要管理员密码', doStop)
          acting.value = false
          return
        }
        resultMsg.value = { type: res.ok ? 'ok' : 'err', text: messageFromData(res.data, res.ok ? '已停止' : '停止失败') }
        loadStatus()
      } catch (e) { resultMsg.value = { type: 'err', text: errorMessage(e) }
      } finally { acting.value = false }
    }

    async function doRestartNapcat() {
      restartingNapcat.value = true; napcatRestartMsg.value = null
      try {
        const res = await restartNapcat()
        if (res.code === 'ADMIN_REQUIRED') {
          if (showAdminDialog) showAdminDialog('重启 NapCat 需要管理员密码', doRestartNapcat)
          restartingNapcat.value = false
          return
        }
        napcatRestartMsg.value = { type: res.ok ? 'ok' : 'err', text: messageFromData(res.data, res.ok ? 'NapCat 重启命令已发送，等待 10 秒后刷新状态...' : '重启失败') }
        if (res.ok) setTimeout(() => loadStatus(), 10000)
      } catch (e) { napcatRestartMsg.value = { type: 'err', text: errorMessage(e) }
      } finally { restartingNapcat.value = false }
    }

    async function toggleMaintenance(targetValue = maintenanceOn.value) {
      maintenanceOn.value = targetValue
      maintLoading.value = true
      const res = await setMaintenance(targetValue)
      if (res.code === 'ADMIN_REQUIRED') {
        maintenanceOn.value = !targetValue
        if (showAdminDialog) showAdminDialog('维护模式需要管理员密码', () => toggleMaintenance(targetValue))
        maintLoading.value = false
        return
      }
      if (!res.ok) maintenanceOn.value = !maintenanceOn.value
      maintLoading.value = false
    }

    return { embedded, selectedProtocol, viewedProtocol, protocolBusy, status, acting, pendingVerify, resultMsg, maintenanceOn, maintLoading, throttleMax, savingThrottle, throttleMsg, napcatToken, showNapcatToken, displayNapcatToken, copiedMsg, restartingNapcat, napcatRestartMsg, sshHost, sshHostDisplay, newSelfId, savingSelfId, selfIdMsg, copyText, copyValue, requestQQToken, saveSSHHost, onSSHHostBlur, saveSelfId, doStart, doStop, doRestartNapcat, toggleMaintenance, saveThrottleConfig, sshUser }
  }
}
</script>
