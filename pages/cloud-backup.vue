<script setup lang="ts">
import { computed, ref, watch } from 'vue'
useHead({ title: 'Cloud backups — Inkrail' })
type Provider = 'baidu' | 'r2'
type Action = 'inspect' | 'stream' | 'download' | 'initialize' | 'sync' | 'pause'
const route = useRoute()
const { data: cloud, refresh: refreshCloud, error: settingsError } = useCloudSettings()
const { data, status, refresh, error } = useFetch('/api/settings/cloud/setup', { server: false })
const cache = useState<Record<string, unknown>>('library-pages-v2')
const provider = ref<Provider>(route.query.provider === 'baidu' ? 'baidu' : 'r2')
const choice = ref<'stream' | 'download'>('stream')
const pending = ref<Action | ''>('')
const issue = ref('')
const names = { r2: 'Cloudflare R2', baidu: 'Baidu Netdisk' }
const current = computed(() => data.value?.[provider.value])
const scan = computed(() => current.value?.preview)
const summary = computed(() => scan.value?.summary)
const job = computed(() => current.value?.job)
const mount = computed(() => data.value?.mount)
const owner = computed(() => current.value?.writer || cloud.value?.setup[provider.value])
const enabled = computed(() => provider.value === 'r2' ? cloud.value?.r2.enabled : cloud.value?.paused === false)
const syncing = computed(() => provider.value === 'r2' ? cloud.value?.r2.running || (enabled.value && !cloud.value?.r2.next)
  : cloud.value?.running || (enabled.value && cloud.value?.initialPending && !cloud.value.message))
const busy = computed(() => !!pending.value || !!job.value?.running || syncing.value)
const copying = computed(() => job.value?.action === 'download' && mount.value?.mode === 'stream')
const connecting = computed(() => provider.value === 'r2' && !cloud.value?.r2.configured)
const clean = computed(() => data.value?.local.empty && !cloud.value?.r2.enabled && cloud.value?.paused && !data.value?.r2.writer && !data.value?.baidu.writer)
const enough = computed(() => data.value?.freeBytes == null || !summary.value || data.value.freeBytes >= summary.value.bytes)
const reason = computed(() => issue.value || (job.value?.phase === 'failed' || job.value?.issue === 'interrupted' ? job.value.issue : ''))
const messages: Record<string, string> = {
  credentials: 'Check your sign-in and read access on the PC running Inkrail.',
  missing: 'A backup file is missing. Run a sync on the original PC and check again.',
  invalid: 'This backup is damaged or needs a newer version of Inkrail.',
  integrity: 'A file failed verification. The original backup is unchanged.',
  changed: 'The backup has changed. Check it again before continuing.',
  incomplete: 'Some downloads still need to sync on the original PC. Sync them and try again.',
  setup: 'Check this account for backups before continuing.',
  local: 'Check storage and file permissions on the PC running Inkrail.',
  space: 'This PC needs more free space. You can keep reading from the cloud.',
  interrupted: 'Setup was interrupted. You can retry safely.',
  conflict: 'Existing files or a library on this PC prevent this restore. Inkrail won’t overwrite them.',
  remote: 'Another PC manages this backup. Its index was left unchanged.',
  busy: 'Another backup task is running. Try again when it finishes.',
  unavailable: 'Couldn’t reach cloud storage. Check your connection and try again.'
}
const fmt = (n: number) => n.toLocaleString('en-US')
const details = computed(() => {
  const s = summary.value
  if (!s) return ''
  return ([[s.pages, 'page'], [s.chapters, 'chapter'], [s.translations, 'translation']] as const)
    .filter(([n]) => n > 0).map(([n,label]) => fmt(n) + ' ' + label + (n === 1 ? '' : 's')).join(' · ')
})
const size = (n: number) => n >= 1e12 ? (n / 1e12).toFixed(2) + ' TB' : n >= 1e9 ? (n / 1e9).toFixed(2) + ' GB' : n >= 1e6 ? (n / 1e6).toFixed(1) + ' MB' : n >= 1e3 ? Math.ceil(n / 1e3) + ' KB' : n + ' B'
const date = (at: number) => new Date(at).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
const headline = computed(() => {
  if (mount.value) return mount.value.mode === 'local' ? 'Saved on this PC' : 'Ready to read'
  if (job.value?.running || pending.value) {
    const action = pending.value || job.value?.action
    if (action === 'stream' || action === 'download') return 'Restoring your shelves'
    if (action === 'publish') return 'Saving library details'
    if (action === 'initialize') return 'Starting your backup'
    if (action === 'inspect') return 'Checking for backups'
  }
  if (connecting.value) return 'Connect Cloudflare R2'
  if (provider.value === 'baidu' && !owner.value && !scan.value) return 'Connect Baidu Netdisk'
  if (owner.value) return enabled.value ? 'Backing up from this PC' : 'Backups paused'
  if (scan.value?.kind === 'index') return 'Library found'
  if (scan.value?.kind === 'legacy') return 'Downloads found'
  if (scan.value?.kind === 'empty') return 'No backup found'
  return 'Find your library'
})
const subheading = computed(() => {
  if (mount.value) return mount.value.mode === 'local' ? 'All files verified. This PC now reads locally.' : 'Your shelves are here. Books open directly from ' + names[provider.value] + '.'
  if ((job.value?.running && ['stream','download'].includes(job.value.action)) || ['stream','download'].includes(pending.value)) return 'Syncing title details, chapter lists and file locations first.'
  if (connecting.value) return 'Find or start a backup in a private bucket.'
  if (summary.value) return 'Backup from ' + date(summary.value.savedAt)
  if (owner.value) return 'Books and library details sync together.'
  if (scan.value?.kind === 'legacy') return 'This backup is missing its library index.'
  if (scan.value?.kind === 'empty') return 'This location is ready for a new backup.'
  return 'Inkrail checks for existing data before it uploads anything.'
})
const step = computed(() => mount.value ? 3 : scan.value || owner.value ? 2 : 1)
const progress = computed(() => {
  const j = job.value
  if (j?.running && j.action === 'publish') return j.phase === 'saving' ? 'Verifying the library index…' : 'Indexing files… ' + (j.done ? fmt(j.done) : '')
  if (syncing.value && provider.value === 'r2' && !cloud.value?.r2.running) return 'Waiting for the next scan…'
  if (syncing.value && provider.value === 'r2' && !cloud.value?.r2.total) return 'Checking your library…'
  if (syncing.value && provider.value === 'r2') return 'Syncing files · ' + fmt(cloud.value?.r2.ready || 0) + ' of ' + fmt(cloud.value?.r2.total || 0)
  if (syncing.value) return 'Syncing downloads…'
  return ''
})

watch(mount, (next, previous) => {
  if (!next) return
  provider.value = next.provider
  if (previous?.mode !== next.mode) {
    cache.value = {}
    void refreshCloud()
  }
}, { immediate: true })
watch(provider, () => { choice.value = 'stream'; issue.value = '' })
let last = 0
async function reload() {
  last = Date.now()
  await Promise.all([refresh(), refreshCloud()])
}
useVisiblePolling(async () => {
  if (pending.value || status.value === 'pending') return
  if (busy.value || Date.now() - last > 12000) await reload()
}, 1100)
async function act(action: Action) {
  if (pending.value) return
  issue.value = ''
  pending.value = action
  try {
    await $fetch('/api/settings/cloud/setup', {
      method: 'POST', retry: 0, body: { provider: provider.value, action, revision: mount.value?.revision || scan.value?.revision }
    })
    await reload()
  } catch (e: any) {
    issue.value = e.data?.data?.code || 'unavailable'
    await reload()
  } finally { pending.value = '' }
}
async function connected() { await refreshCloud(); await act('inspect') }
</script>

<template>
  <div class="backup-page">
    <NuxtLink class="back" to="/settings#cloud-backups"><ActionIcon name="back" /> Settings</NuxtLink>
    <div class="title">
      <h1>Cloud backups</h1>
      <NuxtLink class="help" to="/docs/hosting#cloud-backups-and-cdn" aria-label="Backup guide"><ActionIcon name="info" /></NuxtLink>
    </div>
    <section v-if="(error && !data) || (settingsError && !cloud)" class="panel" role="alert">
      <p>Couldn’t load cloud settings.</p><button class="btn btn-quiet" @click="reload">Retry</button>
    </section>
    <div v-else-if="!data || !cloud" class="loading" aria-busy="true">
      <LoadingSkeleton variant="strip" label="Loading providers" /><LoadingSkeleton variant="settings" :count="3" label="Loading setup" />
    </div>
    <template v-else>
      <div v-if="!mount" class="providers" role="group" aria-label="Backup provider">
        <button v-for="p in (['r2','baidu'] as const)" :key="p" :aria-pressed="provider === p" :disabled="!!pending || !!job?.running" @click="provider = p">
          <svg v-if="p === 'r2'" viewBox="0 0 44 36" fill="none" aria-hidden="true">
            <path d="M10 29a7.5 7.5 0 0 1-1-14.94A12.4 12.4 0 0 1 33.1 16H34a6.5 6.5 0 0 1 0 13Z" fill="#f79345"/>
            <path d="M4 25h24l3-7-5 7H4Z" fill="#ffe0b7"/><path d="M31 16a8.5 8.5 0 0 1 10 9h-9l-2.5 4h-6Z" fill="#ffbd69"/>
          </svg>
          <svg v-else viewBox="0 0 44 36" fill="none" stroke-width="5.3" stroke-linecap="round" aria-hidden="true">
            <path d="M24 28H13a9 9 0 1 1 5-16.4l12 8.2" stroke="#5ab4ff" /><path d="m18 12 6-4.2a9.2 9.2 0 0 1 13.7 11.7" stroke="#ff8376" /><path d="M35.5 22.5A9.2 9.2 0 0 1 24 28l-11-7.5" stroke="#757aff" />
          </svg>
          {{ names[p] }}
        </button>
      </div>
      <ol v-if="!owner || mount" class="steps" aria-label="Setup progress">
        <li v-for="(label,i) in ['Connect','Review','Read']" :key="label" :class="{ reached: i < step }" :aria-current="i+1 === step ? 'step' : undefined">
          <span><ActionIcon v-if="i+1 < step || mount" name="check" /><template v-else>{{ i+1 }}</template></span>{{ label }}
        </li>
      </ol>
      <div class="panel" :class="{ compact: connecting && data.canConnectR2 }">
        <div class="intro" aria-live="polite">
          <BackupArt class="art" :busy="!!busy" :ready="!!summary || !!mount" />
          <div>
            <div class="backup-location"><ActionIcon name="lock" /><span>{{ mount ? names[provider] : provider === 'r2' && cloud.r2.bucket ? cloud.r2.bucket : 'Private storage' }}</span></div>
            <h2>{{ headline }}</h2>
            <p>{{ subheading }}</p>
          </div>
        </div>
        <R2BucketUsage v-if="provider === 'r2' && cloud.r2.bucket" :key="cloud.r2.bucket" :bucket="cloud.r2.bucket" />
        <R2RecentlyDeleted v-if="provider === 'r2' && cloud.r2.bucket" :key="'deleted-' + cloud.r2.bucket" />
        <dl v-if="summary" class="totals">
          <div><dt>{{ summary.shelves === 1 ? 'Shelf' : 'Shelves' }}</dt><dd>{{ fmt(summary.shelves) }}</dd></div>
          <div><dt>{{ summary.titles === 1 ? 'Title' : 'Titles' }}</dt><dd>{{ fmt(summary.titles) }}</dd></div>
          <div><dt>Downloads</dt><dd>{{ size(summary.bytes) }}</dd></div>
        </dl>
        <p v-if="details" class="counts">{{ details }}</p>
        <p v-if="reason" class="error" role="alert">{{ messages[reason] || messages.unavailable }}</p>
        <div v-if="mount" class="section">
          <a href="/library" class="btn btn-primary"><ActionIcon name="library" /> Open library</a>
          <template v-if="mount.mode === 'stream'">
            <div class="row"><h3>Local copy</h3><span v-if="data.freeBytes != null">{{ size(data.freeBytes) }} free</span></div>
            <template v-if="copying && job && job.total">
              <progress aria-label="Local download progress" :value="job.bytes" :max="job.totalBytes || 1" />
              <div class="row detail"><span>{{ fmt(job.done) }} of {{ fmt(job.total) }} files</span><span>{{ size(job.bytes) }} / {{ size(job.totalBytes) }}</span></div>
            </template>
            <p v-if="copying && job?.running">You can read or close this page while the PC downloads and verifies each file.</p>
            <p v-else-if="copying">The download stopped. Verified files will be reused when you resume.</p>
            <p v-else>Download all books for local reading. The CDN stays on until every file is verified.</p>
            <button v-if="copying && job?.running" class="btn btn-quiet" :disabled="!!pending || job.phase !== 'downloading'" @click="act('pause')">{{ job.phase === 'stopping' ? 'Pausing…' : 'Pause download' }}</button>
            <button v-else class="btn btn-quiet" :disabled="!!busy || (!enough && !copying)" @click="act('download')"><ActionIcon name="download" /> {{ copying ? 'Resume download' : 'Download to this PC' }}</button>
            <p v-if="!enough && !copying">There isn’t enough free space for the entire backup.</p>
          </template>
        </div>
        <div v-else-if="connecting" class="section">
          <R2Connection v-if="data.canConnectR2" @connected="connected" />
          <template v-else>
            <h3>Connect on the host</h3>
            <p v-if="data.windows">On the PC running Inkrail, open Inkrail through <strong>localhost</strong> and come back to this page to enter your R2 keys.</p>
            <p v-else>Set the R2 endpoint, bucket and S3 keys in the host environment, then restart Inkrail.</p>
            <NuxtLink to="/docs/hosting#cloudflare-r2" class="inline">View setup instructions <ActionIcon name="next" /></NuxtLink>
            <button class="btn btn-quiet" @click="reload"><ActionIcon name="retry" /> Check connection</button>
          </template>
        </div>
        <div v-else-if="owner" class="section">
          <p v-if="progress" role="status" class="pulse">{{ progress }}</p>
          <p v-else-if="summary">To restore elsewhere, open Cloud backups on a new Inkrail installation and connect this same {{ provider === 'r2' ? 'bucket' : 'account' }}.</p>
          <p v-else>Sync your downloads to add the library index needed to restore on another PC.</p>
          <button v-if="enabled" class="btn btn-primary" :disabled="!!busy" @click="act('sync')"><ActionIcon name="retry" /> {{ busy ? 'Syncing…' : 'Sync now' }}</button>
          <NuxtLink v-else class="btn btn-primary" to="/settings#cloud-backups">Manage backup schedule</NuxtLink>
          <button class="inline" :disabled="!!busy" @click="act('inspect')">Check cloud copy <ActionIcon name="next" /></button>
        </div>
        <div v-else-if="busy" class="section working" role="status">
          <progress aria-label="Checking backup" />
          <p>{{ job?.action === 'inspect' || pending === 'inspect' ? 'Looking for an Inkrail index…' : 'You can leave this page. Setup runs on the host.' }}</p>
        </div>
        <div v-else-if="provider === 'baidu' && data.canConnectBaidu && !scan" class="section">
          <BaiduConnection @connected="connected" />
        </div>
        <div v-else-if="!scan" class="section">
          <p v-if="provider === 'baidu'">For first-time sign-in, open this page on the Inkrail PC through <strong>localhost</strong> and scan the code with Baidu Netdisk. If already connected, check for backups here.</p>
          <p v-else>Use the bucket from your original PC to bring back your shelves. An empty bucket can start a new backup.</p>
          <button class="btn btn-primary" @click="act('inspect')"><ActionIcon name="search" /> Check for backups</button>
        </div>
        <div v-else-if="scan.kind === 'empty'" class="section">
          <p>{{ data.local.titles ? 'Back up ' + fmt(data.local.titles) + (data.local.titles === 1 ? ' title' : ' titles') : 'Back up new titles' }}, including private shelves, translations and downloaded files. {{ provider === 'r2' ? 'Syncs every 10 minutes. Storage and request charges may apply.' : 'Syncs daily at 2 AM on this PC.' }}</p>
          <button class="btn btn-primary" @click="act('initialize')"><ActionIcon name="cloud" /> Start backup</button>
        </div>
        <div v-else-if="scan.kind === 'legacy' || !summary?.titles" class="section">
          <p>Open the updated Inkrail on the original PC and choose <strong>Sync now</strong>. Then check again here. Existing files stay in the cloud.</p>
        </div>
        <div v-else-if="!clean" class="section">
          <h3>Your current library is safe</h3>
          <p>Restore on a fresh Inkrail installation with no existing shelves, titles or backups. This PC already has a library or an active backup.</p>
          <NuxtLink class="btn btn-quiet" to="/library">Go to library</NuxtLink>
        </div>
        <div v-else class="section">
          <fieldset>
            <legend>How do you want to read?</legend>
            <label v-for="mode in (['stream','download'] as const)" :key="mode" :class="{ chosen: choice === mode, disabled: mode === 'download' && !enough }">
              <input v-model="choice" type="radio" name="mode" :value="mode" :disabled="mode === 'download' && !enough" />
              <ActionIcon :name="mode === 'stream' ? 'cloud' : 'download'" />
              <span v-if="mode === 'stream'"><strong>Read from CDN</strong><small>Sync library details now. Load books as you read.</small></span>
              <span v-else><strong>Download to this PC</strong><small>{{ enough ? 'Read while ' + size(summary.bytes) + ' downloads in the background.' : size(summary.bytes) + ' needed · ' + size(data.freeBytes || 0) + ' free' }}</small></span>
              <i><ActionIcon v-if="choice === mode" name="check" /></i>
            </label>
          </fieldset>
          <button class="btn btn-primary" :disabled="choice === 'download' && !enough" @click="act(choice)">
            <ActionIcon name="restore" /> {{ choice === 'stream' ? 'Restore library' : 'Restore and download' }}
          </button>
        </div>
        <button v-if="scan && !owner && !mount && !busy && !connecting" class="inline" @click="act('inspect')"><ActionIcon name="retry" /> Check again</button>
      </div>
      <p v-if="mount" class="note"><ActionIcon name="lock" /> This PC won’t upload changes to the original backup.</p>
      <p v-else-if="!owner" class="note"><ActionIcon name="lock" /> {{ scan?.kind === 'index' ? 'Restoring leaves the original backup unchanged.' : 'Logins, keys and reading history stay on this PC.' }}</p>
      <a v-if="provider === 'baidu'" class="inline watch" href="/watch/baidu-setup.mp4"><ActionIcon name="play" /> Watch Baidu setup · 44 sec</a>
      <a v-else class="inline watch" href="/watch/cloud-setup.mp4"><ActionIcon name="play" /> Watch setup · 38 sec</a>
    </template>
  </div>
</template>

<style scoped>
.backup-page { max-width:596px; margin-inline:auto; padding:5px 16px 36px; }
h1 { font:710 clamp(1.65rem,7.4vw,2rem)/1.12 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif; letter-spacing:-.045em; }
h2 { font-size:1.15rem; line-height:1.16; font-weight:680; letter-spacing:-.028em; }
h3, legend { font-size:.98rem; font-weight:640; letter-spacing:-.014em; }
.back, .help, .inline, .note, .providers button, .backup-location { display:inline-flex; align-items:center; justify-content:center; gap:6px; }
.back, .inline, .help { color:var(--accent); min-height:44px; font-weight:560; font-size:.87rem; }
.inline { width:100%; font-size:.83rem; }
.watch { margin-top:5px; }
.panel > .inline { margin-bottom:-8px; }
.help { width:44px; margin-right:-9px; }
.help :deep(svg) { width:21px; height:21px; }
.back :deep(svg), .inline :deep(svg) { width:16px; height:16px; }
.title, .row { display:flex; align-items:center; justify-content:space-between; gap:8px; }
.title { margin:-3px 0 12px; }
.loading { display:grid; gap:16px; min-height:300px; }
.providers { display:grid; grid-template-columns:1fr 1fr; gap:3px; padding:4px; border-radius:16px; background:var(--panel); margin-bottom:14px; }
.providers button { min-width:0; font-size:.88rem; font-weight:590; color:var(--muted); border-radius:12px; min-height:42px; }
.providers svg { width:25px; flex:none; }
.providers [aria-pressed=true] { color:var(--accent); background:var(--accent-soft); box-shadow:inset 0 0 0 1px #ffab8933; }
.steps { display:flex; margin:16px 6px; font-size:.78rem; font-weight:570; color:var(--muted); }
.steps li { display:flex; align-items:center; gap:6px; }
.steps li + li { flex:1; }
.steps li + li::before { content:''; height:1px; flex:1; background:var(--line); margin-inline:9px 3px; }
.steps span { width:21px; height:21px; display:grid; place-items:center; background:var(--panel-soft); border-radius:50%; font-size:.7rem; }
.steps .reached { color:var(--accent); }
.steps .reached span { background:var(--accent-soft); }
.steps .reached:not([aria-current]) { color:#9ce0cc; }
.steps .reached:not([aria-current]) span { background:#98e7d01f; }
.steps :deep(svg), i :deep(svg) { width:14px; height:14px; stroke-width:2.6; }
.panel { border:1px solid var(--line); border-radius:20px; background:radial-gradient(205px 157px at 48px 50px,#af8bff17,transparent),var(--panel); padding:16px; }
.intro { display:flex; align-items:center; gap:13px; min-height:94px; }
.intro div { min-width:0; }
.compact .intro { min-height:76px; }
.compact .art { width:78px; }
.compact .section { margin-top:12px; }
.art { width:clamp(84px,23vw,114px); flex:none; }
.backup-location { color:#abdccd; font-size:.78rem; font-weight:530; max-width:100%; margin-bottom:5px; }
.backup-location span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.backup-location :deep(svg), .note :deep(svg) { width:14px; height:14px; flex:none; }
p, .row span, small { color:var(--muted); font-size:.855rem; line-height:1.48; text-wrap:pretty; }
strong { color:var(--text); font-weight:610; }
.intro p { margin-top:5px; font-size:.8rem; line-height:1.38; }
.totals { display:grid; grid-template-columns:.85fr .88fr 1.27fr; padding-block:12px; margin-top:14px; border-block:1px solid var(--line); }
.totals div { display:flex; flex-direction:column-reverse; gap:3px; text-align:center; min-width:0; }
.totals div + div { border-left:1px solid var(--line); }
dt, .row span, .counts { font-size:.74rem; color:var(--muted); font-variant-numeric:tabular-nums; }
dd { font-variant-numeric:tabular-nums; font-weight:650; letter-spacing:-.02em; line-height:1.2; font-size:1.08rem; }
.counts { text-align:center; margin-top:8px; text-wrap:balance; }
.section { margin-top:16px; display:grid; gap:12px; }
.section .row { margin-top:6px; }
.section .detail { margin-top:-6px; }
.panel .btn { min-height:46px; border-radius:14px; width:100%; font-size:.91rem; }
.section .inline { margin-block:-6px; }
fieldset { min-width:0; padding:0; border:0; }
fieldset label { display:flex; align-items:center; gap:12px; border-radius:14px; padding:12px; border:1px solid var(--line); background:var(--bg); margin-top:9px; position:relative; cursor:pointer; }
label input { position:absolute; width:1px; height:1px; opacity:0; }
label:has(input:focus-visible) { outline:3px solid var(--accent); outline-offset:3px; }
label > :deep(svg) { width:24px; height:24px; color:var(--muted); flex:none; }
label span { flex:1; line-height:1.2; font-size:.9rem; }
small { display:block; margin-top:3px; line-height:1.35; font-size:.78rem; }
label i { width:19px; height:19px; border:1px solid #747285; border-radius:50%; flex:none; display:grid; place-items:center; }
label.chosen { border-color:var(--accent); background:var(--accent-soft); }
.chosen i { background:var(--accent); border-color:var(--accent); color:var(--bg); }
.chosen strong, .chosen > :deep(svg) { color:var(--accent); }
.disabled { opacity:.6; cursor:default; }
.error { border-radius:12px; padding:9px 12px; background:#fa996d13; color:#ffc2ab; margin-top:14px; }
.note { width:100%; font-size:.76rem; margin-top:12px; text-align:center; text-wrap:balance; }
progress { appearance:none; width:100%; border:0; height:6px; border-radius:6px; background:var(--bg); overflow:hidden; }
progress::-webkit-progress-bar { background:transparent; }
progress::-webkit-progress-value { background:var(--accent); border-radius:6px; }
progress::-moz-progress-bar { background:var(--accent); }
progress:indeterminate { background:linear-gradient(90deg,var(--bg) 25%,var(--accent) 50%,var(--bg) 75%) 0 0 / 200% 100%; }
.pulse { color:var(--accent); }
@media (prefers-reduced-motion:no-preference) {
  progress:indeterminate { animation:check 1.3s linear infinite; }
  @keyframes check { to { background-position:-200% 0; } }
  fieldset label { transition:background .15s,border-color .15s; }
}
@media(max-width:600px) {
  .steps { margin:12px 6px; }
  .panel { padding:14px; }
  .providers { margin-bottom:8px; }
  .totals { margin-top:10px; }
}
@media(max-width:375px) {
  .backup-page { padding-inline:12px; }
  .panel { padding:12px; }
  .steps { margin-inline:2px; font-size:.71rem; }
  .intro, fieldset label { gap:8px; }
  .art { width:76px; }
  .providers button { font-size:.79rem; }
  .providers svg { width:22px; }
  dd { font-size:.95rem; }
}
</style>
