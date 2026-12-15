<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

const emit = defineEmits<{ connected: [] }>()
type Phase = 'checking' | 'pending' | 'available' | 'missing' | 'connected' | 'scan' | 'busy' | 'expired' | 'failed'
type Result = { state: Phase, image?: string, id?: string, remaining?: number }
const phase = ref<Phase>('checking')
const image = ref('')
const remaining = ref(0)
const timer = computed(() => Math.floor(remaining.value / 60) + ':' + String(remaining.value % 60).padStart(2,'0'))
let id = ''
let version = 0
let next: ReturnType<typeof setTimeout> | undefined

const post = (body: Record<string,unknown>) => $fetch('/api/settings/cloud/baidu-login', {
  method:'POST', retry:0, cache:'no-store', keepalive:body.action === 'cancel', timeout:15000, body
}) as Promise<Result>
function cancel() {
  version++
  clearTimeout(next)
  if (id) void post({action:'cancel',id}).catch(() => {})
  image.value = id = ''
  phase.value = 'available'
}
async function request(action: 'status' | 'start' | 'poll') {
  const key = ++version
  if (action === 'status') phase.value = 'checking'
  if (action === 'start') phase.value = 'pending'
  try {
    const result = await post(action === 'poll' ? {action, id, hasImage:!!image.value} : {action})
    if (key !== version) {
      if (result.id) void post({action:'cancel', id:result.id}).catch(() => {})
      return
    }
    if (result.id) id = result.id
    phase.value = result.state
    if (result.state === 'pending' || result.state === 'scan') {
      if (result.image) image.value = 'data:image/png;base64,' + result.image
      remaining.value = result.remaining || 0
      next = setTimeout(() => request('poll'),image.value ? 1000 : 400)
      return
    }
    image.value = id = ''
    if (result.state === 'connected' && action !== 'status') emit('connected')
  } catch {
    if (key === version) { cancel(); phase.value = 'failed' }
  }
}
onMounted(() => {
  window.addEventListener('pagehide', cancel)
  void request('status')
})
onBeforeUnmount(() => {
  window.removeEventListener('pagehide',cancel)
  cancel()
})
</script>

<template>
  <div class="baidu-signin">
    <template v-if="phase === 'checking'">
      <div class="placeholder" aria-busy="true"><LoadingSkeleton variant="strip" label="Checking Netdisk sign-in" /></div>
    </template>
    <template v-else-if="phase === 'connected'">
      <p class="connected"><ActionIcon name="check" /> Baidu Netdisk connected</p>
      <button class="btn btn-primary" @click="emit('connected')"><ActionIcon name="search" /> Check for backups</button>
    </template>
    <template v-else-if="phase === 'pending' || phase === 'scan'">
      <h3>Scan with Baidu Netdisk</h3>
      <p>Open the Netdisk app on your phone, scan this code and confirm the sign-in.</p>
      <div class="qr-frame" :aria-busy="!image">
        <img v-if="image" :src="image" alt="Baidu Netdisk sign-in QR code" width="224" height="224" draggable="false">
        <span v-else role="status">Preparing code…</span>
      </div>
      <div class="qr-foot">
        <span><ActionIcon name="lock" /> {{ image ? 'Expires in ' + timer : 'Private code' }}</span>
        <button class="btn btn-quiet" @click="cancel">Cancel</button>
      </div>
    </template>
    <template v-else-if="phase === 'missing' || phase === 'busy'">
      <p v-if="phase === 'missing'">Install the QR sign-in helper on this PC or sign in with <code>BaiduPCS-Go login</code>.</p>
      <p v-else>Another sign-in is in progress. Finish it in the original tab or wait for it to expire.</p>
      <button class="btn btn-primary" @click="request('status')"><ActionIcon name="retry" /> Check connection</button>
      <NuxtLink to="/docs/hosting#baidu-netdisk-sync">Baidu setup instructions <ActionIcon name="next" /></NuxtLink>
    </template>
    <template v-else>
      <h3>Sign in with your phone</h3>
      <p v-if="phase === 'expired'" role="status">This code expired. Get a new one to continue.</p>
      <p v-else-if="phase === 'failed'" role="alert">Sign-in didn’t finish. Check the helper and try again.</p>
      <p v-else>Use the Baidu Netdisk account that owns your backup. The sign-in stays on this PC.</p>
      <button class="btn btn-primary" @click="request('start')"><ActionIcon name="qr" /> {{ phase === 'expired' ? 'Get new QR code' : 'Show QR code' }}</button>
      <button class="link" @click="request('status')">Already signed in? Check connection</button>
      <NuxtLink v-if="phase === 'failed'" to="/docs/hosting#baidu-netdisk-sync">Baidu setup instructions <ActionIcon name="next" /></NuxtLink>
    </template>
  </div>
</template>

<style scoped>
.baidu-signin { display:grid; gap:10px; font-size:.9rem; min-width:0; }
h3 { font-weight:650; font-size:1rem; }
p, .qr-foot span { color:var(--muted); font-size:.86rem; line-height:1.5; }
[role=alert] { color:#ffb0a3; }
.placeholder { min-height:115px; display:grid; align-content:center; }
.qr-frame { width:min(224px,100%); aspect-ratio:1; display:grid; place-items:center; margin:3px auto; background:var(--panel-soft); border-radius:16px; color:var(--muted); }
.qr-frame img { width:100%; border-radius:14px; background:#fff; image-rendering:pixelated; }
.qr-foot, .qr-foot span, a, .connected { display:flex; gap:6px; align-items:center; }
.qr-foot { justify-content:space-between; }
.btn, a, .link { min-height:44px; border-radius:14px; }
.btn-quiet { padding:0 18px; }
a, .link { color:var(--accent); justify-content:center; font-size:.85rem; }
.connected { color:#9ce0cc; font-weight:550; }
:deep(svg) { height:17px; width:17px; }
</style>
