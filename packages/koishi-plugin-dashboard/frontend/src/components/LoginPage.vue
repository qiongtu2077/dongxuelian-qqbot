<template>
  <main class="login-page">
    <div class="login-frame">
    <LoginBackdrop />
    <div class="login-sidebar themed-scrollbar">
      <div class="login-sidebar-inner">
        <div class="login-brand"><LianMark /> LianBoard</div>
        <h1 class="gate-title">登录控制台</h1>
        <template v-if="!electronDeployer">
        <p class="gate-copy">使用访问密码进入莲莲控制台。</p>
        <div v-if="notice" class="gate-error" style="color:var(--success)">{{ notice }}</div>

        <div class="login-label">
          <span>访问密码</span>
          <button type="button" :aria-expanded="showReset" @click="showReset = !showReset">忘记密码？</button>
        </div>
        <div class="login-password">
          <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="10" width="16" height="11" rx="3"/><path d="M7 10V7a5 5 0 0 1 10 0v3M12 14v3"/></svg>
          <PasswordField
            v-model="password"
            placeholder="请输入访问密码"
            autocomplete="current-password"
            autofocus
            @enter="doLogin"
          />
        </div>

        <button class="btn gate-submit" @click="doLogin" :disabled="loading">
          {{ loading ? '验证中...' : '登录' }}
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h16m-7-7 7 7-7 7"/></svg>
        </button>

        <button v-if="allowSource" class="btn btn-ghost source-login" type="button" @click="$emit('source-login')">重新验证当前来源</button>
        <div v-if="error" class="gate-error" role="alert">{{ error }}</div>

        <Transition name="fade">
          <div v-if="showReset" style="margin-top:14px;padding:14px;border:1px solid var(--border);border-radius:8px;background:var(--input)">
            <div style="font-size:12px;color:var(--text2);margin-bottom:10px;line-height:1.6">
              请通过 SSH 登录服务器，执行以下命令查看重置令牌：
            </div>
            <code class="code-snippet">cat data/password-reset-token.txt</code>
            <input v-model="resetToken" placeholder="粘贴重置令牌" style="width:100%;font-family:monospace;font-size:13px;margin-bottom:8px" />
            <button class="btn btn-sm" style="width:100%" @click="doReset" :disabled="resetting">{{ resetting ? '重置中...' : '重置所有密码' }}</button>
            <div v-if="resetMsg" style="margin-top:8px;font-size:12px;text-align:center" :style="{color: resetMsg.type === 'ok' ? 'var(--success)' : 'var(--error)'}">{{ resetMsg.text }}</div>
          </div>
        </Transition>
        </template>

        <p v-else class="gate-copy" style="color:var(--text2);font-size:13px;margin-top:8px">
          打包部署器模式，直接进入控制台。
        </p>

        <div v-if="electronDeployer && loading" style="margin-top:12px;color:var(--text3);font-size:13px;text-align:center">正在登录…</div>
      </div>
    </div>
    </div>
  </main>
</template>

<script lang="ts">
import { ref, onMounted } from 'vue'
import { login, resetPassword } from '../api'
import { isElectronDeployerEnv } from '../electron-deployer'
import type { MessageState } from '../types'
import { errorMessage, messageFromData } from '../types'
import LoginBackdrop from './LoginBackdrop.vue'
import LianMark from './LianMark.vue'
import PasswordField from './PasswordField.vue'

export default {
  name: 'LoginPage',
  components: { LoginBackdrop, PasswordField, LianMark },
  props: {
    notice: { type: String, default: '' },
    allowSource: { type: Boolean, default: false },
  },
  setup(_props, { emit }) {
    const electronDeployer = isElectronDeployerEnv()
    const password = ref('')
    const loading = ref(false)
    const error = ref('')
    const showReset = ref(false)
    const resetToken = ref('')
    const resetting = ref(false)
    const resetMsg = ref<MessageState | null>(null)

    onMounted(() => {
      if (electronDeployer) doLogin()
    })

    // 校验口令后通知外壳开始会话。
    async function doLogin() {
      if (!password.value.trim() && !electronDeployer) return
      loading.value = true
      error.value = ''
      try {
        const res = await login(password.value.trim())
        if (res.ok && res.data?.token) {
          localStorage.setItem('dashboard_token', res.data.token)
          emit('logged-in')
        } else {
          error.value = res.data?.message || '登录失败'
        }
      } catch (e) {
        error.value = errorMessage(e, '登录失败')
      }
      loading.value = false
    }

    async function doReset() {
      if (!resetToken.value.trim()) return
      resetting.value = true
      resetMsg.value = null
      try {
        const res = await resetPassword(resetToken.value.trim())
        if (res.ok) {
          resetMsg.value = { type: 'ok', text: res.data?.message || 'Passwords were reset to new random values. Check the server password files.' }
          resetToken.value = ''
        } else {
          resetMsg.value = { type: 'err', text: messageFromData(res.data, '重置失败') }
        }
      } catch (e) {
        resetMsg.value = { type: 'err', text: errorMessage(e) }
      }
      resetting.value = false
    }

    return { electronDeployer, password, loading, error, doLogin, showReset, resetToken, resetting, resetMsg, doReset }
  }
}
</script>
