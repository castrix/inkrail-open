<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { keyPages, providerNames, type AgentModel, type AgentProvider, type AgentSettings, type DeviceLogin } from '~/shared/utils/ai-agents'
import { agentMessage, agentRequest } from '~/utils/agentApi'
import { nativeClients, nativeClient, clientNames, clientProvider, type NativeClient } from '~/shared/utils/ai-agents'

const props = defineProps<{ provider: AgentProvider, settings: AgentSettings }>()
const emit = defineEmits<{ close: [refresh?:boolean], saved: [state: AgentSettings, message: string] }>()
const id = props.provider.id
const name = providerNames[id]
const cli = id === 'codex'
const connected = props.provider.connected
const title = (connected ? 'Manage ' : 'Connect ') + name
const key = ref('')
const savedClient = props.provider.method
const manage = connected && (!nativeClient(savedClient) || props.settings.sessions[savedClient] === 'connected')
const step = ref<1 | 2 | 3>(manage ? 2 : 1)
const loadingSaved = ref(manage)
let catalogRequest: AbortController | undefined
const busy = ref(false)
const disconnecting = ref(false)
const error = ref('')
const device = ref<DeviceLogin>()
const signedIn = ref(connected)
const models = shallowRef<AgentModel[]>([])
const model = ref(props.provider.model)
const art = ref(props.provider.imageModel)
const filter = ref('')
const freeOnly = ref(false)
const accepted = ref(false)
const textOptions = computed(() => models.value.filter(m => m.task === 'text'))
const imageOptions = computed(() => models.value.filter(m => m.task === 'image'))
const hasFree = computed(() => textOptions.value.some(m => m.cost === 'free'))
const visible = computed(() => textOptions.value.filter(m =>
  (!freeOnly.value || m.cost === 'free') && (m.id + ' ' + m.name).toLowerCase().includes(filter.value.trim().toLowerCase())))
const selected = computed(() => textOptions.value.find(m => m.id === model.value))
const baseId = (m:AgentModel) => m.variant?.modelId ?? m.id
const families = computed(() => [...new Map(visible.value.map(m=>[baseId(m),m])).values()])
const family = computed({
  get: () => selected.value ? baseId(selected.value) : model.value,
  set: (id:string) => {
    const variants=visible.value.filter(m=>baseId(m)===id)
    const match=variants.find(m=>m.variant?.effort===selected.value?.variant?.effort)
      ?? variants.find(m=>m.defaultFor===id) ?? variants[0]
    if(match)model.value=match.id
    filter.value=''
  }
})
const efforts = computed(() => textOptions.value.filter(m=>m.variant?.modelId===family.value))
const confirmCost = computed(() => !cli && (selected.value?.cost !== 'free' || !!art.value))
const redirect = import.meta.client ? location.origin + '/api/settings/ai-agents' : ''
const clients = nativeClients.filter(c=>clientProvider[c]===id && props.settings.sessions?.[c] && props.settings.sessions[c]!=='unavailable')
const active = clients.find(c=>props.settings.sessions[c]==='connected')
const client = ref<NativeClient|undefined>(nativeClient(props.provider.method) ? props.provider.method : active || clients[0])
const approved = ref<NativeClient>()
const linked = computed(()=>client.value && (approved.value===client.value || props.settings.sessions[client.value]==='connected'))
const cliTicket = ref('')
const cliUrl = ref('')
const authCode = ref('')
const submitted = ref(false)
const method = ref<'saved'|'host'|'browser'|'free'|'key'|'setup'>(connected ? 'saved' :
  (active || (id!=='opencode' && clients.length)) ? 'host' :
  id === 'openrouter' || (id === 'gemini' && props.settings.googleLogin) ? 'browser' :
  id === 'opencode' && props.settings.openCodeCli ? 'free' : 'key')
const ticket = ref('')
const waiting = ref(false)
const body = ref<HTMLElement>()
const allowBrowser = id === 'openrouter' || (id === 'gemini' && props.settings.googleLogin)
const credential = () => ({ provider:id,...(method.value==='host' && client.value ? {client:client.value} :
  ticket.value ? {ticket:ticket.value} : method.value === 'free' ? {free:true as const} :
  method.value === 'key' && key.value.trim() ? {key:key.value.trim()} : {}) })
const returning = computed(() => method.value === 'saved' && connected)
const savedCatalog = computed(() => returning.value && step.value === 2)
const blocked = computed(() => !props.settings.secure && !connected)
const nextLabel = computed(() => {
  if(disconnecting.value) return 'Disconnect'
  if(savedCatalog.value && !models.value.length) return loadingSaved.value ? 'Loading models…' : 'Retry models'
  if(step.value === 3) return connected ? 'Test & save' : 'Test & connect'
  if(step.value === 2) return 'Review'
  if(blocked.value) return 'Close'
  if(cli && !signedIn.value) return props.settings.codex === 'unavailable' ? 'Refresh connection' : device.value ? 'Waiting for sign-in' : 'Get sign-in code'
  if(method.value === 'setup') return 'Use API key'
  if(method.value==='host' && !linked.value) {
    if(cliTicket.value)return client.value==='agy' && !submitted.value ? 'Verify code' : 'Waiting for sign-in'
    if(client.value==='agy')return 'Sign in with Google'
    if(client.value==='ori')return 'Sign in with Ori'
    return 'Check session'
  }
  if(method.value === 'browser' && !ticket.value) return id === 'openrouter' ? 'Sign in with OpenRouter' : 'Sign in with Google'
  return 'Choose models'
})
const disabled = computed(() => busy.value || loadingSaved.value || waiting.value || !!(cliTicket.value && (client.value!=='agy' || submitted.value || !authCode.value.trim())) || (!disconnecting.value && (
  step.value === 3 ? confirmCost.value && !accepted.value :
  step.value === 2 ? !(savedCatalog.value && !models.value.length) && (!selected.value || !visible.value.includes(selected.value)) :
  !blocked.value && (device.value || (!cli && method.value === 'key' && !key.value.trim())))))
const helper = computed(() => {
  if (error.value) return error.value
  if (loadingSaved.value) return 'Checking available models for this account…'
  if (busy.value) return step.value === 3 ? 'Testing your connection…' : 'Contacting provider…'
  if (waiting.value) return 'Waiting for approval in the sign-in tab…'
  if (disconnecting.value) return 'You can connect again at any time.'
  if (step.value === 3) return 'A successful test saves these choices for all workers.'
  if (savedCatalog.value) return 'Use Account to manage this connection. Changes apply after you test and save.'
  if (step.value === 2) return 'Only compatible models are shown.'
  if (method.value === 'free') return 'Free text models only. No paid upgrades.'
  if (method.value === 'key') return 'Credentials stay encrypted on this host.'
  if (method.value === 'host') return 'Uses the current CLI account on the Inkrail host.'
  return 'Your provider handles sign-in. Inkrail never sees your password.'
})
function resetView(){
  error.value = ''
  if (body.value) body.value.scrollTop = 0
}
function cancelBrowser(){
  if (ticket.value) void agentRequest({action:'cancel-browser', id:ticket.value}).catch(()=>{})
  ticket.value = ''
  waiting.value = false
}
function pick(value: typeof method.value) {
  stopCli()
  cancelBrowser()
  resetView()
  key.value = ''
  method.value = value
}
function stopCli() {
  if(cliTicket.value)void agentRequest({action:'cancel-cli',id:cliTicket.value}).catch(()=>{})
  cliTicket.value=''
  cliUrl.value=''
  authCode.value=''
  submitted.value=false
}
function loginHostApp(){
  const which=client.value
  if(which!=='agy'&&which!=='ori')return loadModels()
  if(cliTicket.value){
    return perform(async()=>{
      await agentRequest({action:'submit-cli',id:cliTicket.value,code:authCode.value.trim()})
      authCode.value=''
      submitted.value=true
    })
  }
  const tab=window.open('about:blank','_blank')
  if(tab)tab.opener=null
  void perform(async()=>{
    try{
      const result=await agentRequest<{state:'connected'}|{state:'waiting',id:string,url:string}>({action:'start-cli',client:which})
      if(result.state==='connected'){
        tab?.close()
        approved.value=which
        return
      }
      cliTicket.value=result.id
      if(ended||client.value!==which||method.value!=='host'){stopCli();tab?.close();return}
      cliUrl.value=result.url
      tab?.location.replace(result.url)
    }catch(cause){tab?.close();stopCli();throw cause}
  })
}
let checkingCli=false
useVisiblePolling(async()=>{
  const token=cliTicket.value
  if(!token||checkingCli||busy.value)return
  checkingCli=true
  try{
    const result=await agentRequest<{state:string}>({action:'check-cli',id:token})
    if(ended||cliTicket.value!==token||result.state==='waiting')return
    cliTicket.value=''
    stopCli()
    if(result.state==='connected'){approved.value=client.value;await loadModels()}
    else error.value='CLI sign-in did not finish. Try again.'
  }catch(cause){if(token===cliTicket.value){stopCli();error.value=agentMessage(cause)}}
  finally{checkingCli=false}
},1800)
function browserLogin() {
  if(id !== 'gemini' && id !== 'openrouter') return
  const provider = id
  const tab = window.open('about:blank','_blank')
  if (!tab) {error.value='Allow pop-ups for Inkrail and try again.';return}
  tab.opener = null
  void perform(async()=>{
    try {
      const result = await agentRequest<{url:string,id:string}>({action:'authorize',provider})
      ticket.value=result.id
      if(ended){cancelBrowser();tab.close();return}
      waiting.value=true
      tab.location.replace(result.url)
    } catch(cause){cancelBrowser();tab.close();throw cause}
  })
}
let checking=false
useVisiblePolling(async()=>{
  if(!waiting.value || !ticket.value || checking || busy.value) return
  const token=ticket.value
  checking=true
  try{
    const status=await agentRequest<{state:string}>({action:'check-browser',id:token})
    if(ended || token!==ticket.value || status.state==='waiting')return
    waiting.value=false
    if(status.state==='connected') await loadModels()
    else {cancelBrowser();error.value='Sign-in did not finish. Try again.'}
  }catch(cause){
    if(token===ticket.value){cancelBrowser();error.value=agentMessage(cause)}
  }finally{checking=false}
},1800)
function next(){
  if(disabled.value)return
  if(disconnecting.value)return disconnect()
  if(step.value===3)return save()
  if(savedCatalog.value && !models.value.length)return openSavedModels()
  if(step.value===2)return review()
  if(blocked.value)return emit('close')
  if(cli){
    if(signedIn.value)return loadModels()
    if(props.settings.codex==='unavailable')return emit('close',true)
    return signIn()
  }
  if(method.value==='setup')return pick('key')
  if(method.value==='host' && !linked.value)return loginHostApp()
  if(method.value==='browser' && !ticket.value)return browserLogin()
  return loadModels()
}
function closeWizard(){
  emit('close', !!approved.value || (cli && signedIn.value !== connected))
}
function previous(){
  if(loadingSaved.value){catalogRequest?.abort();loadingSaved.value=false}
  if(cliTicket.value)return stopCli()
  if(waiting.value)return cancelBrowser()
  if(disconnecting.value || step.value!==1){ back(); resetView();return }
  if(connected && !returning.value)return pick('saved')
  closeWizard()
}

const cost = (m: AgentModel) => m.cost === 'free' ? 'Free' : m.cost === 'metered' ? 'Paid' : cli ? 'CLI account' : 'Account rates'
let ended = false

async function perform(run: () => Promise<void>) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try { await run() } catch (cause) { error.value = agentMessage(cause) }
  finally { busy.value = false }
}

function cancelLogin(login: DeviceLogin) {
  void agentRequest({ action: 'cancel-login', id: login.id }).catch(() => {})
}
function signIn() {
  return perform(async () => {
    const result = await agentRequest<DeviceLogin>({ action: 'login' })
    if (ended) cancelLogin(result)
    else device.value = result
  })
}
useVisiblePolling(async () => {
  if (!device.value || busy.value) return
  try {
    const result = await agentRequest<{ state: string }>({ action: 'check-login', id: device.value.id })
    if (ended || result.state === 'waiting') return
    device.value = undefined
    signedIn.value = result.state === 'connected'
    error.value = signedIn.value ? '' : 'Sign-in did not finish. Try again.'
  } catch (cause) {
    error.value = agentMessage(cause)
    if ((cause as { statusCode?: number }).statusCode === 410) device.value = undefined
  }
}, 2500)
onBeforeUnmount(() => {
  ended = true
  catalogRequest?.abort()
  stopCli()
  cancelBrowser()
  key.value = ''
  if (device.value) cancelLogin(device.value)
})

// Manage opens on the saved selection immediately. Listing models is read-only
// and can be cancelled without waiting for a CLI or starting a new login.
onMounted(() => { if (manage) void openSavedModels() })
async function openSavedModels() {
  const request = catalogRequest = new AbortController()
  loadingSaved.value = true
  error.value = ''
  try {
    const result = await agentRequest<{ models: AgentModel[] }>({action:'models',...credential()},request.signal)
    if (!request.signal.aborted) showModels(result.models)
  } catch (cause) {
    if (!request.signal.aborted) error.value = agentMessage(cause)
  } finally {
    if (!request.signal.aborted) loadingSaved.value = false
  }
}
function loadModels() {
  return perform(async () => {
    const result = await agentRequest<{ models: AgentModel[] }>({ action: 'models', ...credential() })
    showModels(result.models)
  })
}
function showModels(catalog:AgentModel[]) {
    if (!catalog.some(m=>m.task==='text')) throw new Error('No compatible text models')
    models.value = catalog
    const current = textOptions.value.find(m => m.id === props.provider.model) ??
      textOptions.value.find(m => returning.value && m.defaultFor === props.provider.model)
    const suggested = textOptions.value.find(m => m.cost === 'free') ?? textOptions.value[0]!
    model.value = current?.id ?? (returning.value ? props.provider.model : suggested.id)
    freeOnly.value = selected.value?.cost === 'free'
    art.value = imageOptions.value.find(m => m.id === props.provider.imageModel)?.id || ''
    filter.value = ''
    resetView()
    step.value = 2
}
function review() {
  if (!selected.value) return
  error.value = ''
  accepted.value = false
  resetView()
  step.value = 3
}
function back() {
  error.value = ''
  disconnecting.value = false
  step.value = step.value === 3 ? 2 : 1
}
function save() {
  if (confirmCost.value && !accepted.value) return
  return perform(async () => {
    const state = await agentRequest<AgentSettings>({ action: 'connect', revision: props.settings.revision, ...credential(),
      model: model.value, imageModel: art.value, allowMetered: accepted.value })
    key.value = ''
    emit('saved', state, name + (connected ? ' verified and saved' : ' connected'))
  })
}
function disconnect() {
  if (id === 'codex') return
  return perform(async () => {
    const state = await agentRequest<AgentSettings>({ action: 'disconnect', provider: id, revision: props.settings.revision })
    emit('saved', state, name + ' disconnected')
  })
}
function chooseFree(value: boolean) {
  freeOnly.value = value
  if (freeOnly.value && selected.value?.cost !== 'free') model.value = textOptions.value.find(m => m.cost === 'free')!.id
  filter.value = ''
}
</script>

<template>
  <AppDialog class="agent-dialog" :title="title" @close="!busy && closeWizard()">
    <template #title><span class="dialog-name"><AgentMark :provider="id" />{{ title }}</span></template>
    <div class="wizard" :aria-busy="busy || loadingSaved">
      <div class="art"><AgentJourney :step="step" /></div>
      <ol class="steps" aria-label="Connection steps">
        <li v-for="(label, n) in ['Account', 'Models', 'Review']" :key="label" :aria-current="step === n + 1 ? 'step' : undefined" :class="{ done: step > n + 1 }">
          <span>{{ step > n + 1 ? '✓' : n + 1 }}</span>{{ label }}
        </li>
      </ol>
      <div ref="body" class="step-body">
        <template v-if="disconnecting">
          <h3>Disconnect {{ name }}?</h3>
          <p v-if="nativeClient(provider.method)">Inkrail will stop using this connection. Your {{ clientNames[provider.method] }} session will stay signed in on the host.</p>
          <p v-else>Inkrail will remove this connection and any saved credentials from the worker routes. Requests in progress can still finish.</p>
        </template>
        <template v-else-if="step === 1">
          <p v-if="blocked" class="warning">
            Open Inkrail on localhost or use <NuxtLink to="/https">HTTPS by IP</NuxtLink> to connect on this device.
          </p>
          <template v-else-if="cli">
            <template v-if="signedIn">
              <h3 class="success"><ActionIcon name="check" /> Signed in on the host</h3>
              <p>Workers use your existing Codex CLI session. Turning off Codex leaves that session signed in.</p>
            </template>
            <template v-else-if="settings.codex === 'unavailable'">
              <h3>Check Codex on the host</h3>
              <p><a href="https://developers.openai.com/codex/cli/" target="_blank" rel="noopener noreferrer">Install the Codex CLI</a> and check that Inkrail can run it. Then refresh to sign in.</p>
            </template>
            <template v-else-if="device">
              <h3>Enter this code at OpenAI</h3>
              <b class="device">{{ device.code }}</b>
              <a class="btn btn-quiet" :href="device.url" target="_blank" rel="noopener noreferrer">Sign in with ChatGPT <ActionIcon name="external" /></a>
            </template>
            <template v-else>
              <h3>Sign in with ChatGPT</h3>
              <p>Get a one-time code, then enter it on the OpenAI sign-in page to link the CLI on this host.</p>
              <p>Already signed in? <button class="link" @click="emit('close',true)">Check again</button></p>
            </template>
          </template>
          <template v-else-if="id !== 'codex'">
            <template v-if="returning">
              <h3 v-if="nativeClient(provider.method)" :class="linked ? 'success' : 'warning'">{{ clientNames[provider.method] }} · {{ linked ? 'Host session active' : 'Sign in required' }}</h3>
              <h3 v-else class="success"><ActionIcon name="check" /> {{ provider.method === 'free' ? 'Free OpenCode CLI' : provider.method === 'browser' ? 'Signed in with ' + name : 'Saved key on this host' }}</h3>
              <p>Choose models to review or test this connection.</p>
              <div class="choices" v-if="settings.secure">
                <button v-if="clients.length" @click="pick('host')">CLI session</button>
                <button v-if="allowBrowser" @click="pick('browser')">Sign in again</button>
                <button v-if="id==='opencode' && settings.openCodeCli && provider.method!=='free'" @click="pick('free')">Use free models</button>
                <button @click="pick('key')">{{ provider.method === 'key' ? 'Replace API key' : 'Use API key' }}</button>
              </div>
              <button class="remove" :disabled="busy" @click="disconnecting = true; resetView()">Disconnect {{ name }}</button>
            </template>
            <template v-else-if="method === 'setup'">
              <h3>Enable Google sign-in</h3>
              <p>On the host, set <code>INKRAIL_GOOGLE_CLIENT_ID</code>, <code>INKRAIL_GOOGLE_CLIENT_SECRET</code> and <code>INKRAIL_GOOGLE_PROJECT</code> in .env. Register this redirect URI, then restart Inkrail.</p>
              <code class="uri">{{ redirect }}</code>
              <a class="key-link" href="https://console.cloud.google.com/auth/clients" target="_blank" rel="noopener noreferrer">Open Google Cloud <ActionIcon name="external" /></a>
            </template>
            <template v-else>
              <div class="choices" v-if="settings.secure && (allowBrowser || id === 'gemini' || id === 'opencode' && settings.openCodeCli)">
                <button v-if="clients.length" :aria-pressed="method==='host'" :disabled="busy" @click="pick('host')">{{ id==='openrouter'?'Ori CLI':'CLI session' }}</button>
                <button v-if="allowBrowser" :aria-pressed="method === 'browser'" @click="pick('browser')">{{ id === 'openrouter' ? 'OpenRouter login' : 'Google login' }}</button>
                <button v-else-if="id==='gemini'" @click="pick('setup')">Google API</button>
                <button v-else :aria-pressed="method === 'free'" @click="pick('free')">Free access</button>
                <button :aria-pressed="method === 'key'" @click="pick('key')">Use API key</button>
              </div>
              <template v-if="method==='host' && client">
                <label v-if="clients.length>1">Host CLI
                  <select class="field" v-model="client" :disabled="busy" @change="stopCli();resetView()">
                    <option v-for="c in clients" :key="c" :value="c">{{ clientNames[c] }}{{ settings.sessions[c]==='connected' ? ' · Signed in' : '' }}</option>
                  </select>
                </label>
                <template v-if="linked">
                  <h3 class="success"><ActionIcon name="check" /> Signed in on the host</h3>
                  <p>Use your current {{ clientNames[client] }} session for text jobs. Inkrail does not copy your CLI credentials.</p>
                </template>
                <template v-else-if="cliTicket">
                  <a :href="cliUrl" class="link" rel="noopener noreferrer" target="_blank">Open sign-in page <ActionIcon name="external" /></a>
                  <label v-if="client==='agy' && !submitted">Google authorization code
                    <input class="field" type="password" v-model="authCode" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="2048" placeholder="Paste the code from Google" @keydown.enter.prevent="next" />
                  </label>
                  <p v-else-if="client==='ori'">Approve in a browser on the Inkrail host. The CLI receives the local callback automatically.</p>
                  <p v-else>Checking your CLI session…</p>
                </template>
                <template v-else>
                  <h3>Connect {{ clientNames[client] }}</h3>
                  <p v-if="client==='agy'">Use your Google account for Gemini through Antigravity. Sign in once and paste Google’s authorization code here.</p>
                  <p v-else-if="client==='ori'">Ori uses OpenRouter through a separate Codex app-server. Sign in on the Inkrail host. On a phone, choose OpenRouter login instead.</p>
                  <p v-else-if="client==='gemini-cli'">Sign in to Gemini CLI on the host with an eligible work account. For personal Google accounts select Antigravity.</p>
                  <p v-else>Run <code>opencode auth login</code> on the host and choose OpenCode Zen. For guest access, choose Free access above.</p>
                  <p>Already signed in elsewhere on this host? <button class="link" @click="emit('close',true)">Refresh sessions</button></p>
                </template>
              </template>
              <template v-else-if="method === 'browser'">
                <h3 v-if="ticket && !waiting" class="success">Account approved</h3>
                <h3 v-else>Link your {{ id === 'gemini' ? 'Google' : 'OpenRouter' }} account</h3>
                <p v-if="id==='openrouter'">Approve Inkrail in a new tab. OpenRouter issues a key for this connection automatically. Choose a free or paid model next.</p>
                <p v-else>Approve access to your Google Cloud project. Google requests the broad Cloud Platform permission. Inkrail uses it only for Gemini.</p>
                <p>Keep this window open while you sign in.</p>
              </template>
              <template v-else-if="method === 'free'">
                <h3>Start without an account</h3>
                <p>Use free models through the official OpenCode CLI on this host. No API key or payment details required.</p>
                <p>Usage limits apply. OpenCode may retain prompts sent to free models. <a href="https://opencode.ai/docs/console/models/" target="_blank" rel="noopener noreferrer">Learn more</a></p>
              </template>
              <template v-else>
                <label>API key
                  <input v-model="key" type="password" autocomplete="new-password" spellcheck="false" autocapitalize="off" class="field"
                    placeholder="Paste your key" :disabled="busy" maxlength="4096" @keydown.enter.prevent="next" />
                </label>
                <a class="key-link" :href="keyPages[id]" target="_blank" rel="noopener noreferrer">
                  {{ id === 'gemini' ? 'Get a Google AI Studio key' : id === 'opencode' ? 'Get an OpenCode Console key' : 'Get an OpenRouter key' }} <ActionIcon name="external" />
                </a>
                <p>{{ id === 'opencode' ? settings.openCodeCli ? 'Console keys are for paid models. Choose Free access above for the CLI.' : 'Install the OpenCode CLI on the host for free access.' : 'You only need to connect once. The test runs after you choose a model.' }}</p>
              </template>
            </template>
          </template>
        </template>
        <template v-else-if="step === 2">
          <h3 v-if="returning" class="success">{{ nativeClient(provider.method) ? clientNames[provider.method] : cli ? 'Codex CLI' : name }} · Connected</h3>
          <label>Text model
            <select v-model="family" class="field" :disabled="!models.length">
              <option v-if="returning && !selected" disabled :value="model">{{ model || settings.codexDefault }}{{ models.length ? ' · Unavailable' : '' }}</option>
              <option v-if="selected && !families.some(m=>baseId(m)===family)" :value="family">Current · {{ selected.variant?.modelName || selected.name }}</option>
              <option v-for="m in families" :key="baseId(m)" :value="baseId(m)">{{ m.variant?.modelName || m.name }} · {{ cost(m) }}</option>
            </select>
          </label>
          <p v-if="loadingSaved" class="id loading-id"><AgentShimmer width="46%" /></p>
          <p v-else class="id" :class="{warning:models.length && (!visible.length || !selected)}">{{ models.length && !selected ? 'Saved model unavailable. Select a new model.' : models.length && !visible.length ? 'No matches. Clear the search or change the filter.' : family || settings.codexDefault }}</p>
          <label v-if="efforts.length">Reasoning effort
            <select v-model="model" class="field">
              <option v-for="choice in efforts" :key="choice.id" :value="choice.id">{{ choice.variant?.effortName }}</option>
            </select>
          </label>
          <label v-if="imageOptions.length || (returning && !models.length && provider.imageModel)">Character art
            <select v-model="art" class="field" :disabled="!models.length">
              <option v-if="!models.length" :value="art">{{ art }}</option>
              <option value="">Off for this provider</option>
              <option v-for="m in imageOptions" :key="m.id" :value="m.id">{{ m.name }} · {{ cost(m) }}</option>
            </select>
          </label>
          <div v-else-if="loadingSaved" class="loading-fields" aria-hidden="true">
            <AgentShimmer width="65%" /><AgentShimmer width="87%" /><AgentShimmer width="42%" />
          </div>
          <p v-else-if="models.length">No compatible image models in this catalog.</p>
          <AgentSwitch v-if="hasFree" :model-value="freeOnly" label="Show free text models only" :disabled="busy" @update:model-value="chooseFree" />
          <label v-if="new Set(textOptions.map(baseId)).size > 10">Search text models
            <input v-model="filter" class="field" type="search" placeholder="Model name or ID" />
          </label>
          <p v-if="models.length && provider.imageModel && !imageOptions.some(m => m.id === provider.imageModel)" class="warning">Your saved image model is missing. Saving will turn off art unless you select another model.</p>
          <p v-if="model === 'openrouter/free'">OpenRouter selects an available free model for each request. Results may vary between batches.</p>
          <p v-if="models.length && id === 'gemini'">Free quota and charges depend on your Google account and selected model.</p>
        </template>
        <template v-else>
          <dl class="summary">
            <div><dt>Text</dt><dd>{{ selected?.variant?.modelName || model || settings.codexDefault }}</dd></div>
            <div v-if="selected?.variant"><dt>Reasoning effort</dt><dd>{{ selected.variant.effortName }}</dd></div>
            <div><dt>Character art</dt><dd>{{ art === 'codex-default' ? 'Codex' : art || 'Off' }}</dd></div>
          </dl>
          <p>Run one short text test without library content.</p>
          <p>Enabled providers can receive chapter text, metadata and dictionary entries, including during fallback. Their data policies apply.</p>
          <p v-if="art">Art jobs may send reference images. {{ cli ? 'They use the host CLI.' : 'Each pair can use two image requests. This test does not generate images.' }}</p>
          <AgentSwitch v-if="confirmCost" v-model="accepted" label="I allow charges for the selected models, including this test and automatic fallback." :disabled="busy" />
          <p v-else-if="cli">This uses the quota or billing of the signed-in CLI account.</p>
          <p v-else class="success">The catalog lists this text model as free.</p>
        </template>
      </div>
      <div class="wizard-footer">
        <p class="message" :class="{ warning: error }" :role="error ? 'alert' : 'status'">{{ helper }}</p>
        <div class="actions">
          <button class="btn btn-quiet" :disabled="busy" @click="previous">{{ disconnecting ? 'Keep' : waiting || cliTicket ? 'Cancel' : savedCatalog ? 'Account' : step===1 && (!connected || returning) ? 'Close' : 'Back' }}</button>
          <button class="btn" :class="disconnecting ? 'btn-danger' : 'btn-primary'" :disabled="!!disabled" :aria-label="nextLabel" @click="next">
            <AgentShimmer v-if="loadingSaved || busy" class="loading-action" width="92px" height="13px" />
            <template v-else>{{ nextLabel }}</template>
          </button>
        </div>
      </div>
    </div>
  </AppDialog>
</template>

<style scoped>
dialog.agent-dialog.app-dialog {
  --window:min(100dvh,var(--visible-height,100dvh),calc(var(--device-height,100dvh) - var(--status-bar-gap,0px)));
  height:min(674px,calc(var(--window) - 32px)); width:min(500px,calc(100vw - 28px)); overflow:hidden;
  margin:auto; box-sizing:border-box; animation:none;
}
dialog.agent-dialog.app-dialog :deep(> section) { display:grid; height:100%; min-height:0; padding:0; grid-template-rows:56px minmax(0,1fr); }
.agent-dialog :deep(.dialog-heading) { position:static; padding:6px 16px; margin:0; align-items:center; border:none; }
.agent-dialog :deep(.dialog-heading h2){ font:670 1.14rem/1.1 system-ui,sans-serif; letter-spacing:-.03em; }
.dialog-name { display:flex; align-items:center; gap:9px; }
.dialog-name .agent-mark { width:32px; height:32px; }
.agent-dialog :deep(.dialog-heading button){ height:44px; min-width:44px; padding:0; background:none; }
.wizard { display:grid; min-height:0; min-width:0; grid-template-rows:82px 52px minmax(0,1fr) 108px; grid-template-columns:minmax(0,1fr); line-height:1.45; font-size:.91rem; }
.art { overflow:hidden; }
.steps { margin:0 18px; display:grid!important; grid-template-columns:1fr 1fr 1fr; }
.steps li { min-width:0; }
.steps li:nth-child(2){ justify-content:center; }
.steps li:last-child{ justify-content:flex-end; }
.step-body { display:flex; flex-direction:column; align-items:stretch; min-height:0; overflow:auto; overscroll-behavior:contain; padding:8px 18px 14px; gap:12px; scrollbar-gutter:stable; overflow-wrap:anywhere; }
.step-body > * { flex:none; min-width:0; max-width:100%; }
.step-body h3 { font-size:1.08rem; line-height:1.35; }
.step-body .field { display:block; width:100%; min-width:0; height:44px; font-size:1rem; }
.wizard-footer { padding:5px 16px 12px; border-top:1px solid var(--line); display:grid; grid-template-rows:42px 44px; gap:5px; }
.wizard .message { align-self:stretch; display:grid; align-content:safe center; min-height:0; overflow:auto; font-size:.78rem; line-height:1.4; }
.loading-id { display:flex; align-items:center; }
.loading-fields { padding-top:5px; display:grid; gap:11px; }
.actions .loading-action { background:#40201c3a; }
.actions { display:grid!important; grid-template-columns:76px minmax(0,1fr); }
.actions button { min-width:0; height:44px; padding:0 6px; line-height:1.15; font-size:.87rem; }
.choices { display:flex; gap:5px; background:#101019; padding:4px; border-radius:13px; }
.choices button { flex:1; min-height:42px; font-weight:600; font-size:.82rem; border-radius:10px; color:var(--muted); }
.choices button[aria-pressed=true] { background:#383142; color:#ffbf9d; }
@media (hover:hover) { .choices button:hover { color:#ffbf9d; } }
.uri { user-select:all; font-size:.79rem; color:var(--accent); }
@media (max-width:639px) {
  dialog.agent-dialog.app-dialog { width:100%; margin:auto 0 calc(100dvh - var(--window)); height:min(calc(662px + env(safe-area-inset-bottom,0px)),calc(var(--window) - 12px - env(safe-area-inset-top,0px))); }
}
@media (max-height:690px) {
  .wizard { grid-template-rows:51px 43px minmax(0,1fr) 98px; }
  .wizard-footer { padding-block:2px 6px; gap:2px; }
}
@media (max-height:480px) {
  .wizard { grid-template-rows:0 0 minmax(0,1fr) 82px; }
  .wizard .steps { visibility:hidden; }
  .wizard-footer { grid-template-rows:29px 44px; }
  .wizard .message { max-height:29px; font-size:.73rem; }
}
@media (max-width:359px) { .actions {grid-template-columns:60px minmax(0,1fr)} .actions button {font-size:.79rem} }
.steps, .actions, .success, .key-link, .summary div, .steps li { display:flex; align-items:center; gap:9px; }
.steps { justify-content:space-between; color:var(--muted); margin-bottom:0; font-size:.8rem; }
.steps li { gap:6px; font-weight:650; }
.steps span { width:23px; height:23px; display:grid; place-items:center; background:#ffffff0c; border-radius:50%; font-weight:650; }
.steps [aria-current] { color:var(--accent); }
.steps [aria-current] span { background:var(--accent); color:var(--ink); }
.steps .done span { background:#73dfb41a; color:#99e6ca; }
h3, label { font-weight:620; }
label .field { margin-top:6px; font-weight:450; text-overflow:ellipsis; }
.field { background-color:var(--bg); }
p, dt { color:var(--muted); font-size:.86rem; }
.id { margin-top:-9px; font-size:.76rem; line-height:19px; height:19px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.key-link, .link, p a, .warning { color:var(--accent); }
.key-link { min-height:40px; font-weight:600; }
.link, p a { text-decoration:underline; }
.remove { color:#ffb0a3; min-height:44px; }
.device { padding:12px; background:var(--bg); text-align:center; font-size:1.6rem; letter-spacing:2px; user-select:all; }
.success { color:#99e6ca; }
.check input { width:19px; height:19px; flex:none; }
.actions .btn { min-height:44px; }
.actions .btn:last-child { flex:1; }
.summary { padding:12px 14px; border-radius:12px; background:var(--bg); }
.summary div { justify-content:space-between; gap:16px; }
.summary div + div { margin-top:8px; }
.summary dt { flex:none; }
.summary dd { text-align:right; overflow-wrap:anywhere; }
@media(max-width:359px) { .steps { font-size:.72rem; gap:4px; } .steps li { gap:4px; } }
</style>
