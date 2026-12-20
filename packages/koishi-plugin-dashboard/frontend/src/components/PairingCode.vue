<template>
  <section class="pairing-code" aria-label="一次性设备配对">
    <p><strong>仅从这个可信页面核对手机显示的完整指纹</strong></p>
    <p>{{ pairing.name }} · {{ pairing.address }}</p>
    <p class="fingerprint">{{ fingerprint }}</p>
    <svg :viewBox="`0 0 ${qr.size+8} ${qr.size+8}`" role="img" aria-label="一次性配对二维码" shape-rendering="crispEdges">
      <rect width="100%" height="100%" fill="#fff"/><path :d="modules" fill="#000"/>
    </svg>
    <p>配对码 {{ remaining }} 后失效。扫码、粘贴或手动输入后，都要核对完整指纹。</p>
    <div class="row"><button class="btn" type="button" @click="copy">复制配对信息</button><button class="btn btn-ghost" type="button" @click="emit('close')">隐藏凭据</button></div>
    <p v-if="message" role="status">{{ message }}</p>
    <details><summary>粘贴或手动输入</summary>
      <p>手动配对只需填写服务器地址和一次性码。核对完整指纹后，手机会自动获取配对编号与截止时间。</p>
      <label>完整配对信息<textarea :value="text" rows="4" readonly @focus="select" /></label>
      <dl><dt>服务器</dt><dd>{{ pairing.address }}</dd><dt>实例</dt><dd>{{ pairing.instanceId }}</dd><dt>配对编号</dt><dd>{{ pairing.pairingId }}</dd><dt>一次性码</dt><dd>{{ pairing.code }}</dd><dt>截止时间</dt><dd>{{ new Date(pairing.expiresAt).toLocaleString() }}</dd></dl>
    </details>
  </section>
</template>
<script setup lang="ts">
import {computed,onUnmounted,ref} from 'vue'
import {encodeQrText} from '../vendor/qrcodegen'
import type {PairingInfo} from '../services/mobile-device'
const props=defineProps<{pairing:PairingInfo}>()
const emit=defineEmits<{close:[]}>()
const text=computed(()=>JSON.stringify(props.pairing))
const qr=computed(()=>encodeQrText(text.value))
const modules=computed(()=>{
  const paths=[]
  for(let y=0;y<qr.value.size;y++) for(let x=0;x<qr.value.size;x++) if(qr.value.getModule(x,y)) paths.push(`M${x+4},${y+4}h1v1h-1z`)
  return paths.join('')
})
const fingerprint=computed(()=>props.pairing.fingerprint.match(/.{1,4}/g)?.join(' '))
const now=ref(Date.now()),message=ref('')
const remaining=computed(()=>{
  const seconds=Math.max(0,Math.ceil((props.pairing.expiresAt-now.value)/1000))
  return `${Math.floor(seconds/60)} 分 ${seconds%60} 秒`
})
const timer=setInterval(()=>{now.value=Date.now();if(now.value>=props.pairing.expiresAt)emit('close')},1000)
onUnmounted(()=>clearInterval(timer))
// 聚焦后选中完整配对信息，便于手动复制。
function select(event:Event){(event.target as HTMLTextAreaElement).select()}
// 仅响应显式操作写入剪贴板，权限不足时提供手动入口。
async function copy(){try{await navigator.clipboard.writeText(text.value);message.value='配对信息已复制，请勿发到群聊或公开页面。'}catch{message.value='复制失败，请展开下方输入框手动复制。'}}
</script>
<style scoped>
.pairing-code {padding:16px;border:1px solid var(--accent);border-radius:var(--radius-md);margin:12px 0;overflow-wrap:anywhere;}
.pairing-code svg {display:block;width:340px;max-width:100%;margin:16px auto;}
.fingerprint,dd,textarea {font-family:ui-monospace,monospace;word-break:break-all;}
.fingerprint {font-size:15px;font-weight:700;line-height:1.8;padding:10px;background:var(--raised);}
label {display:block;} textarea {width:100%;margin-top:6px;} summary {cursor:pointer;} dl {display:grid;grid-template-columns:auto 1fr;gap:8px;} dd {margin:0;}
</style>
