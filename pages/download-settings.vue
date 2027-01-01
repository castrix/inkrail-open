<script setup lang="ts">
import { sourceLanguage } from '~/shared/utils/tachiyomi'
type DownloadSetting = { source: string, rateLimit: boolean, delayMs:number, defaultDelayMs:number, name: string, language: string, repoBadge: string }
const sourceLabel = (setting: DownloadSetting) => [setting.name || setting.source, setting.repoBadge, setting.language && sourceLanguage(setting.language)].filter(Boolean).join(' · ')
useHead({ title: 'Download settings — Inkrail' })

const { data: rates, error, refresh, status } = await useLazyFetch<DownloadSetting[]>('/api/downloads/settings')
const saving = ref(new Set<string>())
const errors = ref<Record<string, string>>({})
const enabled = computed(() => rates.value?.filter(setting => setting.rateLimit).length ?? 0)
async function save(setting:DownloadSetting, rateLimit:boolean, delayMs:number, input?:HTMLInputElement) {
  const source=setting.source
  if (saving.value.has(source)) return
  if (!Number.isInteger(delayMs) || delayMs<0 || delayMs>300000) {
    errors.value[source]='Enter a whole number from 0 to 300,000 ms.'
    if (input) input.value=String(setting.delayMs)
    return
  }
  saving.value.add(source)
  delete errors.value[source]
  try {
    const result=await $fetch('/api/downloads/settings', {
      method:'PATCH', body:{source,rateLimit,delayMs}
    }) as {rateLimit:boolean;delayMs:number}
    setting.rateLimit=result.rateLimit
    setting.delayMs=result.delayMs
  } catch {
    errors.value[source]='Could not save. Try again.'
  } finally {
    if (input?.type==='checkbox') input.checked=setting.rateLimit
    else if (input) input.value=String(setting.delayMs)
    saving.value.delete(source)
  }
}
function changeRate(setting:DownloadSetting,event:Event) {
  const input=event.target as HTMLInputElement
  return save(setting,input.checked,setting.delayMs,input)
}
function changeDelay(setting:DownloadSetting,event:Event) {
  const input=event.target as HTMLInputElement
  return save(setting,setting.rateLimit,input.valueAsNumber,input)
}
</script>

<template>
  <div class="download-settings mx-auto max-w-[680px] px-3 sm:px-5">
    <header class="shelf-title"><h1>Download settings</h1></header>
    <div class="settings-columns">
      <section aria-labelledby="rate-heading">
        <div class="settings-title">
          <h2 id="rate-heading">Rate limits</h2>
          <span v-if="rates?.length">{{ enabled }} of {{ rates.length }} on</span>
        </div>
        <p class="hint">Set the delay between downloads for each source in milliseconds. Novel workers share one interval. Changes save automatically and apply to active downloads.</p>
        <div v-if="error" class="notice" role="alert">Could not load rate limits. <button class="text-gold" @click="refresh()">Retry</button></div>
        <div v-else-if="rates?.length" class="settings-list">
          <div v-for="setting in rates" :key="setting.source" class="setting-row">
            <span>
              <strong>{{ setting.name || setting.source }}</strong>
              <small v-if="setting.repoBadge" class="origin">{{ setting.repoBadge }} · {{ sourceLanguage(setting.language) }}</small>
              <small v-if="errors[setting.source]" role="alert">{{ errors[setting.source] }}</small>
            </span>
            <div class="delay">
              <label><input type="number" inputmode="numeric" min="0" max="300000" step="1" required
                :aria-label="'Delay in milliseconds for ' + sourceLabel(setting)" :value="setting.delayMs"
                :disabled="saving.has(setting.source)" @change="changeDelay(setting,$event)" @keydown.enter.prevent="($event.target as HTMLInputElement).blur()" /><span>ms</span></label>
              <button v-if="setting.delayMs!==setting.defaultDelayMs" type="button" :disabled="saving.has(setting.source)"
                :aria-label="'Reset delay for ' + sourceLabel(setting)" @click="save(setting,setting.rateLimit,setting.defaultDelayMs)">Reset · {{ setting.defaultDelayMs }}</button>
            </div>
            <span class="state" aria-hidden="true">{{ saving.has(setting.source) ? 'Saving…' : setting.rateLimit ? 'On' : 'Off' }}</span>
            <input type="checkbox" role="switch" :aria-label="'Rate limit for ' + (sourceLabel(setting))" :checked="setting.rateLimit" :disabled="saving.has(setting.source)" @change="changeRate(setting, $event)" />
          </div>
        </div>
        <p v-else-if="status === 'success'" class="hint">Install a source to set its rate limit.</p>
        <LoadingSkeleton v-else variant="settings" :count="8" class="rates-loading" label="Loading rate limits" />
        <p v-if="rates?.length" class="hint">Sources can still limit downloads when pacing is off. If a source returns HTTP 429, Inkrail pauses requests to that source. Check Logs in Workspace for details.</p>
      </section>
    </div>
  </div>
</template>

<style scoped>
.settings-columns { display:grid; align-items:start; gap:1.4rem 2rem; padding-top:.5rem; }
.settings-columns section { display:grid; gap:10px; min-width:0; }
.settings-title { display:flex; gap:10px; align-items:baseline; justify-content:space-between; }
.settings-title h2 { font-size:1.08rem; font-weight:650; letter-spacing:-.02em; }
.settings-title span { font-size:.8rem; color:var(--accent); }
.settings-list { border:1px solid var(--line); border-radius:14px; background:var(--panel); }
.setting-row { display:flex; align-items:center; gap:.7rem; padding:10px 13px; }
.rates-loading :deep(.sk-row) { min-height:60px; }
.setting-row:has(.origin) { min-height:60px; padding-block:8px; }
.setting-row .origin { margin-top:0; color:#bdb7ca; font-size:.77rem; }
.setting-row + .setting-row { border-top:1px solid var(--line); }
.setting-row > span:first-child { flex:1; min-width:0; overflow-wrap:anywhere; }
.setting-row strong { font-size:.91rem; font-weight:550; }
.hint, .setting-row small, .state, .notice { font-size:.8125rem; line-height:1.4; color:var(--muted); }
.setting-row small { display:block; margin-top:3px; }
.setting-row [role=alert], .notice { color:#ffb3a2; }
.setting-row:has(:checked) .state { color:var(--accent); }
.delay {flex:none;display:grid;gap:2px;justify-items:center;}
.delay label {display:flex;align-items:center;background:var(--bg);border:1px solid var(--line);border-radius:10px;padding:0 8px;gap:4px;}
.delay label:focus-within {border-color:var(--accent);}
.delay input {width:4.1em;height:40px;min-width:0;appearance:textfield;background:transparent;font-size:1rem;text-align:right;font-variant-numeric:tabular-nums;outline:none;}
.delay input::-webkit-inner-spin-button,.delay input::-webkit-outer-spin-button {appearance:none;margin:0;}
.delay label span,.delay button {font-size:.76rem;color:var(--muted);}
.delay button {min-height:30px;color:var(--accent);}
@media(max-width:480px) {
  .setting-row {gap:8px;padding-inline:10px;}
  .setting-row .state {display:none;}
  .delay label {padding-inline:6px;}
  .delay input {width:3.8em;}
}
</style>
