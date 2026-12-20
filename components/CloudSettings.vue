<script setup lang="ts">
const { data, saving, error, status, refresh, save, change, message } = useCloudSettings()
const r2 = computed(() => data.value?.r2)
const busy = computed(() => !!saving.value || data.value?.setup?.importing)
const streaming = computed(() => data.value?.mount?.mode === 'stream')
const canUseR2 = computed(() => !!r2.value?.bucket && !['config', 'denied'].includes(r2.value.error))
const percent = computed(() => {
  const s = r2.value
  return !s?.total ? 0 : s.ready === s.total ? 100 : Math.min(99, Math.floor(100 * (s.totalBytes ? s.readyBytes / s.totalBytes : s.ready / s.total)))
})
const number = (n: number) => n.toLocaleString('en-US')
const storage = (n: number) => n >= 1e9 ? (n / 1e9).toFixed(2) + ' GB' : n >= 1e6 ? (n / 1e6).toFixed(1) + ' MB' : n >= 1e3 ? (n / 1e3).toFixed(1) + ' KB' : n + ' B'
const syncLabel = computed(() => {
  const s = r2.value
  if (!s?.configured) return 'Not set up'
  if (s.running && s.phase === 'deleting') return 'Deleting'
  if (!s.enabled) return s.running ? 'Pausing' : 'Paused'
  if (s.running) return s.phase === 'scanning' ? 'Checking' : 'Syncing'
  if (s.error) return 'Retry pending'
  return s.finished && s.next ? 'Up to date' : 'Queued'
})
const messages: Record<string, string> = {
  denied: 'Check bucket access and the R2 key on the host.',
  config: 'The host could not open its R2 credentials.',
  rate: 'Cloudflare is limiting requests. Inkrail will retry.',
  unavailable: 'R2 was unreachable. Verified files are safe.',
  changed: 'A download changed during the scan.',
  invalid: 'Check the file format, size and storage path.',
  integrity: 'A file changed or its checksum did not match.',
  local: 'Check access to the downloads folder on the host.'
}
const provider = computed(() => data.value?.provider === 'r2' ? 'Cloudflare R2' : 'Baidu Netdisk')
let lastCheck = 0
useVisiblePolling(async () => {
  if (busy.value || status.value === 'pending') return
  const working = r2.value?.running || data.value?.running || (r2.value?.enabled && !r2.value.next)
  if (!working && Date.now() - lastCheck < 25000) return
  lastCheck = Date.now()
  await refresh()
}, 4000)
</script>

<template>
  <section id="cloud-backups" aria-labelledby="backups-title" class="cloud-section">
    <div class="delivery-title">
      <h2 id="backups-title">Cloud backups</h2>
      <NuxtLink to="/cloud-backup" class="test-link"><ActionIcon name="cloud" /> {{ data?.mount || data?.setup?.r2 || data?.setup?.baidu ? 'Manage backups' : 'Set up or restore' }}</NuxtLink>
    </div>
    <div v-if="error && !data" class="cloud-card trouble" role="alert">
      <span>Could not load backup settings.</span><button type="button" @click="refresh()">Retry</button>
    </div>
    <div v-else-if="!data || !r2" class="cloud-card cloud-skeleton" aria-busy="true">
      <LoadingSkeleton variant="settings" :count="2" label="Loading cloud backups" />
    </div>
    <NuxtLink v-else-if="data.mount" to="/cloud-backup" class="cloud-card backup cloud-row">
      <ActionIcon name="cloud" class="mount-icon" />
      <span class="name">{{ streaming ? 'Reading from ' : 'Restored from ' }}{{ data.mount.provider === 'r2' ? 'Cloudflare R2' : 'Baidu Netdisk' }}
        <small>{{ data.setup.importing ? 'Downloading to this PC' : streaming ? 'Metadata on this PC · Download anytime' : 'Files on this PC · Uploads off' }}</small>
      </span>
      <ActionIcon name="next" />
    </NuxtLink>
    <div v-else class="cloud-card">
      <div class="backup">
        <label class="cloud-row">
          <svg aria-hidden="true" class="cloud-logo" viewBox="0 0 44 36" fill="none">
            <path d="M10 29a7.5 7.5 0 0 1-1-14.94A12.4 12.4 0 0 1 33.1 16H34a6.5 6.5 0 0 1 0 13Z" fill="#f79345"/>
            <path d="M4 25h24l3-7-5 7H4Z" fill="#ffe0b7"/>
            <path d="M31 16a8.5 8.5 0 0 1 10 9h-9l-2.5 4h-6Z" fill="#ffbd69"/>
            <path d="m14 19 5-5 5 5m-5-5v10" stroke="#492431" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
          <span class="name">
            Cloudflare R2
            <small v-if="r2.bucket"><ActionIcon name="lock" /> {{ r2.bucket }}</small>
            <small v-else>Configure on the host</small>
          </span>
          <NuxtLink v-if="!data.setup.r2" class="test-link" to="/cloud-backup?provider=r2">Set up <ActionIcon name="next" /></NuxtLink>
          <span v-else class="state" :class="{ good: r2.enabled && !r2.error }">{{ syncLabel }}</span>
          <input v-if="data.setup.r2" type="checkbox" role="switch" aria-label="Sync downloads to Cloudflare R2" :checked="r2.enabled"
            :disabled="!r2.bucket || busy" @change="change('r2Enabled', $event)" />
        </label>
        <div v-if="r2.bucket && data.setup.r2" class="r2-detail">
          <R2BucketUsage :key="r2.bucket" :bucket="r2.bucket" />
          <div v-if="r2.total" class="meter">
            <div><span>Local backup progress · {{ storage(r2.readyBytes) }} of {{ storage(r2.totalBytes) }}</span><strong>{{ percent }}%</strong></div>
            <progress aria-label="R2 backup progress" :max="r2.totalBytes || r2.total" :value="r2.totalBytes ? r2.readyBytes : r2.ready" />
            <div><span>{{ number(r2.ready) }} of {{ number(r2.total) }} files</span>
              <span v-if="r2.failed" class="warn">{{ number(r2.failed) }} to retry</span>
              <span v-else-if="r2.running && r2.bytesPerSecond">{{ storage(r2.bytesPerSecond) }}/s</span>
              <ClientOnly v-else-if="r2.finished"><time :datetime="new Date(r2.finished).toISOString()">Last sync {{ new Date(r2.finished).toLocaleTimeString([], { hour:'2-digit', minute:'2-digit' }) }}</time></ClientOnly>
            </div>
          </div>
          <div v-else-if="r2.running && r2.phase !== 'deleting'" class="scan"><LoadingSkeleton variant="line" label="Checking downloads" /></div>
          <div v-if="(r2.running && r2.phase !== 'deleting') || (r2.enabled && !r2.running)" class="cloud-note">
            <span v-if="r2.running" class="transfer"><ActionIcon name="retry" class="turning" />
              {{ !r2.enabled ? 'Finishing current uploads' : r2.phase === 'scanning' ? 'Checking downloads' : number(r2.sent) + ' uploaded this run' }}
            </span>
            <button v-if="r2.enabled && !r2.running" type="button" class="sync" :disabled="busy || !r2.next" @click="save({ syncNow: true })">
              <ActionIcon name="retry" />
              {{ r2.error ? 'Retry' : r2.next ? 'Sync now' : 'Queued' }}
            </button>
          </div>
        </div>
        <p v-if="r2.error" class="warn" role="alert">{{ messages[r2.error] || 'Check the host and retry.' }}</p>
      </div>

      <div class="backup">
        <label class="cloud-row">
          <svg aria-hidden="true" class="cloud-logo" viewBox="0 0 44 36" fill="none" stroke-width="5.3" stroke-linecap="round">
            <path d="M24 28H13a9 9 0 1 1 5-16.4l12 8.2" stroke="#5ab4ff" />
            <path d="m18 12 6-4.2a9.2 9.2 0 0 1 13.7 11.7" stroke="#ff8376" />
            <path d="M35.5 22.5A9.2 9.2 0 0 1 24 28l-11-7.5" stroke="#757aff" />
          </svg>
          <span class="name">Baidu Netdisk<small>Daily at 2 AM · Host time</small></span>
          <NuxtLink v-if="!data.setup.baidu" class="test-link" to="/cloud-backup?provider=baidu">Set up <ActionIcon name="next" /></NuxtLink>
          <span v-else class="state" :class="{ good: !data.paused }">{{ data.paused ? 'Paused' : data.running ? 'Syncing' : 'On' }}</span>
          <input v-if="data.setup.baidu" type="checkbox" role="switch" aria-label="Sync downloads to Baidu Netdisk" :checked="!data.paused" :disabled="busy" @change="change('paused', $event)" />
        </label>
        <div v-if="data.initialPending && data.totalFiles" class="meter">
          <div><span>Initial backup</span><span>{{ number(data.checkedFiles) }} of {{ number(data.totalFiles) }} files</span></div>
          <progress aria-label="Baidu backup progress" :max="data.totalFiles" :value="data.checkedFiles" />
        </div>
        <p v-if="data.paused && data.running" class="muted">Current uploads will finish.</p>
        <p v-if="data.message" class="muted">Last run · {{ data.day }} · {{ data.message }}</p>
      </div>
    </div>
    <NuxtLink v-if="data?.setup?.issue" class="warn test-link" to="/cloud-backup">Review backup issue <ActionIcon name="next" /></NuxtLink>
  </section>

  <section id="cdn" aria-labelledby="delivery-title" class="cloud-section">
    <div class="delivery-title">
      <h2 id="delivery-title">CDN</h2>
      <NuxtLink to="/speedtest" class="test-link"><ActionIcon name="speed" /> Test read speed</NuxtLink>
    </div>
    <div v-if="data" class="cloud-card delivery">
      <label class="cloud-row">
        <span class="name">Read from the cloud<small>{{ data.cdn ? provider : 'Local files' }}</small></span>
        <input type="checkbox" role="switch" aria-label="Use CDN for reading" :checked="data.cdn" :disabled="busy || streaming" @change="change('cdn', $event)" />
      </label>
      <div class="providers" role="group" aria-label="CDN provider">
        <button v-for="p in (['r2', 'baidu'] as const)" :key="p" type="button" :aria-pressed="data.provider === p" :disabled="busy || streaming || (p === 'r2' && !canUseR2)"
          @click="data.provider !== p && save({ provider: p })">
          <ActionIcon v-if="data.provider === p" name="check" />
          {{ p === 'r2' ? 'Cloudflare R2' : 'Baidu Netdisk' }}
        </button>
      </div>
      <p class="muted" v-if="streaming">CDN stays on while your library is in the cloud. <NuxtLink class="text-[var(--accent)]" to="/cloud-backup">Download to this PC</NuxtLink></p>
      <p class="muted" v-else-if="data.provider === 'r2'">Private links open synced files directly. Unsynced files load from the host.</p>
      <p class="muted" v-else>With Baidu backup on, missing files upload when opened.</p>
    </div>
    <div v-else-if="!error" class="cloud-card cdn-skeleton"><LoadingSkeleton variant="settings" :count="2" label="Loading delivery settings" /></div>
    <p v-if="message" class="warn" role="alert">{{ message }}</p>
  </section>
</template>

<style scoped>
.cloud-section { margin:22px 0; scroll-margin-top:76px; }
.cloud-section h2 { font-size:1.1rem; letter-spacing:-.025em; font-weight:700; margin:0 0 9px; }
.delivery-title { display:flex; align-items:center; justify-content:space-between; gap:12px; margin-top:-9px; }
.delivery-title h2 { margin-bottom:0; }
.test-link { display:flex; align-items:center; gap:6px; min-height:44px; color:var(--accent); font-size:.82rem; font-weight:550; }
.test-link :deep(svg) { width:17px; height:17px; }
.cloud-card { border:1px solid var(--line); background:var(--panel); border-radius:16px; overflow:hidden; }
.backup, .delivery { padding:11px 14px; }
.backup + .backup { border-top:1px solid var(--line); }
.cloud-row, .cloud-note, .meter > div, .trouble { display:flex; align-items:center; gap:10px; justify-content:space-between; }
.cloud-row { cursor:pointer; min-height:44px; }
.mount-icon { width:24px; height:24px; color:var(--accent); }
.cloud-logo { width:38px; flex:none; }
.name { min-width:0; flex:1; font-size:.92rem; line-height:1.35; font-weight:590; }
.name small, .muted, .cloud-note, .foot, .meter, .warn, .state { color:var(--muted); font-size:.77rem; line-height:1.4; font-weight:430; overflow-wrap:anywhere; }
.name small { display:flex; gap:4px; align-items:center; margin-top:2px; }
.name small :deep(svg) { width:12px; height:12px; flex:none; }
.cloud-row input { margin:0; flex:none; }
.state { font-weight:550; font-size:.72rem; }
.good { color:#9bdccd; }
.warn { color:#ffc1ab; margin-top:6px; }
.foot { margin:7px 4px 0; }
.muted { margin:8px 0 1px; }
.meter { margin:11px 0 4px; font-variant-numeric:tabular-nums; }
.meter > div:first-child { color:var(--text); font-weight:530; }
.meter strong { color:var(--accent); }
.meter .warn { margin:0; }
progress { display:block; width:100%; height:6px; border:none; border-radius:4px; appearance:none; margin:6px 0; background:#ffffff16; overflow:hidden; }
progress::-webkit-progress-bar { background:transparent; }
progress::-webkit-progress-value { background:linear-gradient(90deg,#f3987d,#ffce93); border-radius:4px; }
progress::-moz-progress-bar { background:var(--accent); }
.cloud-note { min-height:38px; margin-bottom:-4px; gap:6px; }
.cloud-note > span { flex:1; min-width:0; }
button { color:var(--accent); font-size:.8rem; font-weight:600; min-height:40px; }
.transfer { display:inline-flex; align-items:center; gap:6px; }
.transfer :deep(svg) { width:15px; height:15px; color:var(--accent); }
.sync, .providers button { display:inline-flex; align-items:center; justify-content:center; gap:5px; white-space:nowrap; }
.sync:disabled { color:var(--muted); opacity:1; }
.sync :deep(svg), .providers :deep(svg) { width:16px; height:16px; }
.providers { display:grid; grid-template-columns:1fr 1fr; gap:3px; border-radius:13px; padding:3px; background:var(--bg); margin-top:10px; }
.providers button { min-width:0; border-radius:10px; color:var(--muted); }
.providers button[aria-pressed=true] { background:var(--accent-soft); color:var(--accent); box-shadow:inset 0 0 0 1px #ffab8928; }
.trouble { padding:10px 14px; }
.cloud-skeleton { min-height:250px; padding:8px; }
.scan { height:57px; display:grid; align-items:center; }
.cdn-skeleton { min-height:167px; padding:8px; }
@media(max-width:375px) {
  .backup, .delivery { padding-inline:11px; }
  .cloud-row { gap:7px; }
  .cloud-logo { width:29px; }
  .providers button { font-size:.75rem; gap:3px; }
}
@media(max-width:345px) {
  .state { display:none; }
  .providers :deep(svg) { display:none; }
}
@media(prefers-reduced-motion:no-preference) {
  .turning { animation:cloud-rotate 2.5s linear infinite; }
  @keyframes cloud-rotate { to { transform:rotate(360deg); } }
}
</style>
