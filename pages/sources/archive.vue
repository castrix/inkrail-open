<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { archiveGroup, type ArchiveCollection } from '~/shared/utils/archive-collection'
import { archiveLinkInfo, canonicalArchiveUrl } from '~/shared/utils/archive-links'
import type { ArchiveSocialSignIn } from '~/shared/utils/archive-social-sign-in'

useHead({ title: 'Archive Collection — Inkrail', meta: [{ name: 'referrer', content: 'no-referrer' }] })
const route = useRoute()
const router = useRouter()
const history = ref<{ showAll: () => void }>()
const url = ref('')
const urlInput = ref<HTMLInputElement>()
const offlineOnly = ref(false)
const busy = ref(false)
const resuming = ref('')
const problem = ref('')
const notice = ref('')
const locked = ref(false)
const settings = ref<ArchiveSocialSignIn>()
const login = (cookies = false) => ({ path: '/login', query: { returnTo: '/sources/archive' + (cookies ? '?settings=cookies' : '') } })
const { data, error, status, refresh } = useFetch<ArchiveCollection>('/api/archives', {
  query: { view: 'collection' }, server: false, retry: 0, deep: false
})
const collection = shallowRef<ArchiveCollection>()
const owner = computed(() => collection.value?.owner === true && !locked.value)
const pending = computed(() => status.value === 'pending')
const libraryCache = useState('library-pages-v2', () => ({}))
let checked = 0
watch(data, (value: ArchiveCollection | null | undefined) => {
  if (!value) return
  const before = collection.value
  collection.value = value
  checked = Date.now()
  const saved = (list: ArchiveCollection) => list.jobs.filter(job => archiveGroup(job.status) === 'saved').map(job => job.id).join(',')
  if (before && saved(before) !== saved(value)) libraryCache.value = {}
  if (owner.value && route.query.settings === 'cookies' && !settings.value) settings.value = 'x'
}, { immediate: true })
useVisiblePolling(() => {
  if (pending.value || settings.value || busy.value || resuming.value || error.value) return
  const active = collection.value?.jobs.some(job => ['PENDING', 'RUNNING', 'CANCEL_REQUESTED'].includes(job.status))
  if (active || Date.now() - checked >= 30000) return refresh()
}, 2500)

function openSettings(site?: ArchiveSocialSignIn) {
  settings.value = site || archiveLinkInfo(url.value.trim()).site || 'x'
}
function closeSettings() {
  settings.value = undefined
  if (route.query.settings === 'cookies') void router.replace({ path: route.path, query: { ...route.query, settings: undefined } })
}
function ownerRequired() {
  locked.value = true
  settings.value = undefined
  notice.value = 'Sign in as the owner to continue.'
}
function clearLink() {
  url.value = problem.value = ''
  urlInput.value?.focus()
}
async function paste() {
  problem.value = ''
  try {
    const value = (await navigator.clipboard.readText()).trim()
    if (!value) throw new Error()
    url.value = value
  } catch {
    problem.value = 'Long-press the link field or use your keyboard to paste.'
    urlInput.value?.focus()
  }
}
async function download(event: SubmitEvent) {
  if (busy.value || !owner.value || !url.value.trim()) return
  const launch = prepareFlight('workspace', event)
  problem.value = notice.value = ''
  busy.value = true
  try {
    const link = canonicalArchiveUrl(url.value)
    if (link.length > 2048) { problem.value = 'Use a link up to 2,048 characters.'; return }
    const job = await $fetch('/api/archives', { method: 'POST', body: { url: link, offlineOnly: offlineOnly.value }, retry: 0 })
    const duplicate = collection.value?.jobs.find(entry => entry.id === job.id)
    let offline = false
    try { offline = JSON.parse(job.payload || '{}').offlineOnly === true } catch { /* Older download. */ }
    if (job.status === 'COMPLETED') notice.value = 'Already in your library. Manage the backup setting from the library.'
    else if (job.status === 'CANCEL_REQUESTED') notice.value = 'This download is being canceled. Try again when it stops.'
    else if (offlineOnly.value && !offline) notice.value = 'Already queued. The existing backup setting is unchanged.'
    else if (duplicate || job.status === 'RUNNING') notice.value = offline ? 'Already queued as Offline only.' : 'Already in the download queue.'
    else {
      launch()
      notice.value = offline ? 'Download queued as Offline only.' : 'Download queued.'
    }
    if (job.status !== 'CANCEL_REQUESTED') { url.value = ''; offlineOnly.value = false }
    history.value?.showAll()
    await refresh()
  } catch (error: any) {
    if (error.statusCode === 401) return ownerRequired()
    problem.value = error.data?.statusMessage || (error.name === 'Error' ? error.message : 'Could not queue the download. Try again.')
  } finally { busy.value = false }
}
async function resume(event: MouseEvent, id: string) {
  if (resuming.value || !owner.value) return
  const launch = prepareFlight('workspace', event)
  resuming.value = id
  try {
    await $fetch('/api/jobs/' + encodeURIComponent(id) + '/resume', { method: 'POST', retry: 0 })
    launch()
    notice.value = 'Download queued.'
    await refresh()
  } catch (error: any) {
    if (error.statusCode === 401) return ownerRequired()
    notice.value = error.data?.statusMessage || 'Could not resume the download.'
  } finally { resuming.value = '' }
}
</script>

<template>
  <div class="archive-page collection-page mx-auto max-w-7xl px-5 pb-28 pt-5 md:pb-32 md:pt-8">
    <header class="shelf-title">
      <div class="title">
        <NuxtLink to="/sources" aria-label="Back to Sources" title="Back to Sources" class="back"><ActionIcon name="back" /></NuxtLink>
        <h1>Archive Collection</h1>
      </div>
      <div class="tools">
        <button v-if="owner || !collection" class="settings" :disabled="!owner" title="Source settings · Session cookies" aria-label="Source settings · Session cookies"
          aria-haspopup="dialog" @click="openSettings()"><ActionIcon name="key" /><span>Cookies</span></button>
        <NuxtLink v-else-if="collection" class="settings" :to="login(true)" aria-label="Owner sign-in for session cookies"><ActionIcon name="key" /><span>Cookies</span></NuxtLink>
      </div>
    </header>
    <TitleNotice v-if="problem" id="archive-error" v-model="problem" role="alert" aria-live="assertive" />
    <TitleNotice v-else v-model="notice" />
    <div class="columns">
      <form class="surface intake" aria-label="Import from URL" novalidate @submit.prevent="download">
        <div class="intro">
          <ShelfIllustration scene="archive" />
          <div>
            <h2>Import from URL</h2>
            <p>X, Instagram, Facebook, Filester or a direct link to media or an archive.</p>
          </div>
        </div>
        <template v-if="owner">
          <div class="url-box">
            <label class="sr-only" for="archive-url">Post or archive URL</label>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.85" aria-hidden="true">
              <path d="m10 8 3-3a4.3 4.3 0 0 1 6 6l-3 3m-2 2-3 3a4.3 4.3 0 0 1-6-6l3-3M9 15l6-6"/>
            </svg>
            <input id="archive-url" ref="urlInput" v-model="url" class="field" type="url" placeholder="Paste a link" inputmode="url"
              :disabled="busy" required autocomplete="off" autocapitalize="none" :spellcheck="false" enterkeyhint="go"
              :aria-invalid="!!problem" :aria-describedby="problem ? 'archive-error' : undefined" @input="problem = ''" @keydown.esc="clearLink" />
            <button v-if="url" type="button" :disabled="busy" aria-label="Clear link" @click="clearLink"><ActionIcon name="clear" /></button>
            <button v-else type="button" :disabled="busy" @click="paste">Paste</button>
          </div>
          <div class="submit-row">
            <label class="offline">
              <input v-model="offlineOnly" type="checkbox" role="switch" :disabled="busy" aria-label="Keep this download offline only" aria-describedby="offline-hint" />
              <span>Offline only<small id="offline-hint">Skip cloud backup</small></span>
            </label>
            <button type="submit" class="btn btn-primary" :disabled="busy || !url.trim()">
              <ActionIcon :name="busy ? 'clock' : 'download'" />{{ busy ? 'Queuing…' : 'Download' }}
            </button>
          </div>
        </template>
        <div v-else-if="collection || locked" class="sign-in">
          <p>Sign in as the owner to import links and manage session cookies.</p>
          <NuxtLink :to="login(route.query.settings === 'cookies')" class="btn btn-primary"><ActionIcon name="lock" />Owner sign-in</NuxtLink>
        </div>
        <div v-else class="opening">
          <p v-if="error">Refresh downloads to reopen the import form.</p>
          <LoadingSkeleton v-else variant="line" label="Opening Archive Collection" />
        </div>
      </form>
      <ArchiveHistory ref="history" :jobs="collection?.jobs" :library-id="collection?.libraryId" :owner="owner" :pending="pending" :failed="!!error" :resuming="resuming"
        :truncated="collection?.truncated" @resume="resume" @refresh="refresh()" @settings="openSettings" />
    </div>
    <ArchiveCookieDialog v-if="owner && settings" :initial-site="settings" @close="closeSettings" @locked="ownerRequired" />
  </div>
</template>

<style scoped>
@media (min-width:960px) {
  :global(html:has(.archive-page)) { scrollbar-gutter:stable; }
}
@media (max-width:959px) {
  :global(.room-framed > main:has(.archive-page)) { scrollbar-gutter:stable; }
}
.title, .tools, .tools > *, .intro, .submit-row, .offline { display:flex; align-items:center; }
.archive-page .title { min-width:0; flex:auto; }
.back { display:grid; place-items:center; width:44px; height:44px; margin-left:-12px; color:var(--accent); font-size:24px; border-radius:12px; flex:none; }
.tools { gap:8px; }
.tools > * { min-height:44px; min-width:44px; justify-content:center; gap:7px; padding:0 12px; border-radius:12px; font-size:.9rem; font-weight:550; }
.tools svg { font-size:18px; }
.settings { color:var(--accent); background:var(--accent-soft); }
.columns { display:grid; grid-template-columns:minmax(0,1fr); align-items:start; gap:20px; margin-top:15px; }
.intake { --field-height:46px; --row-gap:15px; container-type:inline-size; min-width:0; padding:20px; border-radius:20px; }
.intro { gap:13px; margin-bottom:18px; }
.intro .shelf-art { width:110px; }
h2 { font:500 1.55rem/1.2 var(--display); letter-spacing:-.025em; }
p { font-size:.87rem; line-height:1.45; color:var(--muted); text-wrap:pretty; }
.intro p { margin-top:4px; }
.url-box { position:relative; display:flex; align-items:center; }
.url-box > svg { position:absolute; left:12px; width:20px; height:20px; color:var(--muted); pointer-events:none; }
.url-box .field { min-height:var(--field-height); padding:8px 67px 8px 40px; }
.url-box .field[aria-invalid=true] { border-color:#ffaf9e; }
.url-box button { position:absolute; right:2px; min-height:44px; min-width:44px; display:grid; place-items:center; padding-inline:10px; color:var(--accent); font-weight:600; font-size:.875rem; border-radius:10px; }
.url-box button svg { font-size:19px; }
.submit-row { margin-top:var(--row-gap); justify-content:space-between; flex-wrap:wrap; gap:10px; }
.submit-row .btn { width:8.2rem; min-height:44px; padding-block:8px; }
.offline { min-height:44px; gap:10px; cursor:pointer; font-size:.91rem; font-weight:550; line-height:1.35; }
.offline small { display:block; color:var(--muted); font-size:.78rem; font-weight:400; margin-top:1px; }
.sign-in, .opening { min-height:calc(var(--field-height) + var(--row-gap) + 44px); display:grid; align-content:center; gap:var(--row-gap); }
.sign-in .btn { min-height:44px; }
.opening .loading-skeleton { width:100%; }
.opening :deep(.sk-line) { height:var(--field-height); border-radius:12px; }
.opening:has(.loading-skeleton)::after { content:""; height:44px; border-radius:12px; background:linear-gradient(90deg,var(--panel-soft) 36%,transparent 36% 64%,var(--panel-soft) 64%); }
@media (min-width:960px) {
  .columns { grid-template-columns:minmax(320px, 35%) minmax(0,1fr); gap:clamp(28px,3vw,44px); margin-top:24px; }
  .intake { position:sticky; top:24px; padding:clamp(18px,1.7vw,26px); }
  .intro { flex-direction:column; text-align:center; gap:8px; margin-bottom:22px; }
  .intro .shelf-art { width:158px; }
  .intro p { max-width:20rem; text-wrap:balance; margin-top:8px; }
  .submit-row .btn { padding-inline:12px; }
}
@media (max-width:639px) {
  .columns { gap:10px; margin-top:7px; }
  .tools { gap:1px; }
  .tools > * { padding:0; font-size:.78rem; gap:5px; }
  .tools .settings { padding-inline:9px; position:relative; background:transparent; isolation:isolate; }
  .settings::before { content:''; position:absolute; inset:5px 0; background:var(--accent-soft); border-radius:10px; z-index:-1; }
  .back { margin-right:-3px; }
  .intake { --row-gap:10px; padding:13px; border-radius:16px; }
  .intro { gap:9px; margin-bottom:12px; }
  .intro .shelf-art { width:clamp(74px,22vw,98px); }
  h2 { font-size:1.26rem; }
  p { font-size:.795rem; }
  .intro p { margin-top:3px; }
  .submit-row .btn { width:7.7rem; }
  .offline { font-size:.855rem; gap:8px; }
  .offline small { font-size:.735rem; }
}
@media (max-width:374px) {
  .archive-page h1 { font-size:clamp(1.26rem,6.4vw,1.5rem); }
  .intake { padding:11px; }
  .intro { gap:5px; }
}
@container (max-width:307px) {
  .submit-row { gap:6px; }
  .submit-row .btn { width:6.55rem; padding-inline:8px; font-size:.82rem; }
  .offline { font-size:.855rem; gap:8px; }
  .offline small { font-size:.735rem; }
}
@media (hover:hover) and (pointer:fine) {
  .tools > *:hover, .back:hover, .url-box button:hover { color:var(--text); background:var(--panel-soft); }
}
@media (prefers-reduced-motion:no-preference) {
  .tools > *, .intake button, .back { transition:transform 140ms cubic-bezier(.23,1,.32,1), background-color 150ms, color 150ms; }
  .tools > :active, .intake button:active:not(:disabled), .back:active { transform:scale(.97); }
}
</style>
