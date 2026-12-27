<template>
  <section class="card devices" aria-label="设备与连接">
    <div class="heading"><h2><PanelIcon name="phone" tone="teal" />设备与连接</h2><button class="btn btn-sm" @click="load" :disabled="busy">刷新设备</button></div>
    <p>手机使用独立密钥登录，不需要服务器管理账号。撤销立即停止访问，已知悉的异常在设备间同步。</p>
    <div v-if="denied" class="msg"><button class="btn" @click="authorize">验证管理员以管理设备</button></div>
    <div v-else-if="error" class="msg err" role="alert">{{ error }}</div>
    <div v-if="message" class="msg" role="status">{{ message }}</div>
    <template v-if="data">
      <div class="device-limit"><label>最多授权设备 <input type="number" v-model.number="limit" min="1" max="100" /></label><button class="btn btn-sm" :disabled="saving" @click="saveLimit">保存上限</button><span>{{ data.devices.filter(d=>!d.revokedAt).length }} 台已授权</span></div>
      <article v-for="device in data.devices" :key="device.id" class="device-row">
        <div><strong>{{ device.name }}</strong><span v-if="device.current"> · 当前设备</span><p>版本 {{ device.version }} · {{ device.revokedAt?'已撤销':'已授权' }}</p>
          <p>绑定 {{ time(device.boundAt) }} · 最近访问 {{ time(device.lastSeen) }}<br />来源 {{ device.source || '未记录' }}</p></div>
        <span v-if="embedded && device.current">请在「其他 → 服务器连接」解除本机绑定</span>
        <button v-else-if="!device.revokedAt" class="btn btn-danger btn-sm" :disabled="saving" @click="revoke(device)">{{ device.current?'解除本机绑定':'撤销设备' }}</button>
      </article>
      <p v-if="!data.devices.length">尚未绑定设备。</p>
      <details v-if="data.canPair" class="pairing-section" @toggle="togglePairing">
        <summary>添加设备与待用配对码</summary>
        <a href="/dashboard/qrcodegen-license.txt" target="_blank" rel="noreferrer">本地二维码编码组件许可</a>
        <p>可在服务器本机、受信 SSH 入口或已配对的手机上生成。请核对完整指纹，切勿使用陌生人转发的二维码。</p>
        <p>连接前须在独立控制台启用 <code>DASHBOARD_HTTPS_ENABLED=1</code>，默认端口 443（可用 <code>DASHBOARD_HTTPS_PORT</code> 更改）。仅开放这个加密端口，生成配对码不会自动修改服务器防火墙。</p>
        <p v-if="pairingError" class="msg err">{{ pairingError }}</p>
        <form @submit.prevent="generate" class="pairing-form">
          <label>服务器名称<input v-model.trim="name" maxlength="80" required placeholder="我的莲莲服务器" /></label>
          <label>手机可访问的 HTTPS 地址<input v-model.trim="address" type="url" required maxlength="512" placeholder="https://服务器地址:443/dashboard/" autocomplete="off" /></label>
          <button class="btn btn-primary" :disabled="saving">生成十分钟配对码</button>
        </form>
        <p v-if="pairings?.fingerprint" class="identity">当前完整指纹 {{ pairings.fingerprint.match(/.{1,4}/g)?.join(' ') }}</p>
        <PairingCode v-if="issued" :pairing="issued" @close="issued=null" />
        <div class="pending" v-for="pair in pairings?.pairings" :key="pair.id"><span>{{ pair.id.slice(0,8) }} · {{ time(pair.expiresAt) }} 到期</span><button class="btn btn-sm" :disabled="saving" @click="cancel(pair.id)">取消待用码</button></div>
      </details>
      <div v-else class="msg">添加设备请在服务器本机或受信 SSH 通道打开此页面；公网入口不能生成配对码。</div>
      <details class="audit"><summary>最近登录与授权记录</summary><p v-if="!data.audits.length">暂无记录</p>
        <div v-for="(entry,index) in data.audits" :key="index" class="audit-row">
          <time>{{ time(entry.at) }}</time>
          <span>{{ deviceEvents[entry.event] || entry.event }}<small v-if="entry.deviceId"> · {{ deviceLabel(entry.deviceId) }}</small></span>
          <span><template v-if="entry.actorId">{{ deviceLabel(entry.actorId) }} · </template>{{ entry.source || '未记录来源' }}</span>
          <span :class="{failed:!entry.ok}">{{ entry.ok?'成功':'失败' }}</span>
        </div>
      </details>
    </template>
  </section>
</template>
<script setup lang="ts">
import PanelIcon from './PanelIcon.vue'
import { inject, onActivated, onDeactivated, onMounted, onUnmounted, ref } from 'vue'
import { fetchMobile, issueMobilePairing, cancelMobilePairing, revokeMobile, unbindMobile, setMobileLimit, isAdminRequired, clearDashboardSession } from '../api'
import { asRecord, messageFromData } from '../types'
import type { ShowAdminDialog, ApiResult } from '../types'
import {deviceEvents} from '../services/mobile-device'
import type {DeviceInfo,DeviceList,PairingInfo,PairingList} from '../services/mobile-device'
import PairingCode from './PairingCode.vue'
const admin=inject<ShowAdminDialog>('showAdminDialog')
const embedded=inject('embedded',ref(false))
const data=ref<DeviceList|null>(null),pairings=ref<PairingList|null>(null),issued=ref<PairingInfo|null>(null)
const busy=ref(false),saving=ref(false),denied=ref(false),error=ref(''),message=ref(''),pairingError=ref('')
const name=ref('莲莲控制台'),address=ref(''),limit=ref(10)
let active=false,pairingOpen=false,generation=0,read:AbortController|undefined, timer:ReturnType<typeof setTimeout>|undefined
// --- 设备与待用码读取 --- //

// 按浏览器本地时区显示绑定与最后访问时间。
const time=(value:number)=>value?new Date(value).toLocaleString():'未访问'
// 同名手机也能通过短编号区分，审计目标和发起设备分别展示。
function deviceLabel(id:string) {
  const device=data.value?.devices.find(item=>item.id===id)
  return (device?.name || '设备')+' · '+id.slice(0,8)
}
// 仅在页面可见时轮询，用请求所属的信号丢弃迟到结果。
async function load(){
  clearTimeout(timer)
  read?.abort()
  if(!active||document.hidden) return
  const request=read=new AbortController()
  busy.value=true
  const result=await fetchMobile<DeviceList>('devices',request.signal)
  if(request.signal.aborted) return
  busy.value=false
  denied.value=isAdminRequired(result)
  error.value=result.ok?'':messageFromData(result.data,'设备列表读取失败')
  const priorLimit=data.value?.maxDevices ?? 10
  data.value=result.ok?result.data:null
  if(data.value){if(limit.value===priorLimit)limit.value=data.value.maxDevices;if(pairingOpen&&data.value.canPair)await loadPairings(request.signal)}
  if(!request.signal.aborted && !denied.value)timer=setTimeout(load,30000)
}
// 服务端不再列出该编号时，立即移除已使用或失效的凭据。
async function loadPairings(signal:AbortSignal){
  const response=await fetchMobile<PairingList>('pairings',signal)
  if(signal.aborted)return
  pairings.value=response.ok?response.data:null
  pairingError.value=response.ok?'':messageFromData(response.data,'配对信息读取失败')
  if(issued.value&&!pairings.value?.pairings.some(p=>p.id===issued.value?.pairingId)) issued.value=null
}
// 折叠面板时清除当次签发的明文。
function togglePairing(event:Event){pairingOpen=(event.target as HTMLDetailsElement).open;if(pairingOpen)void load();else issued.value=null}
// --- 管理员操作 --- //

// 通过管理员复核后重新加载授权列表。
function authorize(){admin?.('管理设备需要管理员密码',load)}
// 写入互斥，复核成功后重试原请求，离开页面时不再接收操作回包。
async function mutate(request:()=>Promise<ApiResult<unknown>>,done:(result:unknown)=>void,label:string){
  if(saving.value||!active||document.hidden)return
  saving.value=true
  const version=generation
  try {
    const response=await request()
    if(!active||document.hidden||generation!==version)return
    if(isAdminRequired(response)){admin?.('修改设备授权需要管理员复核',()=>mutate(request,done,label));return}
    message.value=response.ok?label:messageFromData(response.data,'操作失败')
    if(response.ok){done(response.data);await load()}
  } finally {saving.value=false}
}
// 提交服务器地址并保留仅本次显示的配对信息。
function generate(){
  issued.value=null
  void mutate(()=>issueMobilePairing(address.value,name.value),result=>{issued.value=asRecord(result).pairing as PairingInfo},'配对码已生成，仅本页显示一次')
}
// 取消待用码并隐藏对应明文。
function cancel(id:string){void mutate(()=>cancelMobilePairing(id),()=>{if(issued.value?.pairingId===id)issued.value=null},'待用配对码已取消')}
// 区分免管理员验证的本机解绑与撤销其他设备。
function revoke(device:DeviceInfo){
  if(!window.confirm(`撤销“${device.name}”后会立即断开访问与提醒，重新连接需要配对。确定继续？`))return
  void mutate(()=>device.current?unbindMobile():revokeMobile(device.id),()=>{if(device.current)clearDashboardSession('本机已解绑')},'设备已撤销')
}
// 只允许保存合法的整数设备上限。
function saveLimit(){
  if(!Number.isInteger(limit.value)||limit.value<1||limit.value>100){message.value='设备上限必须为 1–100 的整数';return}
  void mutate(()=>setMobileLimit(limit.value),()=>{},'设备上限已保存，已绑定设备不会自动撤销')
}
// --- 页面生命周期 --- //

// 后台或离开时终止轮询并抹去当前配对信息。
function hide(){generation++;clearTimeout(timer);read?.abort();issued.value=null;data.value=null;pairings.value=null;busy.value=false;message.value=''}
// 回到前台后重新读取授权。
function visibility(){if(document.hidden)hide();else void load()}
// 只为当前激活的面板订阅一次可见性变化。
function activate(){if(active)return;active=true;document.addEventListener('visibilitychange',visibility);void load()}
// 释放可见性监听与本页持有的数据。
function deactivate(){active=false;document.removeEventListener('visibilitychange',visibility);hide()}
onMounted(activate);onActivated(activate);onDeactivated(deactivate);onUnmounted(deactivate)
</script>
<style scoped>
.devices {grid-column:1/-1;overflow-wrap:anywhere;font-size:14px;line-height:1.6;} .devices a {color:var(--accent);}
.heading,.device-row,.device-limit,.pending {display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap;}
h2 {margin:0;} p {margin:6px 0;color:var(--text2);} .device-limit {justify-content:start;margin:16px 0;} .device-limit input {width:90px;margin:0 8px;}
.device-row {padding:14px 0;border-top:1px solid var(--border);} .device-row p {font-size:12px;}
summary {cursor:pointer;font-weight:600;padding:12px 0;} .pairing-section,.audit {border-top:1px solid var(--border);margin-top:12px;}
.pairing-form {display:grid;grid-template-columns:minmax(140px,1fr) minmax(210px,2fr) auto;gap:12px;align-items:end;margin:16px 0;}
.pairing-form label {display:grid;gap:6px;} .identity {font-family:monospace;word-break:break-all;}
.pending {padding:8px 0;} .audit-row {display:grid;grid-template-columns:160px minmax(120px,1fr) minmax(100px,1fr) auto;gap:10px;padding:8px 0;border-top:1px solid var(--border);font-size:12px;}
.failed {color:var(--danger);}
@media(max-width:760px){.pairing-form{grid-template-columns:1fr}.audit-row{grid-template-columns:1fr 1fr}.audit-row span:last-child{text-align:right}}
</style>
