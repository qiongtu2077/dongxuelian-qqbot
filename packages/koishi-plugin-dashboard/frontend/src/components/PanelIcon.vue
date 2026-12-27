<template>
  <span class="panel-icon" :data-tone="tone" aria-hidden="true">
    <svg viewBox="0 0 24 24"><path :d="symbols[name]" /></svg>
  </span>
</template>

<script setup lang="ts">
import { symbols } from '../shared/icons'
defineProps<{ name: keyof typeof symbols; tone?: 'blue' | 'teal' | 'pink' | 'orange' }>()
</script>
