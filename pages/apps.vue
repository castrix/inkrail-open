<script setup lang="ts">
import { ref, shallowRef, reactive, computed, nextTick, onMounted, onBeforeUnmount } from 'vue'
import { appLink, type AppDirectory, type LocalApp } from '~/shared/utils/local-apps'

const view=ref<'saved'|'found'>('saved')
const filter=ref<'all'|'web'|'network'>('all')
const query=ref('')
const host=ref('')
const data=shallowRef<AppDirectory>()
const busy=ref(false)
const notice=ref('')
const error=ref('')
const draft=shallowRef<LocalApp|null>()
const confirmation=shallowRef<LocalApp>()
const highlight=ref('')
const starting=reactive(new Set<number>())
const unlock=ref(false)
const password=ref('')
const signingIn=ref(false)
const loginError=ref('')
let ownerAction:(()=>void)|undefined
let alive=true, sequence=0
let hideMessage:ReturnType<typeof setTimeout>
const entries=computed(()=>data.value?.apps || [])
const saved=computed(()=>entries.value.filter(app=>app.kind!=='found'))
const found=computed(()=>entries.value.filter(app=>app.kind==='found'))
const online=computed(()=>saved.value.filter(app=>app.running).length)
const shown=computed(()=>{
  const term=query.value.trim().toLowerCase()
  const items=view.value==='saved' ? saved.value : found.value
  return items.filter(app=>{
    if (view.value==='found' && filter.value==='network' && app.scope==='local') return false
    if (view.value==='found' && filter.value==='web' && app.protocol==='tcp') return false
    return !term || [app.name,app.protocol,':'+app.port,app.path].join(' ').toLowerCase().includes(term)
  })
})
const groups=computed(()=>{
  const list=shown.value
  const groups=view.value==='saved'
    ? [{title:'Registered',items:list.filter(a=>a.kind==='saved')},{title:'Host presets',items:list.filter(a=>a.kind==='preset')}]
    : [{title:'Web apps',items:list.filter(a=>a.protocol!=='tcp')},{title:'Other listening ports',items:list.filter(a=>a.protocol==='tcp')}]
  return groups.filter(group=>group.items.length)
})
const waiting=computed(()=>!error.value && (!data.value || (view.value==='found' && !data.value.scanned && !data.value.scanError)))
const scopeName=(app:LocalApp)=>app.running===null ? 'Unknown' : !app.running ? 'Stopped' : app.scope==='local' ? 'PC only' : app.scope==='lan' ? 'Bound IP' : 'Network'
const href=(app:LocalApp)=>appLink(app,host.value)
const prettyTime=computed(()=>data.value?.checkedAt
  ? new Date(data.value.checkedAt).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'}) : '')
function switchView(value:'saved'|'found') {
  view.value=value
  filter.value='all'
  query.value=''
}
function message(text:string,id='') {
  clearTimeout(hideMessage)
  notice.value=text
  highlight.value=id
  hideMessage=setTimeout(()=>{notice.value='';highlight.value=''},4000)
}

async function load(quick=false,force=false) {
  const request=++sequence
  busy.value=true
  try {
    const snapshot:AppDirectory=await $fetch('/api/apps',{query:{quick:quick?'1':'0',refresh:force?'true':'false'}})
    if (!alive || request!==sequence) return
    data.value=snapshot
    if (quick && !snapshot.scanned && !snapshot.scanError) await load()
  } catch (e:any) {
    if (alive && request===sequence) error.value=e?.data?.statusMessage || 'Could not load apps. Try Refresh.'
  } finally { if (request===sequence) busy.value=false }
}
function refresh() {
  error.value=''
  return load(false,true)
}

function asOwner(action:()=>void) {
  error.value=''
  if (data.value?.owner) { action(); return }
  ownerAction=action
  loginError.value=''
  unlock.value=true
}
function closeLogin() {
  unlock.value=false
  password.value=''
  ownerAction=undefined
}
async function login() {
  if (!password.value || signingIn.value) return
  signingIn.value=true
  try {
    await $fetch('/api/auth/login',{method:'POST',body:{password:password.value}})
    const action=ownerAction
    closeLogin()
    if (data.value) data.value={...data.value,owner:true}
    action?.()
    void load()
  } catch (e:any) { loginError.value=e?.data?.statusMessage || 'Could not unlock Apps.' }
  finally { signingIn.value=false; password.value='' }
}
function edit(app:LocalApp|null=null) {
  asOwner(()=>{draft.value=app})
}
async function changed(text:string,id:string) {
  draft.value=undefined
  switchView('saved')
  message(text,id)
  await load(true)
  await nextTick()
  if (id) document.getElementById('service-'+id)?.scrollIntoView({block:'nearest'})
}
function launch(app:LocalApp) {
  asOwner(()=>{
    if (app.running) confirmation.value=app
    else void run(app)
  })
}
async function run(app:LocalApp) {
  if (!app.id || starting.has(app.port)) return
  error.value=''
  starting.add(app.port)
  confirmation.value=undefined
  try {
    await $fetch('/api/apps/'+app.id+'/action',{method:'POST',body:{action:app.running?'restart':'start'}})
    // Wait for a listening socket, not just a successful process spawn.
    for (const ms of [900,1600,3000,4500]) {
      await new Promise(resolve=>setTimeout(resolve,ms))
      if (!alive) return
      const fresh:AppDirectory=await $fetch('/api/apps',{query:{quick:'1',refresh:'true'}})
      const current=fresh.apps.find(row=>row.id===app.id)
      if (current?.running) {
        if (data.value) data.value={...data.value,apps:entries.value.map(row=>row.id===current.id ? current : row)}
        message(app.name+' is listening on port '+app.port+'.',app.id)
        await load(false,true)
        return
      }
    }
    error.value='No listener on port '+app.port+' yet. Refresh shortly or check the startup file on the PC.'
  } catch (e:any) {
    error.value=e?.data?.statusMessage || 'Could not launch the app.'
    void load(true,true)
  } finally { starting.delete(app.port) }
}

onMounted(()=>{ host.value=location.hostname; void load(true) })
onBeforeUnmount(()=>{ alive=false; clearTimeout(hideMessage) })
</script>

<template>
  <div class="apps-page mx-auto">
    <div class="app-top">
      <div class="app-title"><h1 class="font-serif">Apps</h1><NavPortrait name="grid" /></div>
      <button type="button" class="tool" aria-label="Refresh apps" title="Refresh apps" :disabled="busy" :class="{busy}" @click="refresh"><ActionIcon name="retry"/></button>
      <button type="button" class="tool primary" aria-label="Add app" @click="edit()"><ActionIcon name="plus"/>Add</button>
    </div>
    <div class="app-tabs" role="group" aria-label="App lists">
      <button type="button" :aria-pressed="view==='saved'" @click="switchView('saved')">
        Saved <span>{{ data ? saved.length : '–' }}</span>
      </button>
      <button type="button" :aria-pressed="view==='found'" @click="switchView('found')">
        Discovered <span>{{ data?.scanned ? found.length : '–' }}</span>
      </button>
    </div>

    <label class="app-search">
      <ActionIcon name="search" />
      <input v-model="query" aria-label="Search apps or ports" type="search" placeholder="Search apps or ports" autocapitalize="off" autocomplete="off" :spellcheck="false">
      <button v-if="query" type="button" aria-label="Clear search" @click.prevent="query=''"><ActionIcon name="clear"/></button>
    </label>
    <div v-if="view==='found'" class="port-filters" role="group" aria-label="Filter discovered ports">
      <button type="button" :aria-pressed="filter==='all'" @click="filter='all'">All</button>
      <button type="button" :aria-pressed="filter==='web'" @click="filter='web'">Web</button>
      <button type="button" :aria-pressed="filter==='network'" @click="filter='network'">Network</button>
    </div>
    <div class="summary">
      <span v-if="!data || data.scanError" >{{ data?.scanError ? 'Status unavailable' : 'Checking ports…' }}</span>
      <span v-else-if="view==='saved'"><i class="dot" :class="{on:online}"/>{{ online }} of {{ saved.length }} running</span>
      <span v-else>{{ data.scanned ? shown.length+' unsaved' : 'Checking web apps…' }}</span>
      <span v-if="busy && data?.scanned">Refreshing…</span>
      <span v-else-if="prettyTime">Checked {{ prettyTime }}</span>
    </div>
    <p v-if="error || data?.scanError" class="alert" role="alert">{{ error || 'Port check failed. Saved apps are still available.' }}
      <button type="button" :disabled="busy" @click="refresh">Retry</button>
    </p>
    <p v-else-if="notice" class="success" role="status"><ActionIcon name="check"/>{{ notice }}</p>

    <div v-if="waiting" aria-label="Loading apps" role="status" class="app-list loading">
      <div v-for="n in 7" :key="n" class="app-row"><div/><div/><div/></div>
    </div>
    <template v-else-if="groups.length">
      <section v-for="group in groups" :key="group.title" class="app-group" :aria-label="group.title">
        <h2 v-if="groups.length>1 || group.title==='Host presets' || group.title==='Other listening ports'">{{ group.title }}</h2>
        <div class="app-list">
          <article v-for="item in group.items" :id="item.id ? 'service-'+item.id : undefined" :key="item.id || item.port"
            class="app-row" :class="{highlighted:highlight && item.id===highlight}" :aria-label="item.name">
            <div class="app-icon" :data-color="item.port%5" aria-hidden="true">
              <span v-if="item.icon">{{ item.icon }}</span><ActionIcon v-else name="browser"/>
              <i class="dot" :class="{on:item.running}"/>
            </div>
            <div class="app-info">
              <h3 :title="item.name">{{ item.name }}</h3>
              <p><b>{{ item.protocol.toUpperCase() }} :{{ item.port }}</b><span>·</span>{{ scopeName(item) }}</p>
            </div>
            <div class="app-actions">
              <a v-if="href(item)" :href="href(item)" :aria-label="'Open '+item.name" class="action external" target="_blank" rel="noreferrer">
                <span>Open</span><ActionIcon name="external"/>
              </a>
              <button v-if="item.canStart && item.running!==null && (!item.running || item.canRestart)" type="button"
                :aria-label="(item.running ? 'Restart ' : 'Start ')+item.name" :title="item.running ? 'Restart' : 'Start'"
                :disabled="starting.has(item.port)" class="action" :class="{start:!item.running,busy:starting.has(item.port)}" @click="launch(item)">
                <ActionIcon :name="item.running || starting.has(item.port) ? 'retry' : 'play'"/>
                <span v-if="!item.running">{{ starting.has(item.port) ? 'Starting' : 'Start' }}</span>
              </button>
              <button v-if="item.kind==='saved'" type="button" class="action" :aria-label="'Edit '+item.name" @click="edit(item)"><ActionIcon name="settings"/></button>
              <button v-if="item.kind==='found'" type="button" class="action add" :aria-label="'Register port '+item.port" title="Register this port" @click="edit(item)"><ActionIcon name="plus"/></button>
            </div>
          </article>
        </div>
      </section>
    </template>
    <section v-else-if="!error && !data?.scanError" class="app-empty">
      <NavPortrait :name="query ? 'search' : 'grid'"/>
      <h2>{{ query || filter!=='all' ? 'No matches' : view==='saved' ? 'Save your first app' : 'No new ports found' }}</h2>
      <p>{{ query || filter!=='all' ? 'Try another name or port.' : view==='saved' ? 'Add a known port or pick a running app from Discovered.' : 'Start an app on the PC, then refresh this list.' }}</p>
      <button v-if="query || filter!=='all'" type="button" @click="switchView(view)">Clear filters</button>
      <button v-else-if="view==='saved'" type="button" @click="switchView('found')">Discover apps <ActionIcon name="next" /></button>
      <button v-else type="button" @click="edit()">Add a port</button>
    </section>
    <p v-if="view==='found' && data && !data.owner" class="app-help"><button type="button" @click="asOwner(()=>{})"><ActionIcon name="lock"/>Unlock to see other listening ports</button></p>
    <p v-if="view==='found' && data?.scanned" class="app-help">Network shows ports listening beyond this PC. Your connection and firewall determine which links open.</p>

    <AppRegistration v-if="draft!==undefined" :app="draft" :entries="entries" @close="draft=undefined" @changed="changed"/>
    <AppDialog v-if="confirmation" title="Restart app?" @close="confirmation=undefined">
      <p class="dialog-text">Restart {{ confirmation.name }} on the host PC? This interrupts current connections.</p>
      <div class="controls">
        <button type="button" class="btn btn-quiet" @click="confirmation=undefined">Cancel</button>
        <button type="button" class="btn btn-primary" @click="run(confirmation)">Restart</button>
      </div>
    </AppDialog>
    <AppDialog v-if="unlock" title="Unlock Apps" @close="!signingIn && closeLogin()">
      <form @submit.prevent="login">
        <p class="dialog-text">Sign in as the Inkrail owner to manage ports and launch apps on the host PC.</p>
        <input v-model="password" class="field" type="password" required aria-label="Owner password" autocomplete="current-password" placeholder="Owner password">
        <p v-if="loginError" role="alert" class="alert">{{ loginError }}</p>
        <div class="controls"><button type="submit" class="btn btn-primary" :disabled="!password || signingIn">{{ signingIn ? 'Checking…' : 'Unlock' }}</button></div>
      </form>
    </AppDialog>
  </div>
</template>

<style scoped>
.apps-page { max-width:960px; padding:30px 22px 80px; }
.app-top,.app-title,.app-tabs,.tool,.app-search,.summary,.summary>span,.app-actions,.action,.port-filters,.controls,.success { display:flex; align-items:center; }
.app-top { gap:8px; margin-bottom:13px; }
.app-title { gap:10px; margin-right:auto; }
.app-title h1 { font-size:clamp(1.7rem,5vw,2.25rem); letter-spacing:-.035em; line-height:1.3; }
.app-title svg { width:53px; height:36px; }
.tool,.action,.app-search button { min-width:42px; height:44px; justify-content:center; gap:6px; font-weight:600; font-size:.87rem; border-radius:12px; }
.tool { background:var(--panel-soft); color:var(--muted); }
.tool.primary { padding:0 14px; background:var(--accent); color:var(--ink); }
:is(.tool,.action,.app-search) svg { width:18px; height:18px; flex-shrink:0; }
.app-tabs { padding:4px; background:var(--panel); border:1px solid var(--line); border-radius:15px; }
.app-tabs button { flex:1; height:37px; border-radius:11px; color:var(--muted); font-size:.875rem; font-weight:600; }
.app-tabs span { margin-left:3px; font-size:.76rem; font-variant-numeric:tabular-nums; opacity:.85; }
.app-tabs [aria-pressed=true] { color:var(--accent); background:#ffab8921; }
.app-search { background:var(--panel); color:var(--muted); border:1px solid var(--line); border-radius:13px; gap:9px; padding-left:12px; min-height:44px; margin-top:12px; }
.app-search input { background:transparent; min-width:0; flex:1; color:var(--text); font-size:16px; margin:0; padding:0; outline:0; height:42px; }
.app-search input::-webkit-search-cancel-button { display:none; }
.app-search:focus-within { border-color:var(--accent); }
.app-search button { display:grid; place-items:center; }
.port-filters { gap:7px; margin-top:8px; }
.port-filters button { min-height:36px; padding:0 14px; font-size:.79rem; color:var(--muted); font-weight:550; border-radius:20px; border:1px solid var(--line); }
.port-filters [aria-pressed=true] { color:var(--text); background:var(--panel-soft); border-color:#ffffff42; }
.summary { gap:10px; min-height:40px; justify-content:space-between; color:var(--muted); font-size:.76rem; font-variant-numeric:tabular-nums; margin:0 2px; }
.summary>span { gap:7px; }
.dot { display:inline-block; width:7px; height:7px; background:#746f82; border-radius:50%; }
.dot.on { background:#8be0c3; }
.app-group+.app-group { margin-top:22px; }
.app-group h2 { margin-bottom:7px; font-weight:600; color:#d5d1e0; font-size:.84rem; }
.app-list { display:grid; gap:8px; }
.app-row { display:grid; grid-template-columns:auto minmax(0,1fr) auto; align-items:center; column-gap:10px; min-width:0; min-height:69px; padding:8px 6px 8px 12px; background:var(--panel); border:1px solid var(--line); border-radius:15px; scroll-margin:10rem 0; }
.app-row.highlighted { border-color:#8be0c399; }
.app-icon { --tone:#ffb28f; color:var(--tone); background:color-mix(in srgb,var(--tone) 13%,transparent); width:39px; height:39px; position:relative; display:grid; place-items:center; border-radius:12px; font-size:1.08rem; font-weight:650; }
.app-icon[data-color="1"] { --tone:#c3b4ff; }
.app-icon[data-color="2"] { --tone:#95dce5; }
.app-icon[data-color="3"] { --tone:#e9a9d3; }
.app-icon[data-color="4"] { --tone:#edd08a; }
.app-icon .dot { position:absolute; bottom:-1px; right:-1px; width:11px; height:11px; border:2px solid var(--panel); }
.app-info { overflow:hidden; }
.app-info h3,.app-info p { overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
.app-info h3 { font-size:.95rem; font-weight:560; letter-spacing:-.012em; }
.app-info p { color:var(--muted); font-size:.735rem; line-height:1.55; margin-top:2px; font-variant-numeric:tabular-nums; }
.app-info p span { margin-inline:4px; }
.app-info p b { font-weight:450; }
.action { color:var(--muted); font-size:.8rem; }
.action.external,.action.add { color:var(--accent); }
.action.add { background:var(--accent-soft); border-radius:11px; height:39px; margin:0 3px; min-width:39px; }
.action.external svg { width:16px; height:16px; }
.action.start { color:#91e3c7; padding-inline:7px; gap:3px; }
.action.start svg { width:15px; height:15px; }
.alert,.success { background:var(--accent-soft); color:#ffafa9; border-radius:12px; padding:10px 12px; font-size:.82rem; margin-bottom:12px; overflow-wrap:anywhere; }
.success { background:#91e3c714; color:#91e3c7; gap:8px; }
.alert button { margin-left:6px; text-decoration:underline; }
.app-help,.app-empty p,.dialog-text { font-size:.83rem; line-height:1.55; color:var(--muted); margin:16px 0; }
.app-help button,.app-empty button { color:var(--accent); display:inline-flex; align-items:center; gap:6px; min-height:40px; font-weight:600; }
.app-empty { text-align:center; padding:35px 10px; }
.app-empty>svg { width:102px; height:70px; margin:0 auto 12px; }
.app-empty h2 { font-weight:600; font-size:1.06rem; }
.app-empty p { margin:6px auto; max-width:33ch; }
.controls { gap:10px; margin-top:14px; }
.controls button { flex:1; }
.loading .app-row div { border-radius:9px; background:var(--panel-soft); width:39px; height:39px; }
.loading .app-row div:nth-child(2) { width:68%; height:32px; }
.loading .app-row div:last-child { width:56px; height:25px; margin-right:10px; }
@media (min-width:770px) { .app-list { grid-template-columns:repeat(2,minmax(0,1fr)); gap:12px; } .app-row { min-height:80px; padding-inline:15px 9px; } }
@media (max-width:380px) {
 .app-row { padding-left:9px; column-gap:8px; }
 .app-icon { width:34px; height:34px; }
 .action.external span,.action.start span { display:none; }
 .app-info p { font-size:.7rem; }
 .app-actions .action { min-width:38px; }
}
@media (hover:hover) and (pointer:fine) { .action:hover,.app-tabs button:hover,.port-filters button:hover { background-color:#ffffff0e; color:var(--text); } }
@media (prefers-reduced-motion:no-preference) {
 .tool,.action,.app-tabs button,.port-filters button { transition:transform .15s cubic-bezier(.23,1,.32,1),background-color .16s ease,color .16s ease; }
 :is(.tool,.action,.app-tabs button,.port-filters button):active:not(:disabled) { transform:scale(.97); }
 .busy svg { animation:spin .95s linear infinite; }
 .loading .app-row { animation:breathe 1.25s ease-in-out infinite alternate; }
 @keyframes spin { to { transform:rotate(360deg); } }
 @keyframes breathe { to { opacity:.65; } }
}
</style>
