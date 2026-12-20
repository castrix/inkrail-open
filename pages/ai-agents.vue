<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue'
import { issueLabels, providerNames, type AgentSettings, type AgentAction, type AgentProvider, type AgentTask, type ProviderId, type UsageReport } from '~/shared/utils/ai-agents'
import { agentRequest, agentMessage } from '~/utils/agentApi'
import { nativeClient, nativeClients, clientNames, clientProvider } from '~/shared/utils/ai-agents'
import type { WorkerSnapshot } from '~/shared/utils/worker-capacity'

useHead({ title: 'AI agent settings — Inkrail', meta: [{ name: 'robots', content: 'noindex' }] })
const data = shallowRef<AgentSettings>()
const report = shallowRef<UsageReport>()
const readingUsage = ref(false)
const counts = shallowRef<Record<AgentTask, number> | null>()
const loading = ref(true)
const saving = ref(false)
const error = ref('')
const locked = ref(false)
const notice = ref('')
const edit = ref<AgentProvider>()
const sorting = ref(false)
const connected = computed(() => data.value?.providers.filter(p => p.connected) || [])
const disconnected = computed(() => data.value?.providers.filter(p => !p.connected) || [])
const description = {
  codex: 'Use the Codex CLI on this host',
  gemini: 'Google CLI or AI Studio',
  openrouter: 'Ori CLI · Free and paid',
  opencode: 'CLI session or free access'
}
function providerInfo(id:ProviderId){
  const session=nativeClients.find(c=>clientProvider[c]===id&&data.value?.sessions?.[c]==='connected')
  return session ? clientNames[session]+' · Signed in' : description[id]
}
const needsLogin=(p:AgentProvider)=>nativeClient(p.method) && data.value?.sessions?.[p.method]!=='connected'
const tasks = ['text', 'image'] as const
const taskName = { text: 'Text', image: 'Character art' }
async function readWorkerCounts(ticket: number) {
  try {
    const pool: WorkerSnapshot = await $fetch('/api/jobs/workers', { cache: 'no-store', retry: 0 })
    if (ticket === generation) counts.value = { text: pool.target.translation, image: pool.target.image }
  } catch { if (ticket === generation) counts.value = null }
}
const ready = (task: AgentTask) => connected.value.filter(p => p.enabled && !needsLogin(p) && !p.holds[task] && (task === 'text' || p.imageModel))
const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const stateText = (p: AgentProvider) => !p.enabled ? 'Off' : needsLogin(p) ? 'Sign in' : p.holds.text ? 'Waiting' :
  ready('text')[0]?.id === p.id ? 'Primary' : 'Fallback'
let generation = 0
let usageRequest = 0
async function readUsage(state:AgentSettings, refresh = false) {
  const ticket = ++usageRequest
  if (state.revision !== report.value?.revision) report.value = undefined
  readingUsage.value = true
  try {
    const next: UsageReport = await $fetch('/api/settings/ai-agents', {
      cache:'no-store', retry:0, query:{ usage:1, refresh:refresh ? 1 : 0 }
    })
    if (ticket === usageRequest && next.revision === data.value?.revision) report.value = next
  } catch { if (ticket === usageRequest) report.value = undefined }
  finally { if (ticket === usageRequest) readingUsage.value = false }
}
function problem(cause: unknown) {
  error.value = agentMessage(cause)
  locked.value = (cause as { statusCode?: number }).statusCode === 401
  if (locked.value) data.value = undefined
}
async function load(refresh = false, background = false) {
  if (edit.value || saving.value || (background && (loading.value || sorting.value || locked.value))) return
  const ticket = ++generation
  if (!background) { loading.value = true; notice.value = ''; error.value = '' }
  try {
    const state: AgentSettings = await $fetch('/api/settings/ai-agents', { cache: 'no-store', retry: 0, query: refresh ? { refresh: 1 } : {} })
    if (ticket !== generation || edit.value) return
    data.value = state
    void readUsage(state,refresh)
    if (state.workers) void readWorkerCounts(ticket)
    locked.value = false
    if (!background) error.value = ''
  } catch (cause) { if (ticket === generation && !background) problem(cause) }
  finally { if (ticket === generation) loading.value = false }
}
onMounted(() => load())
useVisiblePolling(() => load(false, true), 15_000)
function closeWizard(refresh = false) {
  edit.value = undefined
  if (refresh) void load(true)
}
function saved(state: AgentSettings, message: string) {
  generation++
  edit.value = undefined
  data.value = state
  void readUsage(state)
  error.value = ''
  notice.value = message
  if (connected.value.length < 2) sorting.value = false
}
async function save(change: AgentAction, message: string) {
  if (!data.value || saving.value) return
  generation++
  saving.value = true
  notice.value = ''
  try { saved(await agentRequest<AgentSettings>(change), message) }
  catch (cause) { problem(cause) }
  finally { saving.value = false }
}
function move(id: ProviderId, delta: number) {
  if (!data.value) return
  const ids = connected.value.map(p => p.id)
  const index = ids.indexOf(id)
  if (!ids[index + delta]) return
  ids.splice(index, 1)
  ids.splice(index + delta, 0, id)
  void save({ action: 'order', providers: [...ids, ...disconnected.value.map(p => p.id)], revision: data.value.revision }, 'Priority updated')
}
async function toggle(p: AgentProvider, enabled: boolean) {
  await save({ action: 'toggle', provider: p.id, enabled, revision: data.value!.revision }, providerNames[p.id] + (enabled ? ' enabled' : ' disabled'))
}
</script>

<template>
  <div class="agents-page">
    <NuxtLink to="/settings" class="back"><ActionIcon name="back" /> Settings</NuxtLink>
    <header>
      <h1>AI agent settings</h1>
      <button class="refresh" aria-label="Refresh providers" :disabled="loading || saving" @click="load(true)">
        <ActionIcon name="retry" :class="{ spin: loading && !!data }" />
      </button>
    </header>
    <div v-if="error" class="feedback" role="alert">
      {{ error }}
      <NuxtLink v-if="locked" to="/login?returnTo=/ai-agents">Unlock</NuxtLink>
      <button v-else @click="load(true)">Refresh</button>
    </div>
    <div v-if="data || loading" :class="{placeholder:!data}" :aria-busy="!data">
      <section class="routing surface" aria-labelledby="router-title">
        <div class="router-title">
          <svg viewBox="0 0 32 32" fill="none" aria-hidden="true" stroke="currentColor" stroke-width="2" stroke-linecap="round">
            <path d="M7 16h5c7 0 3-10 10-10h4M12 16c7 0 3 10 10 10h4m-7-10h7"/>
            <circle cx="5" cy="16" r="3" fill="currentColor"/><circle cx="27" cy="6" r="2.5" fill="currentColor"/>
            <circle cx="27" cy="16" r="2.5"/><circle cx="27" cy="26" r="2.5"/>
          </svg>
          <h2 id="router-title">Inkrail Router</h2>
          <NuxtLink to="/admin" class="workers">Workers <ActionIcon name="next" /></NuxtLink>
        </div>
        <p v-if="!data" class="loading-copy" aria-label="Loading provider connections"><AgentShimmer width="94%" /><AgentShimmer width="56%" /></p>
        <p v-else-if="!data.workers" class="warning">AI workers are off. Enable translation and background jobs.</p>
        <p v-else-if="!connected.length">Connect a provider to start processing the AI queue.</p>
        <p v-else-if="!connected.some(p => p.enabled)">Enable a provider to resume the AI queue.</p>
        <p v-else-if="connected.filter(p => p.enabled).length === 1">Connect or enable a second provider for automatic fallback.</p>
        <p v-else>Workers follow this order and skip providers that are unavailable or out of quota.</p>
        <div class="routes">
          <div v-for="task in tasks" :key="task">
            <span>{{ taskName[task] }}</span>
            <div v-if="!data" class="loading-copy">
              <AgentShimmer :width="task==='text'?'79%':'42%'" height="11px" />
              <AgentShimmer :width="task==='text'?'36%':'65%'" height="9px" />
            </div>
            <div v-else>
              <b v-if="!ready(task).length" class="warning">Waiting for a provider</b>
              <b v-else>{{ ready(task).map(p => providerNames[p.id]).join(' → ') }}</b>
              <p v-if="data.workers && counts===undefined" class="loading-count" aria-label="Loading workers"><AgentShimmer width="72px" height="9px" /></p>
              <p v-else>{{ !data.workers ? 'Off' : !counts ? 'Count unavailable' : counts[task] === 0 ? 'Paused · 0 workers' : counts[task] === 1 ? '1 worker' : counts[task] + ' workers' }}</p>
            </div>
          </div>
        </div>
      </section>

      <div class="section-heading">
        <h2>Providers</h2>
        <AgentShimmer v-if="!data" width="76px" height="12px" />
        <button v-else-if="connected.length > 1" class="reorder" :disabled="saving || loading" @click="sorting = !sorting">
          <ActionIcon :name="sorting ? 'check' : 'sort'" />{{ sorting ? 'Done' : 'Edit order' }}
        </button>
        <span v-else>{{ connected.length }} connected</span>
      </div>
      <div v-if="!data" class="providers surface" aria-hidden="true">
        <div v-for="(_,id,n) in providerNames" :key="id" class="provider">
          <div class="provider-name">
            <AgentShimmer class="loading-logo" radius="12px" />
            <div class="loading-name">
              <AgentShimmer :width="n%2?'61%':'48%'" height="14px" />
              <AgentShimmer :width="n%2?'90%':'73%'" />
            </div>
          </div>
          <div class="loading-controls">
            <AgentShimmer width="42px" height="24px" radius="14px" />
            <AgentShimmer width="19px" height="19px" radius="50%" />
          </div>
          <div class="loading-usage">
            <AgentShimmer width="36px" /><AgentShimmer height="5px" />
            <AgentShimmer width="78px" /><AgentShimmer width="11px" height="11px" />
          </div>
        </div>
      </div>
      <div v-else class="providers surface">
        <section v-for="(p, index) in connected" :key="p.id" class="provider linked" :aria-label="providerNames[p.id]">
          <div class="provider-name">
            <AgentMark :provider="p.id" />
            <div>
              <h3>{{ providerNames[p.id] }} <small :class="{ on: p.enabled && !needsLogin(p) && !p.holds.text }">{{ sorting ? '#' + (index + 1) : stateText(p) }}</small></h3>
              <p><span v-if="nativeClient(p.method)">{{ clientNames[p.method] }} · </span>{{ p.model || data.codexDefault }}<span v-if="p.id !== 'codex'" :class="{ free: p.cost === 'free' }"> · {{ p.cost === 'free' ? 'Free' : p.cost === 'metered' ? 'Paid' : 'Account rates' }}</span></p>
            </div>
          </div>
          <div v-if="sorting" class="controls">
            <button :disabled="saving || !index" :aria-label="'Move ' + providerNames[p.id] + ' up'" @click="move(p.id, -1)"><ActionIcon class="up" name="down" /></button>
            <button :disabled="saving || index === connected.length - 1" :aria-label="'Move ' + providerNames[p.id] + ' down'" @click="move(p.id, 1)"><ActionIcon name="down" /></button>
          </div>
          <div v-else class="controls">
            <AgentSwitch compact :label="'Enable ' + providerNames[p.id]" :model-value="p.enabled" :disabled="saving || loading" @update:model-value="toggle(p,$event)" />
            <button class="manage" :aria-label="'Manage ' + providerNames[p.id]" :disabled="saving || loading" @click="edit = p"><ActionIcon name="settings" /></button>
          </div>
          <AgentUsage :provider="p" :stats="report?.usage[p.id]" :loading="readingUsage && !report" />
        </section>
        <section v-for="p in disconnected" :key="p.id" class="provider" :aria-label="providerNames[p.id]">
          <div class="provider-name">
            <AgentMark :provider="p.id" />
            <div><h3>{{ providerNames[p.id] }}</h3><p>{{ providerInfo(p.id) }}</p></div>
          </div>
          <button class="connect" :aria-label="'Connect ' + providerNames[p.id]" :disabled="saving || loading || sorting" @click="edit = p">Connect</button>
          <AgentUsage :provider="p" :stats="report?.usage[p.id]" :loading="readingUsage && !report" />
        </section>
      </div>
    </div>
    <template v-if="data">
      <p class="notice" role="status">{{ saving ? 'Saving…' : notice }}</p>
      <p class="hint">Text covers translations, metadata, dictionary scans and skin detection. Character art uses only providers with image generation enabled.</p>
      <section v-if="data.recent.length" class="recent" aria-label="Recent activity">
        <h2>Recent activity</h2>
        <ol class="surface">
          <li v-for="item in data.recent" :key="item.id">
            <i :class="{ failed: item.issue }" aria-hidden="true" />
            <div>
              <b>{{ providerNames[item.provider] }} · {{ taskName[item.task] }}</b>
              <p>{{ item.model }} · {{ item.issue ? issueLabels[item.issue] : 'Completed' }}</p>
            </div>
            <time :datetime="new Date(item.at).toISOString()">{{ time(item.at) }}</time>
          </li>
        </ol>
      </section>
      <AgentConnection v-if="edit" :provider="edit" :settings="data" @saved="saved" @close="closeWizard" />
    </template>
  </div>
</template>

<style scoped>
.agents-page { max-width:680px; margin:auto; padding:6px 16px 46px; font-size:.91rem; }
.back, .workers, .reorder, header, .router-title, .section-heading, .provider, .provider-name, .controls, .recent li, h3 { display:flex; align-items:center; }
.back, .workers, .reorder { width:max-content; min-height:44px; gap:4px; font-size:.85rem; font-weight:600; color:var(--accent); }
.back { color:var(--muted); margin-left:-4px; }
.back svg, .workers svg, .reorder svg { font-size:1.05rem; }
header, .section-heading, .provider { justify-content:space-between; gap:8px; }
header { margin-bottom:12px; }
h1 { font:710 clamp(1.64rem,7vw,2rem)/1.18 -apple-system,BlinkMacSystemFont,'Segoe UI',system-ui,sans-serif; letter-spacing:-.045em; }
h2 { font-weight:680; font-size:1.08rem; letter-spacing:-.025em; }
.refresh, .controls button:not(.agent-switch) { width:44px; height:44px; display:grid; place-items:center; color:var(--muted); border-radius:12px; font-size:1.28rem; }
.refresh { margin-right:-7px; }
.feedback, .warning, .feedback button, .feedback a { color:#ffbd93; }
.feedback { margin:10px 0; }
.feedback a, .feedback button { text-decoration:underline; min-height:44px; }
.surface { border-radius:17px; overflow:hidden; }
.loading-copy,.loading-name { display:grid; gap:9px; align-content:center; min-width:0; }
.loading-count { display:flex; align-items:center; height:1.45em; }
.provider .loading-logo { width:40px; height:40px; }
.loading-name { flex:1; max-width:270px; }
.loading-controls { display:flex; align-items:center; gap:18px; margin-right:5px; }
.loading-usage { display:grid; grid-column:1/-1; align-items:center; grid-template-columns:3.1rem minmax(0,1fr) min(49%,9.5rem) 14px; gap:9px; }
.loading-usage > :nth-child(3) { justify-self:end; }
.routing > p { height:2.9em; overflow:auto; scrollbar-width:none; }
.routes > div { height:40px; }
.routes > div > div { min-width:0; }
.routes b { display:block; white-space:nowrap; overflow:auto; scrollbar-width:none; }
.routing { padding:8px 17px 14px; background:linear-gradient(120deg,#b398ff13,transparent 80%),var(--panel); border-color:#b7a5fb3d; }
.router-title { gap:10px; height:44px; }
.router-title > svg { width:25px; height:25px; color:#c6b5ff; }
.workers { margin-left:auto; }
p, .section-heading > span, time { color:var(--muted); font-size:.82rem; line-height:1.45; }
.routes { border-top:1px solid var(--line); margin-top:13px; padding-top:10px; display:grid; gap:8px; }
.routes > div { display:grid; grid-template-columns:7.1rem 1fr; font-size:.84rem; gap:6px; }
.routes span { color:#cec2f6; }
.routes b, .recent b { font-weight:550; }
.section-heading { min-height:48px; margin:8px 1px 0; }
.provider { height:102px; display:grid; grid-template-columns:minmax(0,1fr) auto; grid-template-rows:52px 40px; gap:0 6px; padding:9px 14px 0; }
.provider :deep(.usage) { grid-column:1/-1; }
.provider-name p { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.provider + .provider, .recent li + li { border-top:1px solid var(--line); }
.provider-name { gap:12px; min-width:0; }
.provider-name > div { min-width:0; }
h3 { font-weight:640; gap:7px; flex-wrap:wrap; line-height:1.35; font-size:.97rem; }
h3 small { font-weight:580; font-size:.68rem; background:#ffffff0c; border-radius:6px; padding:2px 6px; color:var(--muted); }
h3 small.on { color:#95e4c6; background:#62dfb417; }
.provider p { font-size:.78rem; margin-top:3px; overflow-wrap:anywhere; max-height:36px; overflow:auto; scrollbar-width:none; }
.provider-name > div { max-height:72px; overflow:auto; scrollbar-width:thin; }
.provider p:has(+ p) { white-space:nowrap; }
.provider h3 { gap:3px 6px; }
.provider .warning { color:#ffbd93; }
.controls { flex:none; gap:4px; margin-right:-7px; }
.up { transform:rotate(180deg); }
.connect { flex:none; white-space:nowrap; font-weight:640; font-size:.82rem; color:var(--accent); border-radius:11px; background:var(--accent-soft); min-height:44px; padding-inline:14px; }
.free, .notice { color:#95e4c6; }
.notice { margin-top:6px; height:20px; overflow:auto; }
.hint { margin:3px 2px; }
.recent { margin-top:22px; }
.recent ol { margin-top:9px; }
.recent li { gap:11px; padding:11px 14px; }
.recent i { width:7px; height:7px; flex:none; border-radius:100%; background:#95e4c6; }
.recent i.failed { background:#ffbd93; }
.recent li div { min-width:0; }
.recent li p { overflow-wrap:anywhere; }
time { margin-left:auto; flex:none; font-variant-numeric:tabular-nums; }
@media(hover:hover) {
  .controls button:hover, .refresh:hover, .connect:hover { background:var(--panel-soft); color:var(--accent); }
}
@media(max-width:389px) {
  .agents-page { padding-inline:12px; }
  .provider,.provider.linked { padding-inline:10px; }
  .provider-name { gap:8px; }
  .agent-mark,.provider .loading-logo { width:34px; height:34px; }
  .linked h3 { font-size:.86rem; flex-wrap:nowrap; gap:4px; }
  .linked h3 small { font-size:.63rem; padding-inline:4px; }
  .controls { gap:0; }
  .connect { padding-inline:10px; }
  .routing { padding-inline:12px; }
  .routes > div { grid-template-columns:6rem auto; font-size:.8rem; }
}
</style>
