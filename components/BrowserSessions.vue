<script setup lang="ts">
import { type AccountStep, accountHints, forumIssueLabel, imageIssueLabel, statusLabels, type BrowserSession, type SessionSettings, type SessionSource } from '~/shared/utils/browser-sessions'

const props = defineProps<{ site?: string }>()
const { device, chooseDevice } = useGoonboxImages()
const canUseDevice = (s: SessionSource) => s.media && !!goonboxPage(s.testImageUrl)
const route = useRoute()
const { data, error, refresh } = await useLazyFetch<SessionSettings>('/api/browser/sessions', { server:false, deep:false, key:'source-browser-sessions' })
const selected = computed(() => !props.site && typeof route.query.source === 'string' ? route.query.source : '')
const sources = computed<SessionSource[]>(() => {
  const list: SessionSource[] = data.value?.sources || []
  const root = (s: SessionSource) => s.parent || s.id
  const rows = list.filter(s => !props.site || root(s) === props.site)
  const order = list.filter(s => !s.parent).map(s => s.id)
  const rank = (s: SessionSource) => s.id === selected.value ? -2 : root(s) === selected.value ? -1 : order.indexOf(root(s))
  return rows.sort((a,b) => rank(a) - rank(b) || Number(!!a.parent) - Number(!!b.parent))
})
const states = ref<Record<string, BrowserSession>>({})
function mediaGuidance(source: SessionSource) {
  const step:AccountStep|undefined=states.value[source.id]?.accountStep
  if (step) return accountHints[step]
  const forum: BrowserSession['forumIssue'] = states.value[source.id]?.forumIssue
  if (forum && forum !== 'verification' && forum !== 'loading') return forumIssueLabel[forum]
  const issue: BrowserSession['imageIssue'] = states.value[source.id]?.imageIssue
  return issue && !['verification','sign_in'].includes(issue) ? imageIssueLabel[issue] : ''
}
const sessionLabel = (source: SessionSource) => {
  const status: BrowserSession['status'] = states.value[source.id]?.status ?? 'CLOSED'
  const forum: BrowserSession['forumIssue'] = states.value[source.id]?.forumIssue
  const step:AccountStep|undefined=states.value[source.id]?.accountStep
  if (step==='signed_in') return 'Signed in'
  if (step==='loading') return 'Loading…'
  if (step && step!=='verification' && step!=='unavailable') return 'Sign in'
  if (forum === 'signed_out') return 'Sign in'
  if (forum === 'two_step') return 'Two-step'
  if (forum === 'loading') return 'Loading…'
  const issue = states.value[source.id]?.imageIssue
  if (issue === 'stalled') return 'Waiting'
  if (status === 'CLOSED' && canUseDevice(source)) {
    if (device.value) return 'This device'
    if (states.value[source.id]?.imagePaused) return 'PC paused'
  }
  if (issue && !['verification','sign_in'].includes(issue)) return issue === 'loading' ? 'Loading…' : 'Preview'
  if (status === 'VERIFICATION_REQUIRED' && (!source.verificationView || !data.value?.canControl)) return 'Verify on PC'
  return statusLabels[status]
}
const missingSource = computed(() => selected.value && !sources.value.some((s: SessionSource) => s.id === selected.value))
const work = ref<Record<string, string>>({})
const problems = ref<Record<string, string>>({})
const resumed = ref<Record<string,string>>({})
const readyTime = (time: number) => new Intl.DateTimeFormat(undefined, {
  day:'numeric', month:'short', hour:'numeric', minute:'2-digit'
}).format(time)
const updating = ref(false), changing = ref(false), permissionError = ref('')
const active = (site: string) => states.value[site]?.canClose || ['OPENING', 'READY', 'VERIFICATION_REQUIRED'].includes(states.value[site]?.status)
const sessionPath = (site: string) => '/api/sources/' + encodeURIComponent(site) + '/browser'
const viewing = ref('')
const viewDialog = useTemplateRef('viewDialog')
const selectedImage=ref<{parent:string;name:string;token:string}>()
const viewer = computed(() => data.value?.canControl && sources.value.find((s: SessionSource) => s.id === viewing.value && s.enabled && s.verificationView))

const signInView=ref(false)
async function openSignIn(pc:boolean) {
  const id='wtr-lab'
  if (!data.value?.canControl || work.value[id]) return
  signInView.value=true
  if (!pc) viewing.value=id
  await manage(id,'open',false,pc,true)
}
function viewBrowser(id: string) {
  signInView.value=!!states.value[id]?.accountStep
  if (!data.value?.canControl || work.value[id] && (work.value[id] !== 'status' || !active(id))) return
  viewing.value = id
  if (!active(id)) void manage(id, 'open')
}
async function showOnPc(id:string) {
  if (!data.value?.canControl || id !== viewing.value || !active(id) || work.value[id]) return
  const state=await manage(id,'open',false,true,signInView.value || !!states.value[id]?.accountStep)
  if (state?.canClose && viewing.value===id) viewing.value=''
}

const pendingClose = new Map<string,boolean>()
async function finishViewing(id: string,acceptImage=false) {
  if (work.value[id] === 'status') { pendingClose.set(id,acceptImage); return }
  const source=viewer.value
  const state=await manage(id, 'close',acceptImage)
  if (state?.status === 'CLOSED' && viewing.value === id) {
    viewing.value = ''
    if(acceptImage && state.imageToken && source && source.parent) {
      selectedImage.value={parent:source.parent,name:source.name,token:state.imageToken}
    }
  }
}

async function check(source: SessionSource, manual = false) {
  const id = source.id
  if (work.value[id] || !data.value?.owner || !source.enabled) return
  if (!manual && !source.running && states.value[id]?.status === 'CLOSED' && !problems.value[id]) return
  work.value[id] = 'status'
  try {
    states.value[id] = await $fetch(sessionPath(id), { retry:0 }) as BrowserSession
    delete problems.value[id]
  } catch { problems.value[id] = 'Could not check this session.' }
  finally {
    delete work.value[id]
    const accept=pendingClose.get(id)
    if (pendingClose.delete(id) && viewing.value === id) void finishViewing(id,accept)
  }
}

watch(data, (list: SessionSettings | null | undefined) => {
  if (!list?.canControl || !list.sources.some(s => s.id === viewing.value && s.enabled && s.verificationView)) viewing.value = ''
  if (!list?.owner) { states.value = {}; problems.value = {}; resumed.value = {}; return }
  for (const source of list.sources) {
    if (props.site && props.site !== (source.parent || source.id)) continue
    if (source.waiting > 0) delete resumed.value[source.id]
    if (source.enabled) void check(source)
    else delete states.value[source.id]
  }
}, { immediate:true })

async function reload() {
  if (updating.value || changing.value) return
  updating.value = true
  try { await refresh() } finally { updating.value = false }
}
useVisiblePolling(reload, 8000)
// Capture the Ready transition even if the owner closes the window shortly after signing in.
useVisiblePolling(() => {
  for (const source of sources.value) {
    if (viewing.value === source.id || ['VERIFICATION_REQUIRED','OPENING'].includes(states.value[source.id]?.status)) void check(source)
  }
}, 2200)

async function resumeWaiting(id: string) {
  if (work.value[id]) return
  work.value[id] = 'resume'
  delete problems.value[id]
  delete resumed.value[id]
  try {
    const result = await $fetch(`/api/sources/${encodeURIComponent(id)}/resume` as const, {method:'POST'})
    resumed.value[id] = result.resumed ? `Resumed ${result.resumed} download${result.resumed === 1 ? '' : 's'}.` : 'No waiting downloads.'
    await refresh()
  } catch (e:any) {
    problems.value[id] = e.data?.statusMessage || 'Could not resume downloads.'
  } finally { delete work.value[id] }
}

async function manage(id: string, action: 'open' | 'close', acceptImage=false, pc=false, signIn=false) {
  if (!data.value?.canControl || work.value[id]) return
  work.value[id] = action
  delete problems.value[id]
  try {
    const localView = !pc && action === 'open' && viewing.value === id && viewer.value &&
      (canUseDevice(viewer.value) || !viewer.value.parent && viewer.value.engine === 'Windows WebView2')
    if (localView) await nextTick()
    if (localView && viewing.value !== id) return
    const viewport = localView ? viewDialog.value?.viewport() || {width:400,height:640} : undefined
    const state=await $fetch(sessionPath(id), { method:'POST', body:{ action, viewport, ...(signIn && {signIn}), ...(acceptImage && {acceptImage}) }, retry:0 }) as BrowserSession
    states.value[id]=state
    return state
  } catch (e: any) {
    problems.value[id] = e.data?.statusMessage || 'Could not change this session.'
    if ([401,403].includes(e.statusCode)) await reload()
  } finally { delete work.value[id] }
}

async function allowRemote(event: Event) {
  const control = event.target as HTMLInputElement
  const remoteEnabled = control.checked
  control.checked = !remoteEnabled
  if (changing.value) return
  changing.value = true
  permissionError.value = ''
  try {
    await $fetch('/api/browser/sessions', { method:'PATCH', body:{ remoteEnabled } })
    await refresh()
  } catch { permissionError.value = 'Could not save browser permissions.' }
  finally { changing.value = false }
}
</script>

<template>
  <section id="browser-sessions" :class="{embedded:site}" aria-labelledby="session-heading">
    <div class="session-heading">
      <h2 id="session-heading">{{ site ? 'Browser session' : 'Browser sessions' }}</h2>
      <button class="session-action" :disabled="updating || !data && !error" @click="reload"><ActionIcon name="retry" /> {{ updating ? 'Checking…' : 'Refresh' }}</button>
    </div>
    <p class="description">{{ site ? 'This source reuses its profile on the host PC.' : 'Each source has its own profile on the host PC.' }} You can close the window after signing in.</p>
    <p v-if="error && !data" class="problem" role="alert">Could not load browser sessions. <button @click="reload">Retry</button></p>
    <div v-else-if="!data" class="session-panel">
      <LoadingSkeleton variant="rows" :count="2" label="Loading browser sessions" />
    </div>
    <template v-else>
      <div v-if="!sources.length" class="session-panel empty">No installed sources use browser sessions. <NuxtLink to="/extensions">Browse extensions</NuxtLink></div>
      <div v-else class="session-panel">
        <article v-for="s in sources" :key="s.id" :aria-label="s.name" :class="{ selected:s.id === selected }">
          <div class="session-row">
            <BrowseSymbol :item="s" />
            <div class="session-label">
              <strong dir="auto">{{ s.name }}
                <a v-if="s.testImageUrl" :href="s.testImageUrl" class="test-image" target="_blank" rel="noopener noreferrer nofollow"
                  aria-label="Open test image in browser">Test image <ActionIcon name="external" /></a>
              </strong>
              <small>{{ s.host || s.id }}<template v-if="s.engine"> · {{ s.engine }}</template></small>
            </div>
            <NuxtLink v-if="!s.enabled" :to="{path:'/extension-settings',query:{source:s.parent || s.id}}" class="session-action">Disabled <ActionIcon name="next" /></NuxtLink>
            <template v-else-if="data.owner">
              <span v-if="!states[s.id] && !problems[s.id]" class="w-16"><LoadingSkeleton variant="line" label="Checking session" /></span>
              <span v-else class="session-state" :data-state="states[s.id]?.status" role="status">
                {{ work[s.id] === 'open' ? 'Opening…' : work[s.id] === 'close' ? 'Closing…' : problems[s.id] ? 'Check failed' : sessionLabel(s) }}
              </span>
            </template>
            <ActionIcon v-else name="lock" class="text-muted" />
          </div>
          <WtrAccess v-if="site && s.id==='wtr-lab' && s.engine==='Windows WebView2' && data.canControl && s.enabled"
            :session="states[s.id]" :busy="!!work[s.id] && work[s.id]!=='status'" :refreshing="work[s.id]==='status'"
            @open="openSignIn" @refresh="check(s,true)" />
          <NuxtLink v-else-if="!site && s.id==='wtr-lab' && data.owner && s.enabled" class="session-action"
            :to="{path:'/extension-settings',query:{source:s.id}}"><ActionIcon name="key" /> Sign-in settings</NuxtLink>
          <div v-if="canUseDevice(s)" class="image-destination">
            <span>Open images</span>
            <div role="group" aria-label="Open GoonBox images">
              <button type="button" :aria-pressed="!device" @click="chooseDevice(false)"><ActionIcon name="browser" />Inkrail</button>
              <button type="button" :aria-pressed="device" @click="chooseDevice(true)"><ActionIcon name="external" />Browser</button>
            </div>
          </div>
          <div v-if="data.owner && s.enabled && (!canUseDevice(s) || !device || active(s.id))" class="session-controls" :class="{ interactive: s.verificationView && data.canControl }">
            <button v-if="s.verificationView && data.canControl" class="session-action open-view" aria-haspopup="dialog"
              :disabled="!!work[s.id] && (work[s.id] !== 'status' || !active(s.id))" @click="viewBrowser(s.id)">
              <ActionIcon name="browser" /> {{ active(s.id) ? 'View here' : site && s.id==='wtr-lab' && s.waiting ? 'Verify chapter here' : 'Verify here' }}
            </button>
            <button v-if="data.canControl && active(s.id) && s.engine==='Windows WebView2' && !s.parent" class="session-action"
              :disabled="!!work[s.id]" @click="manage(s.id,'open',false,true,!!states[s.id]?.accountStep)">Open on PC</button>
            <button v-if="data.canControl && (!active(s.id) || states[s.id]?.canClose)" class="session-action"
              :disabled="!!work[s.id] || states[s.id]?.status === 'OPENING'" @click="manage(s.id, active(s.id) ? 'close' : 'open')">
              <ActionIcon v-if="!s.verificationView" :name="active(s.id) ? 'clear' : 'browser'" />
              {{ active(s.id) ? 'Close browser' : s.verificationView ? 'Open on PC' : 'Open browser' }}
            </button>
            <NuxtLink v-else-if="states[s.id]?.status !== 'VERIFICATION_REQUIRED'" class="session-action" to="/admin"><ActionIcon name="workspace" /> Workspace</NuxtLink>
            <button class="session-action" aria-label="Check status" title="Check status" :disabled="!!work[s.id]" @click="check(s,true)">
              <ActionIcon v-if="s.verificationView && data.canControl" name="retry" />
              <template v-else>{{ work[s.id] === 'status' ? 'Checking…' : 'Check status' }}</template>
            </button>
          </div>
          <p v-if="problems[s.id]" role="alert" class="problem">{{ problems[s.id] }}</p>
          <p v-else-if="canUseDevice(s) && device && !active(s.id)" class="guidance">Tap a photo to open it in your browser. Use the expand icon to preview it in Inkrail.</p>
          <p v-else-if="canUseDevice(s) && states[s.id]?.imagePaused && !active(s.id)" class="guidance">Automatic loading is paused. Choose Verify here to finish the check.</p>
          <p v-else-if="mediaGuidance(s)" class="guidance">{{ mediaGuidance(s) }}</p>
          <p v-else-if="states[s.id]?.status === 'VERIFICATION_REQUIRED'" class="guidance">{{ s.verificationView && data.canControl ? 'Tap View here to finish verification.' : 'Complete verification in the source window on the host PC.' }} This status updates automatically.</p>
          <p v-else-if="states[s.id]?.status === 'READY'" class="guidance">{{ data.canControl ? 'Ready. You can close the browser and keep this session.' : 'Ready. You can close the window on the host PC.' }}</p>
          <p v-else-if="states[s.id]?.status === 'CLOSED' && states[s.id]?.lastReadyAt" class="guidance">
            Last ready {{ readyTime(states[s.id].lastReadyAt!) }}. Inkrail will reuse this profile.
          </p>
          <p v-else-if="states[s.id]?.status === 'ERROR'" class="problem">Check browser support on the host PC and try again.</p>
          <p v-else-if="s.media && data.owner && s.enabled" class="guidance">For a specific image, choose Verify here in the image viewer.</p>
          <div v-if="data.owner && s.enabled && s.waiting && states[s.id]" class="session-waiting">
            <span>{{ s.waiting }} {{ s.waiting === 1 ? 'download' : 'downloads' }} waiting</span>
            <button class="session-action" :disabled="!!work[s.id] || ['OPENING','VERIFICATION_REQUIRED'].includes(states[s.id]?.status)"
              @click="resumeWaiting(s.id)"><ActionIcon name="play" /> {{ work[s.id] === 'resume' ? 'Resuming…' : 'Resume waiting' }}</button>
          </div>
          <p v-else-if="resumed[s.id]" class="guidance" role="status">{{ resumed[s.id] }} <NuxtLink to="/admin">Workspace</NuxtLink></p>
        </article>
      </div>
      <p v-if="missingSource" class="guidance">The selected source does not offer a browser session. <NuxtLink to="/extensions">Check its settings</NuxtLink></p>
      <NuxtLink v-if="!data.owner" class="permission" :to="{path:'/login',query:{ returnTo: route.fullPath }}">
        <ActionIcon name="lock" /><span><strong>Owner sign-in</strong><small>Sign in to manage browser sessions.</small></span><ActionIcon name="next" />
      </NuxtLink>
      <label v-else-if="!site" class="permission">
        <ActionIcon name="browser" />
        <span><strong>Remote browser control</strong>
          <small v-if="data.managed">Managed by the host configuration.</small>
          <small v-else-if="data.local">Allow the signed-in owner to open, view and tap verification tabs from another device.</small>
          <small v-else-if="!data.remoteEnabled">To open sessions from your phone, enable this in Settings on the host PC using localhost.</small>
          <small v-else>Manage this permission on the host PC.</small>
        </span>
        <input v-if="data.local && !data.managed" type="checkbox" role="switch" aria-label="Remote browser control" :disabled="changing" :checked="data.remoteEnabled" @change="allowRemote" />
        <b v-else>{{ data.remoteEnabled ? 'On' : 'Off' }}</b>
      </label>
      <NuxtLink v-if="site" class="session-action all-sessions" :to="{path:'/settings',query:{source:site}}" aria-label="Browser sessions"><ActionIcon name="browser" /> All browser sessions <ActionIcon name="next" /></NuxtLink>
      <p v-if="permissionError" role="alert" class="problem">{{ permissionError }}</p>
      <p v-if="error" role="alert" class="problem">Could not refresh. Showing the last session list.</p>
      <BrowserVerificationDialog v-if="viewer" ref="viewDialog" :key="viewer.id" :source="viewer" :session="states[viewer.id]" test-image
        :busy="work[viewer.id]" :problem="problems[viewer.id]" @close="viewing = ''" @open="manage(viewing, 'open',false,false,signInView)" @pc="showOnPc(viewing)"
        @check="check(viewer, true)" @finish="finishViewing(viewing,$event)" @switch-browser="chooseDevice(true);finishViewing(viewing)" />
      <ForumLightbox v-if="selectedImage" :source="selectedImage.parent" :photos="[{kind:'image',token:selectedImage.token,label:selectedImage.name}]"
        :index="0" @close="selectedImage=undefined" />
    </template>
  </section>
</template>
<style scoped>
h2 { font-size:1.1rem; font-weight:700; letter-spacing:-.025em; }
.embedded { margin-top:14px; }
.all-sessions { justify-content:center; margin-top:6px; }
.session-panel { border:1px solid var(--line); background:var(--panel); border-radius:16px; overflow:hidden; }
.permission, .session-row, .session-heading, .session-controls, .session-action { display:flex; align-items:center; }
article + article { border-top:1px solid var(--line); }
.permission > svg:first-child { font-size:19px; color:var(--accent); }
.permission > svg:last-child { margin-left:auto; color:var(--muted); }
.session-heading { justify-content:space-between; gap:8px; }
.description, .guidance, .problem, .empty { font-size:.83rem; line-height:1.45; color:var(--muted); }
.description { margin:1px 0 12px; }
.session-action, .empty a, .guidance a, .problem button { color:var(--accent); font-weight:600; font-size:.83rem; }
.session-action { min-height:44px; gap:5px; }
.session-action svg { font-size:16px; }
.empty, .session-panel > .loading-skeleton { padding:16px; }
article { padding:12px 14px; }
article.selected { background:var(--accent-soft); }
.session-row { gap:12px; min-height:44px; }
.session-label, .permission span { flex:1; min-width:0; }
.session-label { position:relative; }
.test-image { display:inline-flex; align-items:center; gap:3px; color:var(--accent); font-size:.79rem; margin-inline-start:4px; white-space:nowrap; }
.test-image::after { content:''; position:absolute; inset:-2px 0; min-height:44px; }
.test-image svg { width:14px; height:14px; }
strong, small { display:block; font-size:.93rem; font-weight:600; overflow-wrap:anywhere; }
small { font-size:.8rem; font-weight:400; color:var(--muted); margin-top:2px; }
.session-state { display:flex; align-items:center; gap:6px; font-size:.78rem; font-weight:560; color:var(--muted); }
.session-state::before { content:''; flex:none; width:7px; height:7px; border-radius:50%; background:currentColor; }
.session-state[data-state="READY"] { color:#80ebc6; }
.session-state[data-state="VERIFICATION_REQUIRED"] { color:#efc28b; }
.session-state[data-state="ERROR"], .problem { color:#ffafa6; }
.session-waiting { display:flex; align-items:center; justify-content:space-between; gap:0 8px; flex-wrap:wrap; font-size:.8rem; color:var(--muted); border-top:1px solid var(--line); margin:8px 0 -6px; }
.session-waiting .session-action { color:#80ebc6; }
.session-waiting svg { fill:currentColor; stroke:none; }
.session-controls { flex-wrap:wrap; gap:12px; margin:6px 0 -6px; border-top:1px solid var(--line); }
.image-destination { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:4px; border-top:1px solid var(--line); margin-top:6px; padding-top:8px; font-size:.81rem; }
.image-destination [role=group] { display:flex; padding:3px; background:var(--bg); border:1px solid var(--line); border-radius:13px; }
.image-destination button { display:flex; align-items:center; justify-content:center; padding:0 10px; min-height:38px; gap:5px; font-weight:600; border-radius:10px; color:var(--muted); }
.image-destination button[aria-pressed=true] { color:var(--accent); background:var(--accent-soft); }
.image-destination svg { font-size:16px; }
@media(max-width:359px) { .image-destination button { padding-inline:7px; } .image-destination button svg { display:none; } }
.session-controls button:last-child { margin-left:auto; color:var(--muted); }
.session-controls.interactive { gap:6px; }
.interactive .session-action { justify-content:center; padding-inline:6px; }
.interactive .open-view { position:relative; isolation:isolate; padding-inline:10px; }
.open-view::before { content:''; position:absolute; z-index:-1; inset:5px 0; background:var(--accent-soft); border-radius:10px; }
.interactive button:last-child { width:44px; margin-right:-6px; }
.interactive .session-action:active { opacity:.65; }
.guidance, .problem { margin:6px 0 0; }
.permission { margin-top:14px; padding:8px 4px; gap:12px; }
.permission b { font-size:.8rem; color:var(--muted); }
@media(max-width:359px) {
  article { padding-inline:10px; }
  .session-row, .session-controls { gap:8px; }
  .session-state { max-width:88px; text-align:right; line-height:1.2; }
  h2 { font-size:1rem; }
}
</style>
