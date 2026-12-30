<template>
  <dialog ref="dialog" class="theme-modal themed-scrollbar" aria-labelledby="appearance-title" @cancel.prevent="$emit('close')" @click.self="backdropClose" @keydown.tab="cycleFocus">
    <header class="modal-head"><h2 class="modal-title" id="appearance-title">界面风格</h2>
      <button class="icon-btn" type="button" aria-label="关闭主题" @click="$emit('close')">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6"/></svg>
      </button></header>
    <div class="theme-grid">
      <button v-for="item in themes" :key="item.id" type="button" class="theme-card" :class="{active: item.id === current, 'directory-cover theme-featured': item.id === 'lianlian'}"
        :aria-label="item.label" :style="{ '--sample-bg': item.colors[0], '--sample-panel': item.colors[1], '--sample-ink': item.colors[2], '--sample-accent': item.colors[3] }"
        :aria-pressed="item.id === current" @click="$emit('select', item.id); $emit('close')">
        <template v-if="item.id === 'lianlian'">
          <CoverArt />
          <span class="cover-byline" aria-hidden="true">DONGXUELIAN</span>
        </template>
        <span v-else class="theme-sample" aria-hidden="true">
          <i><i></i><i></i><i></i></i>
          <b><i></i><i></i><i></i></b>
        </span>
        <span class="theme-name">{{ item.label }}
          <small v-if="item.id === current"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3 8 3.5 3.5L13 5"/></svg>已选</small>
        </span>
      </button>
    </div>
  </dialog>
</template>
<script setup lang="ts">
import { ref, watch } from 'vue'
import { themes } from '../shared/theme'
import CoverArt from './CoverArt.vue'
const props = defineProps<{ visible: boolean; current: string }>()
const emit = defineEmits<{ select: [string]; close: [] }>()
const dialog = ref<HTMLDialogElement | null>(null)
watch(() => props.visible, open => {
  if (open) {
    dialog.value?.showModal()
    dialog.value?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus()
  } else dialog.value?.close()
}, { flush: 'post' })

/** 在边界处回到弹窗内，避免 Tab 将焦点移到浏览器工具栏。 */
function cycleFocus(event: KeyboardEvent) {
  const buttons = dialog.value?.querySelectorAll<HTMLButtonElement>('button:enabled')
  if (!buttons?.length) return
  const first = buttons[0], last = buttons[buttons.length - 1]
  if (event.target !== (event.shiftKey ? first : last)) return
  event.preventDefault()
  const target = event.shiftKey ? last : first
  target.focus()
}

/** 只在对话框外的遮罩点击时关闭。 */
function backdropClose(event: MouseEvent) {
  const bounds = dialog.value!.getBoundingClientRect()
  if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) emit('close')
}
</script>
