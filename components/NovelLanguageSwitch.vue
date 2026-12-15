<script setup lang="ts">
const props = defineProps<{ language: { source: string, indonesian: boolean, pending: boolean, hasTranslation: boolean, status: string, issue: string } }>()
defineEmits<{ select: [value: 'source' | 'id', event: MouseEvent] }>()
const label = computed(() => {
  if (!props.language.indonesian) return ''
  if (props.language.issue) return props.language.issue
  if (props.language.pending && props.language.hasTranslation) return 'Updating…'
  return ({ PENDING: 'Queued', RUNNING: 'Translating…', STALE: 'Tap ID to update', FAILED: 'Failed · Tap ID to retry', DISABLED: 'Translation disabled' } as Record<string, string>)[props.language.status] || ''
})
</script>
<template>
  <div class="title-language">
    <div class="locale-options" role="group" aria-label="Title language">
      <button type="button" :aria-pressed="!language.indonesian" aria-label="Show original title and details" @click="$emit('select', 'source', $event)">{{ language.source }}</button>
      <button type="button" :aria-pressed="language.indonesian" :disabled="language.status === 'DISABLED' && !language.hasTranslation"
        aria-label="Show Indonesian title and details" @click="$emit('select', 'id', $event)">ID</button>
    </div>
    <span role="status" :class="{ pending: language.pending }">{{ label }}</span>
  </div>
</template>
<style scoped>
.title-language { display:flex; align-items:center; gap:8px; font:500 .72rem/1.25 system-ui,sans-serif; color:var(--muted); }
.locale-options { display:flex; flex:none; background:#111019a8; border-radius:10px; padding:2px; box-shadow:inset 0 0 0 1px #ffffff1a; }
.locale-options button { position:relative; padding-inline:6px; height:30px; min-height:30px; min-width:44px; color:#d0cbd9; border-radius:8px; font-weight:650; }
.locale-options button::after { position:absolute; inset:-6px 0; content:""; }
.locale-options [aria-pressed=true] { background:var(--accent); color:var(--ink); }
.locale-options button:disabled { opacity:.48; }
.pending { color:#c0c7ff; }
</style>
