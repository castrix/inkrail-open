<script setup lang="ts">
const props = defineProps<{ page: number, pageCount: number, busy: boolean }>()
const emit = defineEmits<{ change: [page: number] }>()

function jump(event: Event) {
  const input = event.target as HTMLInputElement
  const page = /^\d+$/.test(input.value) ? Math.max(1, Math.min(Number(input.value), props.pageCount)) : props.page
  input.value = String(props.page)
  if (page !== props.page) emit('change', page)
}
</script>

<template>
  <nav class="history-pager" aria-label="History pagination">
    <button type="button" aria-label="First history page" :disabled="busy || page === 1" @click="emit('change', 1)"><ActionIcon name="first" /></button>
    <button type="button" aria-label="Previous history page" :disabled="busy || page === 1" @click="emit('change', page - 1)"><ActionIcon name="back" /></button>
    <label>
      <input :value="page" :disabled="busy" inputmode="numeric" enterkeyhint="go" aria-label="History page"
        @focus="($event.target as HTMLInputElement).select()" @change="jump"
        @keydown.enter.prevent="($event.target as HTMLInputElement).blur()"
        @keydown.esc.prevent="($event.target as HTMLInputElement).value = String(page)" />
      <span>/ {{ pageCount.toLocaleString('en-US') }}</span>
    </label>
    <button type="button" aria-label="Next history page" :disabled="busy || page === pageCount" @click="emit('change', page + 1)"><ActionIcon name="next" /></button>
    <button type="button" aria-label="Last history page" :disabled="busy || page === pageCount" @click="emit('change', pageCount)"><ActionIcon name="last" /></button>
  </nav>
</template>

<style scoped>
.history-pager { display:flex; align-items:center; justify-content:center; font-variant-numeric:tabular-nums; }
button { display:grid; place-items:center; width:44px; height:44px; font-size:1.12rem; color:var(--accent); border-radius:12px; }
button:disabled { color:var(--muted); opacity:.45; }
button:enabled:active { background:var(--accent-soft); }
label { display:flex; align-items:center; justify-content:center; min-width:0; gap:7px; padding:0 4px; white-space:nowrap; font-size:.8rem; color:var(--muted); }
input { width:3.5rem; min-width:0; height:34px; padding:0 2px; text-align:center; font-size:1rem; color:var(--text); background:var(--panel); border:1px solid var(--line); border-radius:10px; }
</style>
