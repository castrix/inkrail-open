<script setup lang="ts">
defineProps<{ novel: boolean; available: boolean; disabled?: boolean }>()
const translate = defineModel<boolean>('translate', { required: true })
const time = defineModel<string>('time', { required: true })
const timezone = defineModel<string>('timezone', { required: true })
const listId = useId()
const timezones = computed(() => typeof Intl.supportedValuesOf === 'function'
  ? ['UTC', ...Intl.supportedValuesOf('timeZone')] : ['UTC', 'Asia/Jakarta'])
</script>

<template>
  <div class="sync-fields">
    <label v-if="novel" class="mode-field">
      New chapters
      <DailySyncMode v-model="translate" label="New chapters" :available="available" :disabled="disabled" />
      <small v-if="!available">Translation is off on this host.</small>
    </label>
    <label>Daily time<input v-model="time" type="time" class="field" required :disabled="disabled" /></label>
    <label>Time zone<input v-model="timezone" class="field" :list="listId" enterkeyhint="done" required :disabled="disabled"
      autocomplete="off" autocapitalize="off" :spellcheck="false" placeholder="Asia/Jakarta" /></label>
    <datalist :id="listId"><option v-for="tz in timezones" :key="tz" :value="tz" /></datalist>
  </div>
</template>

<style scoped>
.sync-fields { display:grid; grid-template-columns:7.5rem minmax(0,1fr); gap:14px 10px; margin-top:16px; font-size:.9rem; }
.mode-field { grid-column:1 / -1; }
label { display:grid; gap:5px; min-width:0; grid-template-columns:minmax(0,1fr); }
input.field { min-width:0; width:100%; background:var(--bg); height:44px; min-height:44px; padding:5px 9px; font-size:16px; }
small { color:var(--muted); font-size:.8rem; }
@media(max-width:374px) { .sync-fields { grid-template-columns:100%; } }
</style>
