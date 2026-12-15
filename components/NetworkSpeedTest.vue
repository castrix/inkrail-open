<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { useReadSpeedTest } from '~/composables/useReadSpeedTest'
import { readLimitMiB, readLimitSeconds } from '~/shared/utils/read-speed-test'
import { closePercent, type SpeedMode } from '~/shared/utils/read-comparison'

const props = defineProps<{ mode: SpeedMode }>()
const {
  cloud, saving, message, checking, applyAdvice, results, targets, current, stage, stopped,
  prepared, provider, history, verdict, start, stop
} = useReadSpeedTest(computed(() => props.mode))
const details = ref(false)
const measurements = ref<HTMLTableElement>()
async function toggleDetails() {
  details.value = !details.value
  if (!details.value) return
  await nextTick()
  measurements.value?.scrollIntoView({
    block: 'nearest', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
  })
}
const labels = { compare: 'Compare', cdn: 'CDN', inkrail: 'Inkrail server' }
const providers = { r2: 'Cloudflare R2', baidu: 'Baidu Netdisk' }
const destinations = [
  { mode: 'compare', to: '/speedtest' }, { mode: 'cdn', to: '/speedtest?target=cdn' },
  { mode: 'inkrail', to: '/speedtest?target=inkrail' }
] as const
const paired = computed(() => props.mode === 'compare')
const errors = computed(() => targets.value.map(target => results[target].error).filter(Boolean))
const used = computed(() => targets.value.reduce((sum, t) => sum + (results[t].sample?.bytes || 0), 0) / 1048576)
const progress = computed(() => {
  if (!current.value) return ''
  const prefix = paired.value ? (current.value === 'cdn' ? '1 of 2' : '2 of 2') + ' · ' : ''
  if (stage.value === 'Preparing test file' || stage.value === 'Checking CDN settings') return prefix + stage.value
  return prefix + labels[current.value] + ' · ' + stage.value
})
const summary = computed(() => {
  const v = verdict.value
  if (!v) return ''
  if (v.close) return 'Speeds are similar'
  const advantage = v.ratio >= 2 ? v.ratio.toFixed(1) + '× as fast' : Math.round((v.ratio - 1) * 100) + '% faster'
  return (v.faster === 'cdn' ? 'CDN' : 'Inkrail') + ' is ' + advantage
})
const canSwitch = computed(() => verdict.value?.action === 'enable' || verdict.value?.action === 'disable')
const single = computed(() => results[targets.value[0]!].sample)
const advice = {
  unknown: 'Check your CDN settings before switching.',
  changed: 'CDN provider changed. Test again to compare.',
  close: 'Keep your current setting.',
  current: 'You’re using the faster connection.',
  stream: 'CDN is required for cloud-only books.',
  importing: 'Wait for the library import to finish.',
  enable: 'CDN is off for all devices.',
  disable: 'CDN is on for all devices.'
} as const
function display(mbps?: number) {
  if (!mbps) return '—'
  const speed = mbps / 8
  if (speed < 0.01) return '<0.01'
  return speed.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: speed < 10 ? 2 : speed < 100 ? 1 : 0 })
}
function latency(ms?: number) {
  if (ms === undefined) return '—'
  if (ms < 1) return '<1 ms'
  return Number(ms.toFixed(ms < 10 ? 1 : 0)) + ' ms'
}
function stamp(ms: number) {
  return new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}
</script>

<template>
  <section class="speed-test" :class="{ paired }" aria-labelledby="read-test-title">
    <header class="title">
      <h1 id="read-test-title">{{ paired ? 'Read speed' : mode === 'cdn' ? 'CDN read speed' : 'Inkrail read speed' }}</h1>
      <NuxtLink v-if="mode !== 'inkrail'" class="source" to="/settings#cdn">
        <ActionIcon name="cloud" /> {{ provider ? providers[provider] : 'CDN settings' }} <ActionIcon name="next" />
      </NuxtLink>
    </header>
    <nav aria-label="Speed test destination">
      <NuxtLink v-for="item in destinations" :key="item.mode" :to="item.to" :aria-current="mode === item.mode ? 'page' : undefined">{{ labels[item.mode] }}</NuxtLink>
    </nav>

    <div class="readings">
      <div v-for="target in targets" :key="target" class="meter" :class="[target, { waiting: current && !results[target].sample && current !== target }]" :data-target="target">
        <div v-if="paired" class="label">
          <ActionIcon v-if="target === 'cdn'" name="cloud" />
          <svg v-else aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
            <rect x="3" y="4" width="18" height="7" rx="2.3" /><rect x="3" y="13" width="18" height="7" rx="2.3" /><path d="M6.5 7.5h.5M6.5 16.5h.5" />
          </svg>
          {{ labels[target] }}
        </div>
        <div class="value" :class="{ testing: current === target }">
          <strong>{{ display(results[target].sample?.speed) }}</strong>
          <span>MB/s</span>
        </div>
        <div class="secondary">{{ results[target].error ? 'Unavailable' : (results[target].sample?.speed?.toFixed(2) || '—') + ' Mbps' }}</div>
        <div class="ping" :class="{ probing: current === target && stage === 'Pinging' }">
          <svg viewBox="0 0 22 18" aria-hidden="true"><path d="M1 10h5l3-8 4 14 3-8 2 2h3" /></svg>
          <span>Ping</span> <b>{{ latency(results[target].latency?.ping) }}</b>
        </div>
      </div>
    </div>

    <ReadSpeedChart :targets="targets" :results="results" :current="current" />
    <div class="feedback" role="status">
      <template v-if="current">
        <div class="note">
          <div class="stage" :class="current"><i />{{ progress }}</div>
          <span aria-live="off">{{ used.toFixed(1) }} MiB read · Up to {{ targets.length * readLimitMiB }} MiB</span>
        </div>
      </template>
      <div v-else-if="stopped" class="note">
        <b>Test stopped</b>
        <span>{{ paired ? 'Finish both reads to compare speeds.' : 'Test again for a complete reading.' }}</span>
      </div>
      <template v-else-if="errors.length">
        <div class="note">
          <b>{{ paired ? 'Comparison incomplete' : 'Test interrupted' }}</b>
          <span role="alert">{{ errors.join(' ') }}</span>
        </div>
        <NuxtLink v-if="results.cdn.error" class="btn btn-quiet apply" to="/settings#cdn">CDN settings</NuxtLink>
      </template>
      <template v-else-if="verdict">
        <div class="note">
          <b><ActionIcon v-if="verdict.action === 'current'" name="check" /> {{ summary }}</b>
          <span>{{ advice[verdict.action] }}</span>
        </div>
        <button v-if="canSwitch" class="btn btn-primary apply" type="button" :disabled="checking || !!saving" @click="applyAdvice">
          {{ checking ? 'Saving…' : verdict.action === 'enable' ? 'Enable CDN' : 'Disable CDN' }}
        </button>
        <NuxtLink v-if="verdict.action === 'stream'" to="/cloud-backup" class="btn btn-quiet apply">Manage</NuxtLink>
      </template>
      <div v-else-if="single" class="note">
        <b><ActionIcon name="check" /> {{ single.phase === 'stable' ? 'Stable read speed' : 'Average read speed' }}</b>
        <span>{{ used.toFixed(1) }} MiB read in {{ single.seconds.toFixed(2) }} s</span>
      </div>
    </div>

    <p v-if="message" role="alert" class="problems">{{ message }}</p>
    <div class="controls">
      <button v-if="current" type="button" class="btn btn-quiet" @click="stop">
        <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="3" fill="currentColor" /></svg> Stop test
      </button>
      <button v-else type="button" class="btn" :class="canSwitch ? 'btn-quiet' : 'btn-primary'" :disabled="checking" @click="start"><ActionIcon name="retry" /> Test again</button>
      <button type="button" class="btn btn-quiet" :aria-expanded="details" aria-controls="read-details" @click="toggleDetails">
        {{ details ? 'Hide details' : 'Show details' }} <ActionIcon name="down" :class="{ up: details }" />
      </button>
    </div>

    <div v-show="details" id="read-details">
      <table ref="measurements" aria-label="Read measurements">
        <thead><tr><th scope="col">Test details</th><th v-for="target in targets" :key="target" scope="col" :class="target">{{ labels[target] }}</th></tr></thead>
        <tbody>
          <tr><th scope="row">Data received</th><td v-for="t in targets" :key="t">{{ results[t].sample ? (results[t].sample!.bytes / 1048576).toFixed(1) + ' MiB' : '—' }}</td></tr>
          <tr><th scope="row">Read duration</th><td v-for="t in targets" :key="t">{{ results[t].sample ? results[t].sample!.seconds.toFixed(2) + ' s' : '—' }}</td></tr>
          <tr><th scope="row">Idle ping</th><td v-for="t in targets" :key="t">{{ latency(results[t].latency?.ping) }}</td></tr>
          <tr><th scope="row">Loaded ping</th><td v-for="t in targets" :key="t">{{ latency(results[t].loadedPing) }}</td></tr>
          <tr><th scope="row">Jitter</th><td v-for="t in targets" :key="t">{{ latency(results[t].latency?.jitter) }}</td></tr>
          <tr><th scope="row">First byte</th><td v-for="t in targets" :key="t">{{ latency(results[t].sample?.bytes ? results[t].sample!.firstByte : undefined) }}</td></tr>
          <tr><th scope="row">Parallel reads</th><td v-for="t in targets" :key="t">{{ results[t].sample?.streams || '—' }}</td></tr>
        </tbody>
      </table>
      <p>Ping measures an HTTP round trip before and during the read. Jitter shows how much idle ping varies. Lower is better.</p>
      <p v-if="paired">Each connection runs separately for up to {{ readLimitSeconds }} seconds or {{ readLimitMiB }} MiB. Differences under {{ closePercent }}% count as a tie.</p>
      <p v-else>Reads run for up to {{ readLimitSeconds }} seconds or {{ readLimitMiB }} MiB. The test ends early when speed settles.</p>
      <p v-if="mode !== 'inkrail'">CDN link preparation{{ prepared ? ' (' + (prepared / 1000).toFixed(2) + ' s)' : '' }} is excluded. <template v-if="cloud">CDN is {{ cloud.cdn ? 'on' : 'off' }}.</template></p>
      <table v-if="history.length && paired" class="history" aria-label="Recent comparisons on this device in megabytes per second">
        <caption>Recent comparisons <span>MB/s</span></caption>
        <thead><tr><th scope="col">This device</th><th scope="col" class="cdn">CDN</th><th scope="col" class="inkrail">Inkrail server</th></tr></thead>
        <tbody>
          <tr v-for="item in history" :key="item.testedAt">
            <th scope="row">{{ providers[item.provider] }}<small>{{ stamp(item.testedAt) }}</small></th>
            <td v-for="t in targets" :key="t">
              {{ display(item[t]) }}
              <small v-if="item.cdnPing !== undefined || item.inkrailPing !== undefined">{{ latency(t === 'cdn' ? item.cdnPing : item.inkrailPing) }}</small>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<style scoped>
.speed-test {
  --server:#93dece;
  width:min(100%,488px); margin-inline:auto; padding:clamp(14px,3.5svh,40px) 18px 32px;
  color:var(--text); text-align:center; font-variant-numeric:tabular-nums;
}
.speed-test :is(nav a,button) { -webkit-user-select:none; user-select:none; -webkit-tap-highlight-color:transparent; }
.speed-test :is(button,a):active { opacity:.78; }
.title,.source,nav a,.label,.value,.stage,.feedback,.controls { display:flex; align-items:center; justify-content:center; }
.title { min-height:44px; margin-bottom:14px; gap:8px; }
.title:has(.source) { justify-content:space-between; }
.title h1 { font:500 clamp(1.46rem,6.6vw,2rem)/1.15 var(--display); letter-spacing:-.04em; text-align:left; }
.source { gap:6px; min-height:44px; font-size:.83rem; font-weight:600; color:var(--accent); }
.source :deep(svg:first-child),.label :deep(svg) { width:18px; height:18px; }
.source :deep(svg:last-child) { width:13px; }
nav { padding:4px; border-radius:16px; background:var(--panel); display:grid; grid-template-columns:1fr .76fr 1.24fr; }
nav a { min-height:44px; border-radius:12px; font-size:.87rem; color:var(--muted); font-weight:550; }
nav [aria-current] { background:var(--accent-soft); color:var(--accent); }
.readings { display:flex; margin:clamp(18px,3.8svh,48px) 0 clamp(14px,2.8svh,32px); align-items:center; }
.meter { min-width:0; flex:1; }
.meter + .meter { border-left:1px solid var(--line); }
.cdn { color:var(--accent); }
.inkrail { color:var(--server); }
.label,.stage { gap:6px; font-size:.88rem; font-weight:600; }
.value { align-items:baseline; margin:10px auto 6px; gap:8px; color:var(--text); }
.value.testing { color:inherit; }
.value strong { font-size:clamp(3.65rem,18vw,6.5rem); line-height:1.06; letter-spacing:-.065em; font-weight:650; }
.value span { font-size:clamp(1rem,5vw,1.45rem); font-weight:500; }
.paired .value { gap:5px; }
.paired .value strong { font-size:clamp(1.95rem,10.5vw,3.18rem); }
.paired .value span { font-size:.83rem; }
.secondary,.note span,#read-details { color:var(--muted); font-size:.82rem; line-height:1.45; }
.ping { display:flex; gap:5px; align-items:center; justify-content:center; margin-top:7px; min-height:20px; font-size:.8rem; }
.ping svg { width:16px; height:15px; fill:none; stroke:currentColor; stroke-width:1.8; stroke-linecap:round; stroke-linejoin:round; }
.ping span { color:var(--muted); }
.ping b { font-weight:600; }
.waiting { opacity:.7; }
.feedback { gap:10px; background:var(--panel); border:1px solid var(--line); margin:clamp(12px,2.3svh,24px) auto 0; min-height:80px; padding:12px 14px; border-radius:18px; }
.feedback:has(.apply) { text-align:left; justify-content:space-between; }
.note { display:grid; gap:4px; }
.note b { font-size:.98rem; font-weight:620; line-height:1.25; letter-spacing:-.015em; }
.note b :deep(svg) { color:var(--server); stroke-width:2.4px; }
.note span { font-size:.8rem; }
.stage i { width:7px; height:7px; background:currentColor; border-radius:50%; margin-right:3px; }
.speed-test .btn { min-height:44px; border-radius:999px; font-size:.86rem; padding:8px 10px; gap:6px; }
.speed-test .apply { flex:none; padding-inline:14px; }
.controls { gap:10px; margin:16px auto 0; }
.controls button { flex:1; }
.controls :deep(svg) { width:16px; height:16px; }
.up { transform:rotate(180deg); }
.problems { margin:12px auto; color:#ffc1ab; max-width:340px; font-size:.85rem; }
#read-details { border-top:1px solid var(--line); margin:22px 0 0; padding-top:12px; text-align:left; }
table { width:100%; text-align:right; scroll-margin-block:12px; }
th,td { padding:6px 0; }
th { font-weight:500; }
th:first-child { text-align:left; }
td,thead th:first-child,caption { color:var(--text); font-weight:600; }
table small { display:block; font-size:.72rem; color:var(--muted); font-weight:450; }
#read-details p { margin-top:8px; font-size:.78rem; }
.history { margin-top:18px; }
caption { text-align:left; font-size:.95rem; padding:14px 0 6px; border-top:1px solid var(--line); }
caption span { font-size:.79rem; float:right; color:var(--muted); }
.history tbody tr { border-top:1px solid var(--line); }
@media (max-width:365px) {
  .speed-test { padding-inline:12px; }
  .title h1 { font-size:1.3rem; }
  .source,.speed-test .btn,.label,nav a { font-size:.78rem; gap:4px; }
  .speed-test .btn { padding-inline:8px; }
  .paired .value span,.secondary,#read-details,.note span { font-size:.74rem; }
  .feedback { padding:10px; }
  .note b { font-size:.88rem; }
}
@media (max-height:700px) {
  .speed-test { padding-top:8px; }
  .title { margin-bottom:6px; }
  .readings { margin-block:16px; }
}
@media (max-height:600px) {
  .feedback { min-height:68px; padding-block:7px; }
  .ping { margin-top:3px; }
  .value { margin-block:6px 3px; }
  .controls { margin-top:10px; }
  .readings { margin-block:12px; }
}
@media (hover:hover) and (pointer:fine) {
  nav a:hover,.source:hover { color:var(--text); }
}
@media (prefers-reduced-motion:no-preference) {
  .stage i { animation:read-pulse 1.3s infinite; }
  .ping.probing svg { animation:ping-wave .9s ease-in-out infinite; }
  @keyframes ping-wave { 50% { opacity:.5; transform:scaleY(.55); } }
  @keyframes read-pulse { 50% { box-shadow:0 0 0 5px color-mix(in srgb,currentColor 13%,transparent); } }
}
</style>
