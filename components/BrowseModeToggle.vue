<script setup lang="ts">
import type { BrowseMode } from '~/composables/useBrowseMode'

defineProps<{ modelValue: BrowseMode }>()
const emit = defineEmits<{ 'update:modelValue': [value: BrowseMode] }>()
</script>

<template>
  <div class="inline-flex rounded-xl border border-white/10 bg-black/20 p-1" aria-label="Results navigation">
    <button type="button" class="browse-mode-button" :class="modelValue === 'infinite' && 'browse-mode-button-active'" :aria-pressed="modelValue === 'infinite'" @click="emit('update:modelValue', 'infinite')">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7h10M7 12h10M7 17h10M4 7h.01M4 12h.01M4 17h.01" /></svg>
      Infinite
    </button>
    <button type="button" class="browse-mode-button" :class="modelValue === 'pages' && 'browse-mode-button-active'" :aria-pressed="modelValue === 'pages'" @click="emit('update:modelValue', 'pages')">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4h9l3 3v13H6zM15 4v4h4" /></svg>
      Pages
    </button>
  </div>
</template>
