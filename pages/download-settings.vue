<script setup lang="ts">
import { sourceLanguage } from '~/shared/utils/tachiyomi'
type DownloadSetting = { source: string, rateLimit: boolean, name: string, language: string, repoBadge: string }
const sourceLabel = (setting: DownloadSetting) => [setting.name || setting.source, setting.repoBadge, setting.language && sourceLanguage(setting.language)].filter(Boolean).join(' · ')
useHead({ title: 'Download settings — Inkrail' })

const { data: rates, error, refresh, status } = await useLazyFetch<DownloadSetting[]>('/api/downloads/settings')
const saving = ref(new Set<string>())
const errors = ref<Record<string, string>>({})
const enabled = computed(() => rates.value?.filter(setting => setting.rateLimit).length ?? 0)
async function changeRate(setting: DownloadSetting, event: Event) {
  const input = event.target as HTMLInputElement
  const source = setting.source
  if (saving.value.has(source)) return
  saving.value.add(source)
  delete errors.value[source]
  try {
    const result = await $fetch('/api/downloads/settings', {
      method: 'PATCH', body: { source, rateLimit: input.checked }
    })
    setting.rateLimit = result.rateLimit
  } catch {
    input.checked = setting.rateLimit
    errors.value[source] = 'Could not save. Try again.'
  } finally {
    saving.value.delete(source)
  }
}

const { data: baidu, saving: savingBaidu, change: changeBaidu, message, error: baiduError, refresh: refreshBaidu } = useBaiduSettings()
useVisiblePolling(async () => { if (!savingBaidu.value) await refreshBaidu() }, 30000)
</script>

<template>
  <div class="download-settings mx-auto max-w-5xl px-3 sm:px-5">
    <header class="shelf-title"><h1>Download settings</h1></header>
    <div class="settings-columns">
      <section aria-labelledby="baidu-heading">
        <div class="settings-title">
          <h2 id="baidu-heading">Baidu Netdisk</h2>
          <span v-if="baidu">{{ baidu.paused ? 'Paused' : baidu.running ? 'Syncing…' : 'Scheduled' }}</span>
        </div>
        <div v-if="baiduError" class="notice" role="alert">Could not load sync settings. <button class="text-gold" @click="refreshBaidu()">Retry</button></div>
        <template v-else>
          <div class="settings-list">
            <label class="setting-row">
              <span>
                <strong>Sync downloads</strong>
                <small>Back up new and changed files to /inkrail-open daily at 2 AM server time.</small>
              </span>
              <LoadingSkeleton v-if="!baidu" variant="line" class="switch-loading" label="Loading sync setting" />
              <input v-else type="checkbox" role="switch" aria-label="Sync downloads" :checked="!baidu.paused" :disabled="!!savingBaidu" @change="changeBaidu('paused', $event)" />
            </label>
            <label class="setting-row">
              <span>
                <strong>Use Baidu as CDN</strong>
                <small>Read files directly from Baidu. With sync on, missing files upload when you open them.</small>
              </span>
              <LoadingSkeleton v-if="!baidu" variant="line" class="switch-loading" label="Loading CDN setting" />
              <input v-else type="checkbox" role="switch" aria-label="Use Baidu as CDN" :checked="baidu.cdn" :disabled="!!savingBaidu" @change="changeBaidu('cdn', $event)" />
            </label>
          </div>
          <p v-if="message" role="alert" class="notice">{{ message }}</p>
          <p v-if="baidu?.paused" class="hint">Uploads in progress can finish.</p>
          <div v-if="!baidu" class="backup"><LoadingSkeleton variant="line" class="backup-loading" label="Loading backup progress" /></div>
          <div v-else-if="baidu.initialPending && baidu.totalFiles" class="backup">
            <div class="flex justify-between gap-2"><strong>Initial backup</strong><span>{{ baidu.checkedFiles.toLocaleString('en-US') }} of {{ baidu.totalFiles.toLocaleString('en-US') }} files</span></div>
            <progress class="w-full" aria-label="Files backed up" :value="baidu.checkedFiles" :max="baidu.totalFiles" />
          </div>
          <p v-if="baidu?.message" class="hint">Last run · {{ baidu.day }} · {{ baidu.message }}</p>
        </template>
      </section>

      <section aria-labelledby="rate-heading">
        <div class="settings-title">
          <h2 id="rate-heading">Rate limits</h2>
          <span v-if="rates?.length">{{ enabled }} of {{ rates.length }} on</span>
        </div>
        <p class="hint">Turn on to pace requests and wait between retries. Novel workers share one limit per source. Changes apply to active downloads.</p>
        <div v-if="error" class="notice" role="alert">Could not load rate limits. <button class="text-gold" @click="refresh()">Retry</button></div>
        <div v-else-if="rates?.length" class="settings-list">
          <label v-for="setting in rates" :key="setting.source" class="setting-row">
            <span>
              <strong>{{ setting.name || setting.source }}</strong>
              <small v-if="setting.repoBadge" class="origin">{{ setting.repoBadge }} · {{ sourceLanguage(setting.language) }}</small>
              <small v-if="errors[setting.source]" role="alert">{{ errors[setting.source] }}</small>
            </span>
            <span class="state" aria-hidden="true">{{ saving.has(setting.source) ? 'Saving…' : setting.rateLimit ? 'On' : 'Off' }}</span>
            <input type="checkbox" role="switch" :aria-label="'Rate limit for ' + (sourceLabel(setting))" :checked="setting.rateLimit" :disabled="saving.has(setting.source)" @change="changeRate(setting, $event)" />
          </label>
        </div>
        <p v-else-if="status === 'success'" class="hint">Install a source to set its rate limit.</p>
        <LoadingSkeleton v-else variant="settings" :count="8" class="rates-loading" label="Loading rate limits" />
        <p v-if="rates?.length" class="hint">With limits off, Inkrail skips cooldowns and retries up to three times. Sources may still reject requests.</p>
      </section>
    </div>
  </div>
</template>

<style scoped>
.switch-loading { width:44px; flex:none; }
.switch-loading :deep(i) { height:26px; border-radius:1rem; }
.backup-loading { height:36px; display:flex; align-items:center; }
.settings-list + .backup, .backup { min-height:36px; }
.settings-columns { display:grid; align-items:start; gap:1.4rem 2rem; padding-top:.5rem; }
.settings-columns section { display:grid; gap:10px; min-width:0; }
.settings-title { display:flex; gap:10px; align-items:baseline; justify-content:space-between; }
.settings-title h2 { font-size:1.08rem; font-weight:650; letter-spacing:-.02em; }
.settings-title span { font-size:.8rem; color:var(--accent); }
.settings-list { border:1px solid var(--line); border-radius:14px; background:var(--panel); }
.setting-row { display:flex; align-items:center; gap:.7rem; padding:10px 13px; cursor:pointer; }
.rates-loading :deep(.sk-row) { min-height:60px; }
.setting-row:has(.origin) { min-height:60px; padding-block:8px; }
.setting-row .origin { margin-top:0; color:#bdb7ca; font-size:.77rem; }
.setting-row + .setting-row { border-top:1px solid var(--line); }
.setting-row > span:first-child { flex:1; min-width:0; overflow-wrap:anywhere; }
.setting-row strong { font-size:.91rem; font-weight:550; }
.hint, .setting-row small, .state, .backup, .notice { font-size:.8125rem; line-height:1.4; color:var(--muted); }
.setting-row small { display:block; margin-top:3px; }
.setting-row [role=alert], .notice { color:#ffb3a2; }
.setting-row:has(:checked) .state { color:var(--accent); }
.backup { margin-top:4px; }
.backup strong { color:var(--text); font-weight:550; }
progress { height:6px; appearance:none; border:0; border-radius:5px; background:var(--panel-soft); overflow:hidden; }
progress::-webkit-progress-bar { background:var(--panel-soft); }
progress::-webkit-progress-value { background:var(--accent); }
progress::-moz-progress-bar { background:var(--accent); }
@media(min-width:800px) { .settings-columns { grid-template-columns:1fr 1fr; } }
</style>
