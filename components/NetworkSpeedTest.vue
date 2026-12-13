<script setup lang="ts">
import { computed, ref, onBeforeUnmount, onMounted } from 'vue'
import { downloadEstimate, type SpeedSample } from '~/shared/utils/download-estimate'
import { measureLatency, uploadProbe, type InkrailResult } from '~/shared/utils/inkrail-probes'

const props = defineProps<{ inkrail: boolean }>()
type Direction = 'download' | 'upload'
type Reading = { speed: number, stable: boolean, trace: number[], seconds: number, bytes: number }
const fresh = (): Reading => ({ speed: 0, stable: false, trace: [], seconds: 0, bytes: 0 })
const direction = ref<Direction>('download')
const reading = ref<Reading>(fresh())
const down = ref<Reading>()
const up = ref<Reading>()
const latency = ref<number>()
const jitter = ref<number>()
const history = ref<InkrailResult[]>([])
const source = computed(() => props.inkrail ? 'Inkrail' : 'Baidu')
const phase = ref('Connecting')
const error = ref('')
const active = ref(false)
const details = ref(false)
const fileUrl = ref('')
let run: AbortController | undefined
const chart = computed(() => {
  const points = reading.value.trace
  const max = Math.max(1, ...points) * 1.12
  return points.map((n, i) => `${300*i/Math.max(1, points.length-1)},${46-44*n/max}`).join(' ')
})
const display = computed(() => {
  const speed = reading.value.speed
  if (!speed) return '—'
  const value = speed >= 1000 ? speed / 1000 : speed
  return value.toLocaleString(undefined, { maximumFractionDigits: value < 10 ? 2 : value < 100 ? 1 : 0 })
})
function stop() {
  if (!active.value) return
  phase.value = 'Test stopped'
  run?.abort()
}
async function getFile(signal: AbortSignal) {
  if (props.inkrail) {
    const probe = await measureLatency(signal)
    latency.value = probe.latency
    jitter.value = probe.jitter
    return 16 * 1024 * 1024
  }
  while (true) {
    const file = await $fetch('/api/speedtest/baidu', { signal })
    if (file.ready && file.url) {
      fileUrl.value = file.url
      return file.bytes
    }
    await new Promise(resolve => setTimeout(resolve, 1500))
    signal.throwIfAborted()
  }
}

async function measure(kind: Direction, size: number, signal: AbortSignal) {
  signal.throwIfAborted()
  direction.value = kind
  reading.value = fresh()
  phase.value = 'Warming up'
  const transfer = new AbortController()
  const cancel = () => transfer.abort()
  signal.addEventListener('abort', cancel, { once: true })
  let total = 0, request = 0, stableSince = 0
  let finished = false
  const started = performance.now()
  let lastByte = started
  const samples: SpeedSample[] = [{ ms: 0, bytes: 0 }]
  const payload = kind === 'upload' ? new Uint8Array(2 * 1024 * 1024) : undefined
  function progress(amount: number) {
    total += amount
    lastByte = performance.now()
  }
  async function stream() {
    while (!transfer.signal.aborted) {
      if (payload) {
        await uploadProbe(payload, transfer.signal, progress)
        continue
      }
      const id = request++
      const offset = props.inkrail ? 0 : id % 4096
      const url = props.inkrail ? `/api/speedtest/download?bytes=${size}&stream=${id}` : fileUrl.value
      const response = await fetch(url, { headers: props.inkrail ? {} : { Range: `bytes=${offset}-` }, cache: 'no-store', credentials: props.inkrail ? 'same-origin' : 'omit', referrerPolicy: 'no-referrer', signal: transfer.signal })
      if (!response.ok || !response.body) throw new Error(`${source.value} returned HTTP ${response.status}`)
      const reader = response.body.getReader()
      let received = 0
      while (true) {
        const chunk = await reader.read()
        if (chunk.done) break
        received += chunk.value.byteLength
        progress(chunk.value.byteLength)
      }
      if (received !== size - (response.status === 206 ? offset : 0)) throw new Error('Incomplete download.')
    }
  }
  const timer = setInterval(() => {
    const now = performance.now(), ms = now - started
    if (now - lastByte > 12000) { cancel(); return }
    samples.push({ ms, bytes: total })
    const estimate = downloadEstimate(samples)
    const result = reading.value
    result.bytes = total
    result.seconds = ms / 1000
    result.speed = estimate.live
    result.trace.push(estimate.live)
    phase.value = ms < 3000 ? 'Warming up' : 'Measuring ' + kind
    stableSince = estimate.stable ? stableSince || now : 0
    result.stable = !!stableSince && now - stableSince >= 2000
    if (result.stable || ms >= 45000) {
      result.speed = estimate.sustained
      finished = true
      cancel()
    }
  }, 500)
  try {
    await Promise.all(Array.from({ length: 4 }, stream))
  } catch (cause) {
    if (!transfer.signal.aborted) throw cause
  } finally {
    clearInterval(timer)
    cancel()
    signal.removeEventListener('abort', cancel)
  }
  signal.throwIfAborted()
  if (!finished) throw new Error('No transfer progress for 12 seconds. Try again.')
  return reading.value
}

async function start() {
  if (active.value) return
  run = new AbortController()
  const signal = run.signal
  active.value = true
  phase.value = 'Connecting to ' + source.value
  error.value = fileUrl.value = ''
  down.value = up.value = undefined
  latency.value = jitter.value = undefined
  direction.value = 'download'
  reading.value = fresh()
  const timeout = setTimeout(() => {
    error.value = 'Connection timed out. Try again.'
    phase.value = 'Test interrupted'
    run?.abort()
  }, 60000)
  try {
    const size = await getFile(signal)
    clearTimeout(timeout)
    down.value = await measure('download', size, signal)
    if (props.inkrail) {
      up.value = await measure('upload', size, signal)
      const result = { download: down.value.speed, upload: up.value.speed, latency: latency.value!, jitter: jitter.value!, testedAt: new Date().toISOString(), host: location.host }
      history.value = [result, ...history.value].slice(0, 5)
      try { localStorage.setItem('inkrail-speedtest-history', JSON.stringify(history.value)) } catch {}
    }
    direction.value = 'download'
    reading.value = down.value
    phase.value = down.value.stable ? 'Stable download speed' : 'Average download · variable connection'
  } catch (cause) {
    if (!signal.aborted) {
      error.value = !props.inkrail && cause instanceof Error && cause.message.includes('/api/speedtest/baidu')
        ? 'Baidu could not start the download. Check the server’s Baidu sign-in or test the Inkrail connection.'
        : cause instanceof Error ? cause.message : 'Connection failed'
      phase.value = 'Test interrupted'
    }
  } finally {
    clearTimeout(timeout)
    active.value = false
  }
}
onMounted(() => {
  if (props.inkrail) {
    try { history.value = JSON.parse(localStorage.getItem('inkrail-speedtest-history') || '[]').slice(0, 5) } catch {}
  }
  void start()
})
onBeforeUnmount(stop)
</script>

<template>
  <section class="meter mx-auto flex max-w-3xl flex-col items-center px-5 pb-12 text-center">
    <h1 class="font-serif text-3xl">{{ source }} {{ direction }} speed</h1>
    <div class="my-3 flex items-baseline justify-center gap-3">
      <span class="reading font-semibold text-white">{{ display }}</span>
      <span class="text-xl text-muted sm:text-3xl">{{ reading.speed >= 1000 ? 'Gbps' : 'Mbps' }}</span>
    </div>
    <p class="flex items-center gap-2 text-sm" role="status"><span class="h-2 w-2 rounded-full" :class="active ? 'bg-gold' : reading.stable ? 'bg-emerald-400' : 'bg-white/40'"></span>{{ phase }}</p>
    <svg viewBox="0 0 300 48" class="mt-6 h-12 w-full max-w-[300px] text-gold" :aria-label="direction + ' speed over time'" role="img">
      <path d="M0 46H300" stroke="currentColor" opacity=".2" />
      <polyline :points="chart" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" />
    </svg>
    <p v-if="inkrail && direction === 'upload' && down" class="mt-3 text-sm">Download · {{ down.speed.toFixed(1) }} Mbps</p>
    <p v-if="up" class="mt-3 text-sm">Upload · {{ up.speed.toFixed(1) }} Mbps · {{ up.stable ? 'stable' : 'variable' }}</p>
    <p v-if="error" role="alert" class="mt-4 text-sm text-[#efa58b]">{{ error }}</p>
    <div class="mt-6 flex gap-3">
      <button v-if="active" class="btn btn-quiet rounded-full px-6" @click="stop">Stop test</button>
      <button v-else class="btn btn-primary rounded-full px-6" @click="start">Test again</button>
      <button class="btn btn-quiet rounded-full px-5" :aria-expanded="details" aria-controls="meter-details" @click="details = !details">{{ details ? 'Hide details' : 'Show details' }}</button>
    </div>
    <div v-if="details" id="meter-details" class="mt-6 w-full max-w-md rounded-2xl border border-white/10 p-5 text-left text-sm">
      <dl class="grid grid-cols-2 gap-4 tabular-nums">
        <div><dt class="text-muted">{{ direction === 'upload' ? 'Data sent' : 'Data received' }}</dt><dd>{{ (reading.bytes / 1048576).toFixed(1) }} MiB</dd></div>
        <div><dt class="text-muted">{{ direction === 'upload' ? 'Upload' : 'Download' }} duration</dt><dd>{{ reading.seconds.toFixed(1) }} s</dd></div>
        <div v-if="latency !== undefined"><dt class="text-muted">Latency</dt><dd>{{ latency.toFixed(1) }} ms</dd></div>
        <div v-if="jitter !== undefined"><dt class="text-muted">Jitter</dt><dd>{{ jitter.toFixed(1) }} ms</dd></div>
      </dl>
      <p class="mt-4 text-muted">Each measurement runs for up to 45 seconds. The result averages the last 12 seconds after warm-up.</p>
      <a v-if="fileUrl" class="mt-3 inline-block text-gold underline" :href="fileUrl" referrerpolicy="no-referrer">Download the 16 MiB test file</a>
      <div v-if="inkrail && history.length" class="mt-4 border-t border-white/10 pt-3"><h2 class="font-semibold">Recent tests</h2>
        <p v-for="item in history" :key="item.testedAt" class="mt-2 text-xs">{{ new Date(item.testedAt).toLocaleString() }} · ↓ {{ item.download.toFixed(1) }} · ↑ {{ item.upload.toFixed(1) }} Mbps</p>
      </div>
    </div>
  </section>
</template>
<style scoped>
.meter { padding-top: clamp(2rem,8vh,5rem); }
.reading { font-size: clamp(4.25rem,18vw,9.5rem); line-height: 1; letter-spacing: -.065em; font-variant-numeric: tabular-nums; }
</style>
