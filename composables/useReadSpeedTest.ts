import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch, type ComputedRef } from 'vue'
import { useCloudSettings } from './useCloudSettings'
import { measurePing, measureRead, type CdnProbe, type HttpLatency, type ReadSample } from '~/shared/utils/read-speed-test'
import { compareReads, readHistory, type Comparison, type ReadTarget, type SpeedMode } from '~/shared/utils/read-comparison'

const historyKey = 'inkrail-read-comparisons-v1'
function emptyRun() {
  return {
    sample: undefined as ReadSample | undefined,
    latency: undefined as HttpLatency | undefined,
    loadedPing: undefined as number | undefined,
    trace: [] as Pick<ReadSample, 'speed' | 'seconds'>[],
    error: '', complete: false
  }
}

export function useReadSpeedTest(mode: ComputedRef<SpeedMode>) {
  const { data: cloud, save, refresh, saving, message, error: settingsError } = useCloudSettings()
  const targets = computed<ReadTarget[]>(() => mode.value === 'compare' ? ['cdn', 'inkrail'] : [mode.value])
  const results = reactive({ cdn: emptyRun(), inkrail: emptyRun() })
  const current = ref<ReadTarget | null>(targets.value[0]!)
  const stopped = ref(false)
  const stage = ref('Connecting')
  const measured = ref<CdnProbe['provider']>()
  const provider = computed(() => measured.value || cloud.value?.provider)
  const prepared = ref(0)
  const history = shallowRef<Comparison[]>([])
  const comparison = shallowRef<Comparison>()
  const verdict = computed(() => comparison.value && compareReads(comparison.value, settingsError.value ? null : cloud.value))
  const checking = ref(false)
  let controller: AbortController | undefined
  let pending: Promise<void> | undefined
  let waitingForFocus = false

  function stop() {
    if (!current.value) return
    waitingForFocus = false
    controller?.abort()
    stopped.value = true
    current.value = null
  }

  async function prepare(signal: AbortSignal) {
    const began = performance.now()
    const request = new AbortController()
    const cancel = () => request.abort()
    const timeout = setTimeout(cancel, 60_000)
    signal.addEventListener('abort', cancel, { once: true })
    try {
      for (;;) {
        request.signal.throwIfAborted()
        const file = await $fetch('/api/speedtest/cdn', { method: 'POST', signal: request.signal, retry: 0 })
        request.signal.throwIfAborted()
        measured.value = file.provider
        if (file.ready) {
          prepared.value = performance.now() - began
          return file
        }
        stage.value = 'Preparing test file'
        await new Promise<void>(resolve => {
          const finish = () => {
            clearTimeout(timer)
            request.signal.removeEventListener('abort', finish)
            resolve()
          }
          const timer = setTimeout(finish, 1000)
          request.signal.addEventListener('abort', finish, { once: true })
        })
      }
    } catch (error) {
      if (request.signal.aborted && !signal.aborted) throw new DOMException('CDN preparation timed out', 'TimeoutError')
      throw error
    } finally {
      clearTimeout(timeout)
      signal.removeEventListener('abort', cancel)
    }
  }

  async function run(signal: AbortSignal) {
    // Finish or cancel every stream before starting the other destination.
    for (const target of targets.value) {
      if (signal.aborted) return
      current.value = target
      stage.value = 'Connecting'
      const result = results[target]
      try {
        const file = target === 'cdn' ? await prepare(signal) : { provider: 'inkrail' as const }
        stage.value = 'Pinging'
        result.latency = await measurePing(file, signal)
        if (signal.aborted) return
        stage.value = 'Warming up'
        await measureRead(file, signal, sample => {
          if (signal.aborted) return
          result.sample = sample
          result.trace.push({ seconds: sample.seconds, speed: sample.speed })
          stage.value = sample.phase === 'warmup' ? 'Warming up' : 'Measuring'
        }, result.latency ? ms => { result.loadedPing = ms } : undefined)
        if (signal.aborted) return
        result.complete = true
      } catch (cause) {
        if (signal.aborted) return
        result.sample = undefined
        result.trace = []
        if (target === 'inkrail') {
          result.error = 'Could not read from the Inkrail server. Check your connection and try again.'
        } else {
          const failed = cause as { statusCode?: number, data?: { data?: { provider?: CdnProbe['provider'] } } }
          measured.value = failed.data?.data?.provider || measured.value
          if (failed.statusCode === 409) result.error = 'Resume backup in Settings to prepare the CDN test file.'
          else if (cause instanceof DOMException && cause.name === 'TimeoutError') result.error = 'The CDN took too long to connect. Try again.'
          else result.error = 'Could not read from the CDN. Check your connection.'
        }
      }
    }
    if (signal.aborted) return
    const { cdn, inkrail } = results
    if (cdn.complete && inkrail.complete && measured.value) {
      const pair = {
        provider: measured.value, cdn: cdn.sample!.speed, inkrail: inkrail.sample!.speed, testedAt: Date.now(),
        cdnPing: cdn.latency?.ping, inkrailPing: inkrail.latency?.ping
      }
      // The host or another tab may have changed the provider or switch.
      stage.value = 'Checking CDN settings'
      if (!saving.value) await refresh({ signal, timeout: 6000 }).catch(() => {})
      if (signal.aborted) return
      comparison.value = pair
      history.value = [pair, ...history.value].slice(0, 5)
      try { localStorage.setItem(historyKey, JSON.stringify(history.value)) } catch {}
    }
    current.value = null
  }

  function start() {
    controller?.abort()
    controller = new AbortController()
    const { signal } = controller
    results.cdn = emptyRun()
    results.inkrail = emptyRun()
    current.value = targets.value[0]!
    stage.value = 'Connecting'
    prepared.value = 0
    measured.value = undefined
    comparison.value = undefined
    stopped.value = false
    message.value = ''
    waitingForFocus = document.hidden
    if (waitingForFocus) { stage.value = 'Ready'; return }
    pending = Promise.resolve(pending).then(() => run(signal))
  }

  async function applyAdvice() {
    const action = verdict.value?.action
    if (checking.value || saving.value || (action !== 'enable' && action !== 'disable')) return
    checking.value = true
    try {
      // Do not apply a result to a different provider, or invert a switch
      // that has already been changed in the header or on another device.
      await refresh({ timeout: 6000 })
      if (action === verdict.value?.action && !saving.value) await save({ cdn: action === 'enable' })
    } catch {
      message.value = 'Could not verify the current CDN settings. Try again.'
    } finally { checking.value = false }
  }

  function onVisibility() {
    if (document.hidden) stop()
    else if (waitingForFocus) start()
  }
  onMounted(() => {
    try { history.value = readHistory(localStorage.getItem(historyKey)) } catch {}
    document.addEventListener('visibilitychange', onVisibility)
    start()
  })
  watch(mode, start)
  onBeforeUnmount(() => {
    document.removeEventListener('visibilitychange', onVisibility)
    controller?.abort()
  })

  return {
    cloud, saving, message, checking, applyAdvice, results, targets, current, stage, stopped,
    prepared, provider, history, verdict, start, stop
  }
}
