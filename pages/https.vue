<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { renderSVG } from 'uqr'
import type { IpHttpsStatus } from '~/shared/utils/ip-https'

useHead({ title: 'HTTPS by IP — Inkrail', meta: [{ name: 'robots', content: 'noindex' }] })
const data = ref<IpHttpsStatus & { owner: boolean }>()
const busy = ref<'read' | 'enable'>()
const error = ref(''), origin = ref(''), copied = ref(''), manual = ref('')
const os = ref<'iPhone' | 'Android' | 'Computer'>('iPhone')
const devices = ['iPhone', 'Android', 'Computer'] as const
const modal = ref<'qr' | 'replace'>()
const verified = computed(() => data.value?.ready && data.value.https === origin.value)
const ca = computed(() => data.value?.ca)
const available = computed(() => ca.value && !ca.value.expired && !ca.value.changed)
const label = computed(() => verified.value ? 'Secure on this device' : data.value?.ready ? 'HTTPS online' :
  data.value?.action === 'generate' ? 'Set up this PC' : data.value?.action === 'replace' ? 'New certificate needed' : 'HTTPS offline')
const expiry = computed(() => ca.value && new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' }).format(ca.value.expires))
const qr = computed(() => data.value?.setup && 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(renderSVG(data.value.setup, { border: 4, ecc: 'M', pixelSize: 7 })))
let copiedTimer: number
async function load(activate = false) {
  if (busy.value) return
  busy.value = activate ? 'enable' : 'read'
  error.value = ''
  modal.value = undefined
  try {
    data.value = await $fetch('/api/settings/https', {
      retry: 0, method: activate ? 'POST' : 'GET', cache: 'no-store',
      headers: { 'x-inkrail-https': '1' },
      body: activate ? { action: 'enable', replace: data.value?.action === 'replace' ? ca.value?.fingerprint : undefined } : undefined
    })
  } catch (e) {
    if ((e as { statusCode?: number }).statusCode === 401) {
      await navigateTo('/login?returnTo=/https')
    } else error.value = 'Couldn’t reach the host. Check Tailscale and try again.'
  } finally { busy.value = undefined }
}
async function copy(value: string) {
  manual.value = ''
  try {
    if (navigator.clipboard) await navigator.clipboard.writeText(value)
    else {
      const el = document.createElement('textarea')
      el.value = value
      el.readOnly = true
      el.style.cssText = 'position:fixed;left:0;top:0;opacity:0;font-size:16px;'
      const container = document.querySelector('dialog[open]') || document.body
      container.appendChild(el)
      try {
        el.select()
        el.setSelectionRange(0, el.value.length)
        if (!document.execCommand('copy')) throw new Error()
      } finally { el.remove() }
    }
    copied.value = value
    clearTimeout(copiedTimer)
    copiedTimer = window.setTimeout(() => { copied.value = '' }, 1800)
  } catch { manual.value = value }
}
onMounted(() => {
  origin.value = window.isSecureContext ? location.origin : ''
  if (/android/i.test(navigator.userAgent)) os.value = 'Android'
  else if (!/iPhone|iPod|iPad/i.test(navigator.userAgent) && !(navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) os.value = 'Computer'
  void load()
})
onBeforeUnmount(() => clearTimeout(copiedTimer))
</script>

<template>
  <div class="ip-page">
    <NuxtLink to="/settings" class="back"><ActionIcon name="back"/> Settings</NuxtLink>
    <header>
      <h1>HTTPS by IP</h1>
      <button type="button" class="refresh" aria-label="Refresh connection" :disabled="!!busy" @click="load()"><ActionIcon name="retry" :class="{ spin: busy }"/></button>
    </header>
    <p v-if="error" role="alert" class="error">{{ error }}</p>
    <div v-if="!data && busy" aria-busy="true" aria-label="Checking HTTPS">
      <div class="skeleton shimmer"></div><div class="skeleton steps-skeleton shimmer"></div>
    </div>
    <template v-if="data">
      <section class="address panel">
        <div class="host">
          <div class="mark" aria-hidden="true">
            <svg viewBox="0 0 68 68" fill="none">
              <path d="M34 4 57 13v18q-1 20-23 31Q12 51 11 31V13Z" fill="var(--accent-soft)" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round"/>
              <rect x="22" y="28" width="24" height="18" rx="5" fill="currentColor"/>
              <path d="M27 28v-5a7 7 0 0 1 14 0v5" stroke="currentColor" stroke-width="3.6"/>
              <path d="M34 37v3" stroke="#362230" stroke-width="3.4" stroke-linecap="round"/><circle cx="34" cy="35.7" r="2.7" fill="#362230"/>
              <path class="star" fill="#ffe6ae" d="M53 4q1 8 8 9-7 1-8 9-1-8-8-9 7-1 8-9Z"/>
              <path class="star mini" fill="#f9b4ce" d="M12 38q.5 5 5 6-4.5 1-5 6-.5-5-5-6 4.5-1 5-6Z"/>
            </svg>
          </div>
          <div class="status">
            <p class="connection" :class="{ up: data.ready }" role="status"><i/>{{ label }}</p>
            <button v-if="data.https" class="host-link" aria-label="Copy HTTPS address" @click="copy(data.https)">
              <span>{{ data.https }}</span><ActionIcon :name="copied === data.https ? 'check' : 'copy'"/>
            </button>
            <b v-else>Tailscale</b>
          </div>
        </div>
        <p v-if="manual && manual === data.https" class="manual">Select the address to copy it.</p>
        <p v-if="data.problem" class="problem" role="alert">{{ data.problem }}</p>
        <template v-if="data.action">
          <p v-if="data.action === 'generate'" class="problem">Create a private certificate for this address. Inkrail will add an HTTPS port on your tailnet.</p>
          <p v-else-if="data.action === 'replace'" class="problem">{{ ca?.changed ? 'The Tailscale address changed.' : 'The certificate expired.' }} Each device will need the new CA.</p>
          <button v-if="data.owner" class="btn btn-primary wide" :disabled="!!busy" @click="data.action === 'replace' ? modal = 'replace' : load(true)">
            <ActionIcon name="key"/>{{ busy === 'enable' ? 'Setting up…' : data.action === 'generate' ? 'Generate CA' : data.action === 'replace' ? 'Replace CA' : 'Reconnect HTTPS' }}
          </button>
          <NuxtLink v-else to="/login?returnTo=/https" class="btn btn-primary wide"><ActionIcon name="lock"/>Unlock to {{ data.action === 'generate' ? 'generate CA' : 'set up HTTPS' }}</NuxtLink>
        </template>
        <div v-else-if="verified" class="buttons">
          <NuxtLink to="/library" class="btn btn-primary"><ActionIcon name="library"/>Library</NuxtLink>
        </div>
        <div v-if="available" class="buttons">
          <a class="btn" :class="verified ? 'btn-quiet' : 'btn-primary'" href="/inkrail-ca.cer"><ActionIcon name="download"/>Download CA</a>
          <button v-if="data.setup" type="button" class="btn btn-quiet" @click="modal = 'qr'"><ActionIcon name="qr"/>Other device</button>
        </div>
      </section>
      <section v-if="available && ca" class="instructions">
        <h2>{{ verified ? 'Set up another device' : 'Trust this certificate' }}</h2>
        <div class="modes" role="group" aria-label="Device instructions">
          <button v-for="d in devices" :key="d" :aria-pressed="os === d" @click="os = d">{{ d }}</button>
        </div>
        <ol v-if="os === 'iPhone'">
          <li>Open this page in <b>Safari</b>. Tap <b>Download CA</b> and allow the profile.</li>
          <li>Go to <b>Settings → Profile Downloaded</b>. Check the name <b>{{ ca.name }}</b> and tap <b>Install</b>.</li>
          <li>In <b>Settings → General → About → Certificate Trust Settings</b>, turn on full trust for this CA.</li>
        </ol>
        <ol v-else-if="os === 'Android'">
          <li>Tap <b>Download CA</b> and save the certificate.</li>
          <li>In Settings, search for <b>Install a certificate</b>. Choose <b>CA certificate</b> and select the saved file.</li>
          <li>Check the name <b>{{ ca.name }}</b> and confirm. Open Inkrail in Chrome.</li>
        </ol>
        <ol v-else>
          <li>Download <b>{{ ca.name }}</b> on the computer that will open Inkrail.</li>
          <li><b>Windows</b> · Open the file and choose <b>Install Certificate → Current User → Trusted Root Certification Authorities</b>.</li>
          <li><b>macOS</b> · Add the certificate to the login keychain. In Keychain Access, open its Trust settings and allow SSL.</li>
        </ol>
        <a v-if="data.ready && !verified" class="btn btn-quiet wide open" :href="data.https + '/https'"><ActionIcon name="lock"/>Open HTTPS <ActionIcon name="external"/></a>
      </section>
      <section v-if="available && ca" class="fingerprint panel">
        <h2>{{ ca.name }}</h2>
        <p>Valid through {{ expiry }} · SHA-256</p>
        <button class="digest" title="Copy SHA-256" aria-label="Copy CA fingerprint" @click="copy(ca.fingerprint)"><code>{{ ca.fingerprint }}</code><ActionIcon :name="copied === ca.fingerprint ? 'check' : 'copy'"/></button>
        <p>Only trust this CA if the fingerprint matches the one on your Inkrail PC.</p>
        <a v-if="os === 'Computer'" class="back" href="/inkrail-ca.cer?format=pem"><ActionIcon name="download"/>Download PEM for API clients</a>
      </section>
      <NuxtLink class="back guide" to="/docs/hosting#https-by-ip"><ActionIcon name="book"/>HTTPS setup &amp; API guide</NuxtLink>
      <AppDialog v-if="modal === 'qr' && data.setup" title="Connect a device" @close="modal = undefined">
        <div class="share">
          <p>Connect the other device to your tailnet and scan this code to open setup.</p>
          <img :src="qr" width="208" height="208" alt="QR code for Inkrail certificate setup">
          <button class="btn btn-quiet wide" @click="copy(data.setup)">{{ data.setup }}<ActionIcon :name="copied === data.setup ? 'check' : 'copy'"/></button>
          <p v-if="manual === data.setup">Select the address to copy it.</p>
        </div>
      </AppDialog>
      <AppDialog v-if="modal === 'replace'" title="Replace this CA?" @close="modal = undefined">
        <p>Remove the old CA from each device, then install and trust the new one.</p>
        <div class="buttons"><button class="btn btn-quiet" @click="modal = undefined">Cancel</button><button class="btn btn-primary" @click="load(true)">Replace CA</button></div>
      </AppDialog>
    </template>
    <span class="sr-only" aria-live="polite">{{ copied ? 'Copied' : '' }}</span>
  </div>
</template>

<style scoped>
.ip-page { max-width:610px; margin:auto; padding:6px 14px 46px; }
header, .back, .buttons, .host, .host-link, .digest, .connection, .modes { display:flex; align-items:center; }
header { justify-content:space-between; margin-bottom:12px; }
h1 { font:600 1.85rem var(--display); letter-spacing:-.04em; }
h2 { font-size:1.03rem; font-weight:640; letter-spacing:-.018em; }
p,ol { font-size:14px; color:var(--muted); line-height:1.48; }
b { color:var(--text); font-weight:580; }
.back { min-height:42px; width:fit-content; font-size:14px; gap:6px; color:var(--accent); }
.back svg, .btn svg { width:18px; height:18px; flex:none; }
.refresh { width:44px; height:44px; display:grid; place-items:center; background:var(--panel); border-radius:14px; }
.refresh svg { width:21px; }
.panel,.skeleton { border:1px solid var(--line); border-radius:19px; background:var(--panel); padding:14px; }
.address { background:radial-gradient(200px 132px at 0 0, #ad639d22, transparent),var(--panel); }
.host { gap:12px; }
.mark { width:60px; color:var(--accent); flex:none; }
.status { flex:1; min-width:0; }
.host-link { gap:6px; font:550 clamp(.87rem,3.75vw,1.02rem)/1.4 ui-monospace,monospace; min-height:34px; letter-spacing:-.055em; text-align:left; overflow-wrap:anywhere; max-width:100%; }
.host-link span,.digest code,.share button { user-select:all; -webkit-user-select:all; }
.host-link svg,.digest svg { width:17px; height:17px; flex:none; color:var(--muted); }
.connection { gap:7px; color:var(--accent); font-weight:630; font-size:13px; }
.connection i { display:block; background:currentColor; width:7px; height:7px; box-shadow:0 0 8px currentColor; border-radius:50%; }
.up { color:#8ce0c7; }
.buttons { margin-top:13px; gap:8px; }
.wide, .buttons .btn { min-height:44px; font-size:14px; padding:9px 6px; font-weight:600; }
.buttons .btn { flex:1; gap:6px; }
.wide { width:100%; margin-top:12px; }
.instructions { margin:20px 1px 16px; }
.modes { padding:4px; gap:3px; margin:10px 0 14px; border-radius:14px; background:var(--panel); }
.modes button { flex:1; font-size:14px; min-height:37px; color:var(--muted); font-weight:560; border-radius:11px; }
.modes [aria-pressed=true] { color:var(--accent); background:var(--accent-soft); }
ol { list-style:none; margin:0; padding:0; counter-reset:step; }
li { counter-increment:step; padding:1px 0 1px 34px; position:relative; }
li+li { margin-top:12px; }
li::before { position:absolute; left:0; top:0; content:counter(step); display:grid; place-items:center; width:23px; height:23px; font-size:12px; font-weight:630; color:var(--accent); border-radius:50%; background:var(--accent-soft); }
.open { color:var(--accent); margin-top:16px; }
.fingerprint h2 { font-size:15px; }
.fingerprint p { font-size:13px; margin-top:4px; }
.digest { gap:10px; text-align:left; width:100%; margin:8px 0; }
.digest code { font-size:12px; color:var(--text); overflow-wrap:anywhere; }
.fingerprint .back { font-size:13px; margin-bottom:-8px; }
.guide { margin:5px 2px; font-size:13px; }
.share img { display:block; width:min(100%,208px); margin:16px auto; border-radius:12px; }
.share button { font:13px/1.4 monospace; overflow-wrap:anywhere; }
.problem,.manual,.error { margin-top:9px; font-size:14px; }
.error { color:#ffabac; }
.skeleton { height:146px; }
.steps-skeleton { height:305px; margin-top:19px; }
@media(max-width:359px) {
  .ip-page { padding-inline:10px; }
  .panel { padding:12px 10px; }
  .buttons .btn { font-size:13px; }
  .mark { width:43px; }
  .host { gap:8px; }
}
@media(prefers-reduced-motion:no-preference) {
  .spin { animation:spin 1s linear infinite; }
  .star { transform-box:fill-box; transform-origin:center; animation:shine 2.4s ease-in-out infinite; }
  .mini { animation-delay:-1.25s; }
}
@keyframes spin { to { transform:rotate(360deg); } }
@keyframes shine { 0%,55%,100% { transform:scale(.75); opacity:.62; } 22% { transform:scale(1.18) rotate(90deg); opacity:1; } }
</style>
