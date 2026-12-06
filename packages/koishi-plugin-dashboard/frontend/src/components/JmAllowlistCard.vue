<template>
  <div class="card jm-allowlist">
    <h2>私聊提取JM</h2>
    <p class="jm-allowlist-note">仅下方列表中的 QQ 号可在私聊里发送 jm 加 6~7 位编号来提取 PDF，不在列表中的账号不会触发。使用前需先开启「全局私聊开关」。</p>
    <form class="jm-allowlist-editor" @submit.prevent="addAccount()">
      <label for="jm-allowlist-account">QQ 号</label>
      <input id="jm-allowlist-account" v-model.trim="account" inputmode="numeric" maxlength="12" placeholder="输入允许提取的 QQ 号" :disabled="loading || saving || loadFailed" />
      <button type="submit" class="btn btn-sm" :disabled="loading || saving || loadFailed || !validAccount">添加</button>
    </form>
    <div v-if="accounts.length" class="jm-allowlist-accounts">
      <div v-for="item in accounts" :key="item" class="jm-allowlist-row">
        <span class="jm-allowlist-number">{{ item }}</span>
        <button type="button" class="btn btn-sm btn-danger" :aria-label="`删除 ${item}`" :disabled="loading || saving || loadFailed" @click="removeAccount(item)">删除</button>
      </div>
    </div>
    <p v-else-if="!loading && !loadFailed" class="jm-allowlist-note">暂无允许的账号。</p>
    <div v-if="loading" class="jm-allowlist-note" role="status">正在读取允许列表…</div>
    <div v-if="message" class="msg" :class="message.type" role="status">{{ message.text }}</div>
    <button v-if="loadFailed" type="button" class="btn btn-sm btn-ghost" @click="load()">重新加载</button>
  </div>
</template>

<script setup lang="ts">
import { computed, inject, onMounted, ref } from 'vue'
import { addJmAllowAccount, fetchJmAllowlist, removeJmAllowAccount } from '../api'
import type { ApiResult } from '../types'
import type { MessageState, ShowAdminDialog } from '../types'
import { errorMessage, messageFromData } from '../types'
import { isJmAccount } from '../services/jm-extract-model'
import type { JmAllowlistResponse } from '../services/jm-extract-model'

const showAdminDialog = inject<ShowAdminDialog>('showAdminDialog')
const accounts = ref<string[]>([])
const account = ref('')
const loading = ref(true)
const saving = ref(false)
const loadFailed = ref(false)
const message = ref<MessageState | null>(null)
const validAccount = computed(() => isJmAccount(account.value))

// 读取失败时禁用编辑，避免用过期列表覆盖服务器上的名单。
async function load(promptForAdmin = true): Promise<void> {
  loading.value = true
  loadFailed.value = false
  try {
    const response = await fetchJmAllowlist()
    if (response.code === 'ADMIN_REQUIRED') {
      loadFailed.value = true
      if (promptForAdmin && showAdminDialog) showAdminDialog('查看私聊提取 JM 允许列表需要管理员密码', load)
      return
    }
    accounts.value = readAccounts(response, '允许列表读取失败')
    message.value = null
  } catch (error) {
    loadFailed.value = true
    message.value = { type: 'err', text: errorMessage(error) }
  } finally { loading.value = false }
}

// 只接受服务器确认的完整列表，拒绝缺字段的异常响应。
function readAccounts(response: ApiResult<JmAllowlistResponse | null>, fallback: string): string[] {
  if (!response.ok || !response.data?.ok || !Array.isArray(response.data.accounts)) throw new Error(messageFromData(response.data, fallback))
  return response.data.accounts
}

// 添加账号；重复账号不提交，管理员验证后按原输入重试。
async function addAccount(retried = false): Promise<void> {
  const id = account.value
  if (saving.value || !isJmAccount(id)) return
  if (accounts.value.includes(id)) { message.value = { type: 'err', text: '该账号已在允许列表中' }; return }
  saving.value = true
  try {
    const response = await addJmAllowAccount(id)
    if (response.code === 'ADMIN_REQUIRED') {
      if (!retried && showAdminDialog) showAdminDialog('添加允许账号需要管理员密码', () => addAccount(true))
      return
    }
    accounts.value = readAccounts(response, '添加失败')
    message.value = { type: 'ok', text: response.data?.message || '账号已添加' }
    account.value = ''
  } catch (error) { message.value = { type: 'err', text: errorMessage(error) } }
  finally { saving.value = false }
}

// 移除账号前二次确认，失败时保留当前列表。
async function removeAccount(id: string, retried = false): Promise<void> {
  if (saving.value) return
  if (!retried && !window.confirm(`确定移除 QQ 号“${id}”的私聊提取权限吗？`)) return
  saving.value = true
  try {
    const response = await removeJmAllowAccount(id)
    if (response.code === 'ADMIN_REQUIRED') {
      if (!retried && showAdminDialog) showAdminDialog('移除允许账号需要管理员密码', () => removeAccount(id, true))
      return
    }
    accounts.value = readAccounts(response, '移除失败')
    message.value = { type: 'ok', text: response.data?.message || '账号已移除' }
  } catch (error) { message.value = { type: 'err', text: errorMessage(error) } }
  finally { saving.value = false }
}

onMounted(() => { void load() })
</script>

<style scoped>
.jm-allowlist h2 { margin: 0 0 4px; }
.jm-allowlist-note { margin: 8px 0 14px; color: var(--text3); font-size: 13px; line-height: 1.7; }
.jm-allowlist-editor { display: flex; align-items: center; flex-wrap: wrap; gap: 12px; }
.jm-allowlist-editor > input { flex: 1; min-width: 180px; max-width: 320px; font-family: monospace; }
.jm-allowlist-accounts { margin-top: 16px; border-top: 1px solid var(--border); }
.jm-allowlist-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 10px 0; border-bottom: 1px solid var(--border); }
.jm-allowlist-number { font-family: monospace; font-size: 14px; min-width: 0; overflow-wrap: anywhere; }
</style>
