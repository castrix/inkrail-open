<script setup lang="ts">
const props = defineProps<{
  label: string
  available: boolean
  compact?: boolean
  disabled?: boolean
  saving?: boolean
}>()
const translate = defineModel<boolean>({ required: true })
// v-model selects the correct native option on the server and after hydration.
const choice = computed({
  get: () => props.available && translate.value ? 'translate' : 'download',
  set: (value: string) => { translate.value = value === 'translate' }
})
</script>

<template>
  <span class="sync-mode" :class="{ compact, unavailable: !available }">
    <span class="mode-value" aria-hidden="true" :class="{ translate: available && translate }">
      <ActionIcon class="mode-icon" :name="saving ? 'waiting' : available && translate ? 'language' : 'download'" />
      <span>{{ available && translate ? 'Download & translate' : 'Download only' }}</span>
      <ActionIcon v-if="available" name="down" class="chevron" />
    </span>
    <select v-model="choice" :aria-label="label" :aria-busy="saving" :disabled="disabled || !available">
      <option value="translate" :disabled="!available">Download &amp; translate</option>
      <option value="download">Download only</option>
    </select>
  </span>
</template>

<style scoped>
.sync-mode {
  position:relative; display:flex; align-items:center; min-width:0; min-height:44px; border-radius:10px;
  padding:0 11px; background:var(--bg); border:1px solid var(--line); font-size:.925rem;
}
.mode-value { display:flex; align-items:center; min-width:0; gap:9px; flex:1; line-height:1.2; }
.mode-value > span { overflow-wrap:anywhere; }
.mode-value svg { flex:none; font-size:18px; }
.mode-icon { color:var(--accent); }
.translate .mode-icon { color:#87dcc8; }
.chevron { margin-left:auto; color:var(--muted); }
/* Preserve the system picker, keyboard access and the 16px iOS input size. */
select { position:absolute; inset:0; width:100%; height:100%; opacity:0; font-size:16px; cursor:pointer; }
select:disabled { cursor:default; }
.sync-mode:focus-within { outline:2px solid var(--accent); outline-offset:1px; }
.compact {
  padding:0; width:fit-content; max-width:100%; background:none; border:none; font-weight:550;
  font-size:.782rem; color:var(--accent);
}
.compact .mode-value { gap:5px; }
.compact .mode-value svg { color:inherit; font-size:15px; }
.compact .translate { color:#87dcc8; }
.compact .chevron { margin-left:0; }
.unavailable, .unavailable .mode-icon { color:var(--muted); }
@media(max-width:639px) { .compact { padding-bottom:6px; } }
@media(max-width:350px) { .compact .mode-icon { display:none; } }
@media (prefers-reduced-motion:no-preference) {
  .mode-value { transition:opacity 100ms ease; }
  .sync-mode:not(.unavailable):active .mode-value { opacity:.65; }
}
</style>
