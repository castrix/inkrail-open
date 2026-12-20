import { computed, ref, shallowRef, watch, nextTick, onMounted, onBeforeUnmount, type Ref } from 'vue'
import type { ReelEntry } from '~/shared/utils/reels'

const autoFlipKey = 'inkrail:reel-auto-flip'

export function useReelPlayer(active: Ref<ReelEntry | undefined>, covered: Ref<boolean>, notify: (text: string) => void) {
  const root = ref<HTMLElement>()
  const current = shallowRef<HTMLVideoElement>()
  const paused = ref(false), muted = ref(true), clean = ref(false)
  const framing = ref<boolean>(), viewport = ref(0)
  const nativeFullscreen = ref(false), fullscreen = ref(false)
  const autoFlip = ref(false)
  const decoded = shallowRef(new Map<string, number>())
  const ratioOf = (item: ReelEntry, ratios = decoded.value) =>
    ratios.get(item.id) || (item.height ? item.width / item.height : 0)
  const ratio = computed(() => active.value ? ratioOf(active.value) : 0)
  // Auto Flip follows the viewer's preference across clips, independently of fullscreen.
  const wideInPortrait = computed(() => ratio.value > 1 && viewport.value > 0 && viewport.value < 1)
  const turned = computed(() => autoFlip.value && wideInPortrait.value)
  const canExpand = computed(() => nativeFullscreen.value || wideInPortrait.value || fullscreen.value)
  function toggleAutoFlip() {
    autoFlip.value = !autoFlip.value
    try { localStorage.setItem(autoFlipKey, String(autoFlip.value)) } catch { /* Keep the in-memory choice. */ }
    notify(autoFlip.value ? 'Auto Flip on' : 'Auto Flip off')
  }
  function syncAutoFlip(event: StorageEvent) {
    if (event.key === autoFlipKey || event.key === null) autoFlip.value = event.newValue === 'true'
  }
  function measure(clip: ReelEntry, el: HTMLVideoElement) {
    if (!el.videoWidth || !el.videoHeight || videos.get(clip.id) !== el) return
    const size = el.videoWidth / el.videoHeight
    if (size !== ratioOf(clip)) decoded.value = new Map(decoded.value).set(clip.id, size)
  }
  function shouldFill(aspect: number, view: number, override?: boolean) {
    if (override !== undefined) return override
    if (!aspect || aspect >= 1 || view >= 1) return false
    const scale = view / aspect
    return scale >= .8 && scale <= 1.25
  }
  // Give every mounted video its own framing before any part of it scrolls
  // into view. The source supplies the initial dimensions, the decoder wins.
  const videoClass = computed(() => {
    const view = viewport.value, ratios = decoded.value, override = framing.value
    const rotate = autoFlip.value && view > 0 && view < 1
    return (clip: ReelEntry) => {
      const aspect = ratioOf(clip, ratios)
      return { 'clip-turned': rotate && aspect > 1, 'clip-fill': shouldFill(aspect, view, override) }
    }
  })
  const fill = computed({
    get: () => shouldFill(ratio.value, viewport.value, framing.value),
    set: value => { framing.value = value }
  })
  let resize: ResizeObserver | undefined
  const quality = ref<'hd' | 'sd'>('hd')
  const elapsed = ref(0), duration = ref(0), seeking = ref(false)
  const waiting = ref(false), problem = ref(false), hidden = ref(false)
  const lowData = ref(false)
  const playing = ref(false)
  const preloadNearby = computed(() => playing.value && !hidden.value && !lowData.value && !covered.value)
  const videos = new Map<string, HTMLVideoElement>()
  let restoreAt = 0, verifyAt = 0, attempt = 0
  function localPlayback(clip: ReelEntry) {
    return !!(clip.local.downloaded && clip.local.pageId)
  }
  function attach(id: string, node: unknown) {
    if (node instanceof HTMLVideoElement) videos.set(id, node)
    else {
      const old = videos.get(id)
      if (old) {
        old.pause()
        old.removeAttribute('src')
        old.load()
      }
      videos.delete(id)
      decoded.value.delete(id)
    }
  }
  function updateTime(event: Event, clip?: ReelEntry) {
    if (event.target instanceof HTMLVideoElement) {
      // A paused WebKit video can report the poster's aspect ratio during
      // layout changes. Retire the poster as soon as a video frame is ready.
      if (event.type === 'loadeddata') event.target.removeAttribute('poster')
      if (clip) measure(clip, event.target)
    }
    const el = current.value
    if (!el || event.target !== el) return
    if (Number.isFinite(el.duration)) duration.value = el.duration
    if (restoreAt && el.readyState >= 1 && duration.value) {
      verifyAt = Math.min(restoreAt, duration.value)
      restoreAt = 0
      el.currentTime = verifyAt
    } else if (event.type === 'seeked' && verifyAt && !el.seeking) {
      // WebKit can report the requested time, then finish the first seek at
      // zero after a src change. Verify its final frame and retry only once.
      const target = verifyAt
      verifyAt = 0
      if (Math.abs(el.currentTime - target) > .3) el.currentTime = target
    }
    if (!seeking.value) elapsed.value = el.currentTime
  }
  function updateStatus(event: Event) {
    if (event.target !== current.value) return
    if (event.type === 'playing') playing.value = true
    else if (event.type === 'loadstart' || event.type === 'error') playing.value = false
    if (event.type === 'error') {
      problem.value = true
      clean.value = false
      waiting.value = false
    } else if (event.type === 'waiting' || event.type === 'loadstart') waiting.value = true
    else if (event.type === 'playing' || event.type === 'canplay') {
      waiting.value = problem.value = false
    }
  }
  async function sync() {
    const el = current.value
    const version = ++attempt
    if (!el) return
    if (covered.value || paused.value || hidden.value) {
      el.pause()
      return
    }
    el.muted = muted.value
    try { await el.play() } catch (error: any) {
      if (version !== attempt || error?.name === 'AbortError') return
      if (!muted.value && error?.name === 'NotAllowedError') {
        muted.value = true
        notify('Tap sound to unmute')
        void sync()
        return
      }
      if (error?.name === 'NotAllowedError') paused.value = true
      else problem.value = true
      waiting.value = clean.value = false
    }
  }
  watch(() => active.value?.id, async id => {
    ++attempt
    playing.value = false
    current.value?.pause()
    current.value = undefined
    paused.value = seeking.value = problem.value = false
    waiting.value = !!id
    verifyAt = restoreAt = elapsed.value = 0
    duration.value = active.value?.duration ?? 0
    if (!id) return
    await nextTick()
    if (active.value?.id !== id) return
    const el = current.value = videos.get(id)
    if (el) {
      // An adjacent clip may already have its metadata or an error before it becomes current.
      if (el.error) el.load()
      if (el.readyState >= 1) {
        el.currentTime = 0
        if (Number.isFinite(el.duration)) duration.value = el.duration
      }
      void sync()
    }
  }, { immediate: true })
  // A completed or removed download changes the URL without changing the slide.
  // Capture the playhead before Vue replaces src, then seek on loadedmetadata.
  watch(active, async (clip, previous) => {
    const el = current.value
    if (!el || !clip || !previous || previous.id !== clip.id || localPlayback(previous) === localPlayback(clip)) return
    ++attempt
    verifyAt = 0
    restoreAt = el.currentTime || elapsed.value
    playing.value = problem.value = false
    waiting.value = true
    await nextTick()
    if (el === current.value) void sync()
  })
  watch([covered, hidden, paused], () => { void sync() }, { flush: 'sync' })
  function toggleSound() {
    if (!active.value?.hasAudio) return
    muted.value = !muted.value
    if (current.value) current.value.muted = muted.value
  }
  function togglePlay() {
    if (problem.value) return retry()
    paused.value = !paused.value
  }
  function seek(time: number) {
    const el = current.value
    if (!el || !duration.value) return
    verifyAt = restoreAt = 0
    elapsed.value = Math.min(duration.value, Math.max(0, time))
    if (el.readyState) el.currentTime = elapsed.value
    else restoreAt = elapsed.value
  }
  function scrub(event: Event) { seek((event.target as HTMLInputElement).valueAsNumber) }
  function retry() {
    const el = current.value
    if (!el) return
    problem.value = false
    waiting.value = true
    restoreAt = elapsed.value
    el.load()
    if (paused.value) paused.value = false
    else void sync()
  }
  async function changeQuality() {
    restoreAt = elapsed.value
    quality.value = quality.value === 'hd' ? 'sd' : 'hd'
    problem.value = false
    await nextTick()
    void sync()
  }
  function visibility() { hidden.value = document.hidden }
  function expanded() {
    fullscreen.value = document.fullscreenElement === root.value
  }
  async function expand() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else if (fullscreen.value) fullscreen.value = false
      else if (nativeFullscreen.value) await root.value?.requestFullscreen()
      else if (wideInPortrait.value) fullscreen.value = true
    } catch {
      // iPhone browsers can restrict native fullscreen to a standalone video.
      // Keep the inline feed, swipe navigation and controls in the full viewport.
      if (wideInPortrait.value && !document.fullscreenElement) fullscreen.value = true
      else notify('Fullscreen unavailable in this browser')
    }
  }
  onMounted(() => {
    try { autoFlip.value = localStorage.getItem(autoFlipKey) === 'true' } catch { /* Storage can be disabled. */ }
    window.addEventListener('storage', syncAutoFlip)
    resize = new ResizeObserver(([entry]) => {
      if (entry && entry.contentRect.height) viewport.value = entry.contentRect.width / entry.contentRect.height
    })
    if (root.value) {
      if (root.value.clientHeight) viewport.value = root.value.clientWidth / root.value.clientHeight
      resize.observe(root.value)
    }
    nativeFullscreen.value = !!document.fullscreenEnabled && !!root.value?.requestFullscreen
    lowData.value = !!(navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData
    if (lowData.value) quality.value = 'sd'
    visibility()
    document.addEventListener('visibilitychange', visibility)
    document.addEventListener('fullscreenchange', expanded)
  })
  onBeforeUnmount(() => {
    ++attempt
    window.removeEventListener('storage', syncAutoFlip)
    resize?.disconnect()
    for (const el of videos.values()) el.pause()
    document.removeEventListener('visibilitychange', visibility)
    document.removeEventListener('fullscreenchange', expanded)
  })
  return { root, paused, muted, clean, fill, quality, elapsed, duration, seeking, waiting, problem, canExpand,
    fullscreen, autoFlip, turned, toggleAutoFlip, lowData, preloadNearby, videoClass, localPlayback, attach, updateTime, updateStatus, toggleSound, togglePlay, seek,
    scrub, retry, changeQuality, expand }
}
