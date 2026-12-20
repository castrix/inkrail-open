<script setup lang="ts">
import type { MangaChapterReference } from '~/shared/scraper/types'
import { mangaPositionKey } from '~/shared/utils/manga-position'
import { ImageQueue } from '~/shared/utils/image-queue'
import { baiduDelivery } from '~/shared/utils/baidu-stream'
import { cloudPage, cloudImage, localImage } from '~/shared/utils/cloud-image'
import { releaseImage } from '~/shared/utils/image-object'
import { r2Delivery } from '~/shared/utils/delivery'
type ReaderMode = 'manga' | 'webtoon'
type ReaderPage = { sourcePageId: string, position: number, imageUrl: string, archived?: boolean, proxied?: boolean, mediaType?: 'image' | 'video' | 'audio', fileName?: string }
const isImage = (page?: ReaderPage) => !page?.mediaType || page.mediaType === 'image'
const props = withDefaults(defineProps<{ title: string, pages: ReaderPage[], backTo: string, defaultMode?: ReaderMode, sourceSite?: string, bookId: string, chapters: MangaChapterReference[], initialChapter?: string, initialPageId?: string, deferredChapters?: boolean }>(), { defaultMode: 'manga', sourceSite: '' })
const route = useRoute()
const binPositions = props.sourceSite === 'cloud-bin' ? useCloudBinPositions() : null
const singlePlayer = computed(() => !!binPositions && !props.chapters.length && props.pages.length === 1 && !isImage(props.pages[0]))
const mode = ref<ReaderMode>(props.defaultMode), direction = ref<'rtl' | 'ltr'>('ltr'), fit = ref<'height' | 'width'>('height')
const selectedChapter = ref(props.initialChapter)
const chapterByPage = computed(() => {
  const map = new Map<string, MangaChapterReference>()
  for (const chapter of props.chapters) for (const id of chapter.sourcePageIds) map.set(id, chapter)
  return map
})
const pages = computed(() => mode.value === 'webtoon' || !selectedChapter.value ? props.pages
  : props.pages.filter(page => chapterByPage.value.get(page.sourcePageId)?.sourceChapterId === selectedChapter.value))
const initialId = String(props.initialPageId || route.query.pageId || '')
const startPage = props.pages.find(p => p.sourcePageId === initialId) || props.pages.find(p => p.position === Number(route.query.page)) ||
  props.pages.find(p => selectedChapter.value && chapterByPage.value.get(p.sourcePageId)?.sourceChapterId === selectedChapter.value)
const currentIndex = ref(Math.max(0, pages.value.findIndex((p: ReaderPage) => p === startPage)))
const currentPage = computed(() => pages.value[currentIndex.value])
const activeChapter = computed(() => chapterByPage.value.get(currentPage.value?.sourcePageId || ''))
const chapterIndex = computed(() => props.chapters.indexOf(activeChapter.value!))
function switchMode(next: ReaderMode) {
  const id = currentPage.value?.sourcePageId
  if (next === 'manga') selectedChapter.value = activeChapter.value?.sourceChapterId
  mode.value = next
  currentIndex.value = Math.max(0, pages.value.findIndex((p: ReaderPage) => p.sourcePageId === id))
  sliderPage.value = currentIndex.value + 1
  if (next === 'webtoon') nearby.value = new Set([currentIndex.value])
}
function goChapter(index: number) {
  const chapter = props.chapters[index]
  if (chapter && props.deferredChapters) {
    const query = binPositions
      ? { titleId: props.bookId, chapter: chapter.sourceChapterId, from: route.query.from }
      : { chapter: chapter.sourceChapterId }
    return navigateTo({ path: route.path, query }, { replace: true })
  }
  selectedChapter.value = chapter?.sourceChapterId
  const first = chapter?.sourcePageIds[0]
  setPage(Math.max(0, pages.value.findIndex((p: ReaderPage) => p.sourcePageId === first)))
  keepChromeOpen()
}
const displayedPage = shallowRef<ReaderPage | undefined>((binPositions || cloudPage(currentPage.value?.imageUrl)) && isImage(currentPage.value) ? undefined : currentPage.value)
const imageRevision = ref(0)
const imageLoading = ref(false), imageError = ref(''), chromeVisible = ref(true)
const pageNumber = computed(() => currentIndex.value + 1)
const sliderPage = ref(pageNumber.value)
const openingIndex = currentIndex.value
const nearby = shallowRef(new Set([openingIndex]))
const webtoonErrors = reactive(new Set<string>())
const missingCopies = reactive(new Set<string>())
const ratios = reactive<Record<string, number>>({})
const cloudImages = computed(() => props.pages.some(page => cloudPage(page.imageUrl)))
const savedImages = computed(() => !!binPositions || props.pages.some(page => page.archived))
// Tall strips start as short placeholders. Keep the adjacent pages ready,
// without fetching several more that will be pushed out of view on decode.
const webtoonImages = computed(() => {
  const visible = nearby.value, index = currentIndex.value
  if (!visible.has(index)) return visible
  // Let the requested local image land before starting neighboring strips.
  // A scroll away or a failed image immediately releases the other rows.
  const first = pages.value[index]
  if (index === openingIndex && first?.archived && isImage(first) && !cloudPage(first.imageUrl)
    && !ratios[first.sourcePageId] && !webtoonErrors.has(first.sourcePageId)) return new Set([index])
  const result = new Set(visible)
  for (const neighbor of [index - 1, index + 1]) {
    const page = pages.value[neighbor]
    if (page && (page.archived || cloudPage(page.imageUrl))) result.add(neighbor)
  }
  return result
})
const localFallbacks = reactive(new Set<string>())
function trackDelivery(page: ReaderPage, image: HTMLImageElement) {
  if (!r2Delivery(page.imageUrl)) return
  if (image.src.includes('&local=1')) localFallbacks.add(page.imageUrl)
  else localFallbacks.delete(page.imageUrl)
}
const elements = new Map<number, HTMLElement>()
let observer: IntersectionObserver | undefined, positionObserver: IntersectionObserver | undefined
let chromeTimer: ReturnType<typeof setTimeout> | undefined
let queue: ImageQueue<HTMLImageElement> | undefined, touchStartX = 0, touchStartY = 0, ignoreClickUntil = 0, mounted = false

function sourcePreloadDelay() {
  if (props.sourceSite === 'mangadex') return 0
  if (props.sourceSite === 'hitomi') return 900
  if (props.sourceSite === 'nhentai') return 850
  return 350
}

function saveSettings() {
  if (singlePlayer.value) return
  try { localStorage.setItem('inkrail-manga-reader', JSON.stringify({ direction: direction.value, directionVersion: 2, fit: fit.value })); localStorage.setItem('inkrail:reader-mode:' + props.sourceSite, mode.value) } catch { /* Storage may be disabled. */ }
}
function updateUrl() {
  if (!import.meta.client || !currentPage.value) return
  const url = new URL(window.location.href)
  url.searchParams.set('page', String(currentPage.value.position))
  url.searchParams.delete('pageId')
  if (activeChapter.value) url.searchParams.set('chapter', activeChapter.value.sourceChapterId)
  if (binPositions) {
    // An old Cloud Bin URL can point at a 60-file window or just one file.
    // Keep reloads on the visible object even when earlier files disappear.
    url.searchParams.set('titleId', props.bookId)
    url.searchParams.set('id', currentPage.value.sourcePageId)
    url.searchParams.delete('offset')
    binPositions.value[props.bookId] = {
      id: currentPage.value.sourcePageId, page: currentPage.value.position, chapter: activeChapter.value?.sourceChapterId
    }
  } else {
    try { localStorage.setItem(mangaPositionKey(props.sourceSite, props.bookId), JSON.stringify({
      sourcePageId: currentPage.value.sourcePageId, position: currentPage.value.position, chapterId: activeChapter.value?.sourceChapterId
    })) } catch { /* Reading remains available without local storage. */ }
  }
  window.history.replaceState(window.history.state, '', url)
}
function keepChromeOpen() { chromeVisible.value = true; if (chromeTimer) clearTimeout(chromeTimer) }
function scheduleChromeHide() {
  if (chromeTimer) clearTimeout(chromeTimer)
  if (!isImage(currentPage.value)) { chromeVisible.value = true; return }
  if (mode.value === 'manga') chromeTimer = setTimeout(() => { if (!document.activeElement?.closest('header,footer')) chromeVisible.value = false }, 2600)
}
async function loadImage(url: string, signal: AbortSignal): Promise<HTMLImageElement> {
  if (url !== currentPage.value?.imageUrl && !url.startsWith('/api/manga/pages/')) {
    await new Promise<void>((resolve, reject) => {
      const delay = sourcePreloadDelay()
      const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve() }, delay)
      const abort = () => { clearTimeout(timer); signal.removeEventListener('abort', abort); reject(new Error('Cancelled')) }
      signal.addEventListener('abort', abort, { once: true })
      if (signal.aborted) abort()
    })
  }
  let source = cloudPage(url) ? await cloudImage(url, signal) : url
  return new Promise((resolve, reject) => {
    const image = new Image()
    let finished = false
    const timeout = setTimeout(() => finish(new Error('Image timed out')), 30_000)
    const abort = () => finish(new Error('Cancelled'))
    function finish(error?: Error) {
      if (finished) return
      finished = true; clearTimeout(timeout); signal.removeEventListener('abort', abort)
      image.onload = null; image.onerror = null
      if (error) { releaseImage(source); image.src = ''; reject(error) } else resolve(image)
    }
    image.referrerPolicy = 'no-referrer'; image.decoding = 'async'
    image.fetchPriority = url === currentPage.value?.imageUrl ? 'high' : 'low'
    // Warm the encoded image. Forcing decode() here makes mobile browsers
    // unpack full-size strips (often 40+ MB each) before fitting them to the screen.
    image.onload = () => finish()
    image.onerror = () => {
      if (r2Delivery(url) && !source.includes('&local=1') && !signal.aborted) {
        releaseImage(source)
        source = localImage(url)
        image.src = source
        return
      }
      finish(new Error('Could not load this page'))
    }
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort(); else image.src = source
  })
}
function schedulePreload() {
  if (!mounted || !currentPage.value) return
  if (mode.value === 'webtoon') { queue?.setWindow([]); return }
  imageError.value = ''
  if (!isImage(currentPage.value)) {
    queue?.setWindow([])
    displayedPage.value = currentPage.value
    imageLoading.value = false
    keepChromeOpen()
    return
  }
  imageLoading.value = true
  const current = currentPage.value
  // Submit the whole small window once. First submitting [current] was
  // cancelling in-flight neighbors and remounting the visible image twice.
  const count = cloudPage(current.imageUrl) ? 4 : current.archived ? 3 : 2
  const ahead = pages.value.slice(currentIndex.value, currentIndex.value + count)
  queue?.setWindow(ahead.filter(isImage).map((page: ReaderPage) => page.imageUrl))
}
function pageFailed(page: ReaderPage, webtoon = false) {
  if (webtoon) webtoonErrors.add(page.sourcePageId)
  else if (page.sourcePageId === currentPage.value?.sourcePageId) {
    imageLoading.value = false
    imageError.value = 'Could not load this page.'
    if (binPositions) displayedPage.value = undefined
  }
  if (!binPositions) return
  // An image error has no status. Check the owner's endpoint without following
  // the redirect or downloading the image again. A connection error can retry.
  void fetch(page.imageUrl, { mode: 'same-origin', redirect: 'manual', cache: 'no-store', referrerPolicy: 'no-referrer' })
    .then(res => {
      if (res.status === 404 || res.status === 410) missingCopies.add(page.sourcePageId)
      return res.body?.cancel()
    }).catch(() => {})
}
function retryImage() { imageRevision.value++; imageError.value = ''; imageLoading.value = true; if (currentPage.value) queue?.retry(currentPage.value.imageUrl) }
function setPage(index: number) {
  if (!pages.value.length) return
  if (binPositions && mode.value === 'manga' && fit.value === 'width' && index !== currentIndex.value) window.scrollTo(0, 0)
  currentIndex.value = Math.max(0, Math.min(pages.value.length - 1, Number.isFinite(index) ? Math.trunc(index) : 0)); sliderPage.value = pageNumber.value
  updateUrl(); scheduleChromeHide()
  if (mode.value === 'webtoon') elements.get(currentIndex.value)?.scrollIntoView({ block: 'start' })
  else schedulePreload()
}
function nextPage() { setPage(currentIndex.value + 1) }
function previousPage() { setPage(currentIndex.value - 1) }
function leftZone() { if (Date.now() < ignoreClickUntil) return; direction.value === 'rtl' ? nextPage() : previousPage() }
function rightZone() { if (Date.now() < ignoreClickUntil) return; direction.value === 'rtl' ? previousPage() : nextPage() }
function toggleChrome() { chromeVisible.value = !chromeVisible.value; if (chromeVisible.value) scheduleChromeHide() }
async function toggleFullscreen() { try { if (document.fullscreenElement) await document.exitFullscreen(); else if (document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen() } catch { /* Browser may deny fullscreen; reading remains available. */ } }
function registerPage(index: number, element: any) {
  const previous = elements.get(index)
  if (previous === element) return
  if (previous) { observer?.unobserve(previous); positionObserver?.unobserve(previous) }
  if (!element) { elements.delete(index); return }
  elements.set(index, element); observer?.observe(element); positionObserver?.observe(element)
}
function measured(page: ReaderPage, event: Event) {
  const image = event.target as HTMLImageElement
  trackDelivery(page, image)
  const row = image.parentElement
  if (!row || !image.naturalWidth || !image.naturalHeight) return
  const ratio = image.naturalWidth / image.naturalHeight
  if (ratios[page.sourcePageId] === ratio) return

  // Keep the same strip in view when an earlier placeholder becomes a tall
  // page. The row owns the height so we can measure it before Vue resizes it.
  const before = row.getBoundingClientRect()
  ratios[page.sourcePageId] = ratio
  if (before.bottom <= 1) void nextTick(() => {
    if (row.isConnected && mode.value === 'webtoon') {
      window.scrollBy(0, row.getBoundingClientRect().height - before.height)
    }
  })
}
function setupWebtoon() {
  observer?.disconnect(); positionObserver?.disconnect()
  if (!mounted) return
  if (mode.value !== 'webtoon') { window.scrollTo(0, 0); return }
  observer = new IntersectionObserver(entries => {
    const next = new Set(nearby.value)
    for (const entry of entries) {
      const index = Number((entry.target as HTMLElement).dataset.index)
      if (entry.isIntersecting) next.add(index); else next.delete(index)
    }
    nearby.value = next
  }, { rootMargin: cloudImages.value || savedImages.value ? '0px' : '1600px 0px' })
  // IntersectionObserver reports changes only. A short cover and the first
  // strip can both intersect at startup. When the cover leaves, the strip
  // stays in view and won't generate a second enter event.
  const focused = new Set<number>()
  positionObserver = new IntersectionObserver(entries => {
    for (const entry of entries) {
      const index = Number((entry.target as HTMLElement).dataset.index)
      if (entry.isIntersecting) focused.add(index)
      else focused.delete(index)
    }
    if (!focused.size) return
    const index = Math.min(...focused)
    if (index === currentIndex.value) return
    currentIndex.value = index
    sliderPage.value = pageNumber.value
    updateUrl()
  }, { rootMargin: binPositions ? '-2px 0px 0px' : '-35% 0px -55%' })
  for (const element of elements.values()) { observer.observe(element); positionObserver.observe(element) }
  elements.get(currentIndex.value)?.scrollIntoView({ block: 'start' })
}
function onKey(event: KeyboardEvent) {
  if (event.key === 'Tab' || event.key === 'Escape') { keepChromeOpen(); return }
  if (mode.value !== 'manga' || event.altKey || event.ctrlKey || event.metaKey) return
  const target = event.target as HTMLElement | null
  if (target?.closest('video,audio,.reader-media')) return
  const editing = target?.matches('input,select,textarea') || target?.isContentEditable
  if (!editing && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
    event.preventDefault()
    event.key === 'ArrowLeft' ? leftZone() : rightZone()
    return
  }
  if (!target?.closest('input,select,textarea,button,a') && (event.key === ' ' || event.key === 'Enter')) {
    event.preventDefault(); toggleChrome()
  }
}
function finishSwipe(event: TouchEvent) {
  if (mode.value !== 'manga' || (event.target as HTMLElement)?.closest('header,footer,video,audio,.reader-media')) return
  const delta = (event.changedTouches[0]?.clientX || 0) - touchStartX
  const vertical = (event.changedTouches[0]?.clientY || 0) - touchStartY
  if (Math.abs(delta) < 60 || Math.abs(delta) <= Math.abs(vertical)) return
  const advance = direction.value === 'ltr' ? delta < 0 : delta > 0
  advance ? nextPage() : previousPage()
  ignoreClickUntil = Date.now() + 400
}
onMounted(() => {
  mounted = true
  const cloud = cloudImages.value
  queue = new ImageQueue(loadImage, (url, image, error) => {
    if (url !== currentPage.value?.imageUrl || !isImage(currentPage.value)) return
    imageLoading.value = false
    if (error) pageFailed(currentPage.value)
    else if (image) {
      trackDelivery(currentPage.value, image)
      const imageUrl = image.getAttribute('src') || image.src
      displayedPage.value = imageUrl === url ? currentPage.value : { ...currentPage.value, imageUrl }
    }
  }, cloud || props.sourceSite === 'mangadex' ? 3 : 2, 6,
  image => releaseImage(image.src))
  try {
    const saved = JSON.parse(localStorage.getItem('inkrail-manga-reader') || '{}')
    const savedMode = localStorage.getItem('inkrail:reader-mode:' + props.sourceSite)
    if (!singlePlayer.value && (savedMode === 'webtoon' || savedMode === 'manga')) switchMode(savedMode)
    // Older settings saved the old RTL default even when it was never chosen.
    if (saved.directionVersion === 2 && ['rtl','ltr'].includes(saved.direction)) direction.value = saved.direction
    if (['height','width'].includes(saved.fit)) fit.value = saved.fit
  } catch { /* Use defaults. */ }
  saveSettings(); updateUrl()
  window.addEventListener('keydown', onKey)
  void nextTick(setupWebtoon); schedulePreload(); scheduleChromeHide()
})
watch(mode, () => {
  if (!mounted) return
  saveSettings()
  schedulePreload()
  void nextTick(setupWebtoon); scheduleChromeHide()
})
watch([direction, fit], () => { if (mounted) saveSettings() })
watch(() => props.pages, () => { currentIndex.value = Math.min(currentIndex.value, Math.max(0, pages.value.length - 1)); schedulePreload(); void nextTick(setupWebtoon) })
onBeforeUnmount(() => { mounted = false; queue?.dispose(); observer?.disconnect(); positionObserver?.disconnect(); window.removeEventListener('keydown', onKey); if (chromeTimer) clearTimeout(chromeTimer) })
</script>

<template>
  <div class="reader-surface comic-reader min-h-screen select-none bg-black text-white" :class="{ 'bin-reader': binPositions }" @touchstart.passive="touchStartX = $event.touches[0]?.clientX || 0; touchStartY = $event.touches[0]?.clientY || 0" @touchend.passive="finishSwipe">
    <header @focusin="keepChromeOpen" @focusout="scheduleChromeHide" class="fixed inset-x-0 top-0 z-50 flex items-center justify-between gap-3 border-b border-white/10 bg-ink/90 px-3 py-2 backdrop-blur-xl transition duration-200" :class="chromeVisible ? 'translate-y-0 opacity-100' : 'pointer-events-none -translate-y-full opacity-0'">
      <NuxtLink :to="backTo" class="inline-flex items-center gap-1 rounded-xl px-2 py-2 text-sm font-semibold"><ActionIcon name="back" /> Back</NuxtLink>
      <div class="min-w-0 flex-1 text-center">
        <div class="truncate text-xs font-semibold sm:text-sm">{{ activeChapter ? title + ' · ' + activeChapter.titleOriginal : title }}</div>
        <div class="mt-0.5 text-[10px] text-muted">{{ pageNumber }} / {{ pages.length }}
          <span v-if="binPositions" class="text-[#aedbfc]">· Cloud Bin</span>
          <span v-else-if="currentPage && r2Delivery(currentPage.imageUrl) && !localFallbacks.has(currentPage.imageUrl)" class="text-[#90d7ee]">· Cloudflare R2</span>
          <span v-else-if="baiduDelivery(currentPage?.imageUrl)" class="text-[#90d7ee]">· Baidu CDN</span>
          <span v-else-if="currentPage?.archived" class="text-[#9fd6b0]">· Local</span>
          <span v-else-if="currentPage?.proxied">· Source stream</span><span v-else>· Direct stream</span>
        </div>
      </div>
      <button class="grid h-9 w-9 place-items-center rounded-lg border border-white/10 text-sm" aria-label="Toggle fullscreen" @click="toggleFullscreen"><ActionIcon name="fullscreen" class="text-base" /></button>
    </header>

    <section aria-label="Manga pages" v-if="pages.length && mode === 'webtoon'" class="mx-auto max-w-5xl [overflow-anchor:none]" :class="binPositions ? 'bin-strips' : chapters.length ? 'pb-64' : ''" @click="toggleChrome">
      <div v-for="(page, index) in pages" :key="page.sourcePageId" :ref="element => registerPage(index, element)" :data-index="index" class="relative w-full bg-black" :class="{ 'loading-art': nearby.has(index) && isImage(page) && !ratios[page.sourcePageId] && !webtoonErrors.has(page.sourcePageId) }" :style="isImage(page) ? { aspectRatio: String(ratios[page.sourcePageId] || 2 / 3) } : { minHeight: '260px' }">
        <ReaderMedia v-if="nearby.has(index) && !isImage(page)" :src="page.imageUrl" :kind="page.mediaType as 'video' | 'audio'" :name="page.fileName || page.sourcePageId" /><ReaderPageImage v-if="isImage(page) && webtoonImages.has(index) && !webtoonErrors.has(page.sourcePageId)" :src="page.imageUrl" :alt="`Page ${page.position}`" :fetchpriority="index === currentIndex ? 'high' : nearby.has(index) ? 'auto' : 'low'" decoding="async" referrerpolicy="no-referrer" class="absolute inset-x-0 top-0 block h-auto w-full" @load="measured(page, $event)" @error="pageFailed(page, true)" />
        <p v-if="nearby.has(index) && missingCopies.has(page.sourcePageId)" class="absolute inset-0 grid place-content-center text-sm text-white/80">No R2 copy for page {{ page.position }}.</p>
        <button v-else-if="nearby.has(index) && webtoonErrors.has(page.sourcePageId)" class="absolute inset-0 grid place-content-center text-sm text-gold" @click.stop="webtoonErrors.delete(page.sourcePageId)">Could not load page {{ page.position }}. Tap to retry.</button>
      </div>
    </section>

    <section aria-label="Manga page" v-else-if="pages.length" class="relative grid place-items-center overflow-hidden" :class="fit === 'height' ? 'h-dvh min-h-dvh p-0' : (chapters.length ? 'min-h-screen px-1 pb-64 pt-20 sm:px-6' : 'min-h-screen px-1 pb-48 pt-20 sm:px-6')">
      <ReaderMedia v-if="currentPage && !isImage(currentPage)" :key="currentPage.sourcePageId" :src="currentPage.imageUrl" :kind="currentPage.mediaType as 'video' | 'audio'" :name="currentPage.fileName || currentPage.sourcePageId" /><img v-else-if="displayedPage" :key="`${displayedPage.sourcePageId}-${imageRevision}`" @load="imageLoading = false; imageError = ''" @error="pageFailed(displayedPage)" :src="displayedPage.imageUrl" :alt="`Page ${displayedPage.position}`" decoding="async" fetchpriority="high" referrerpolicy="no-referrer" class="block object-contain" :class="fit === 'height' ? 'reader-image max-w-full' : 'h-auto w-full max-w-5xl'" />
      <LoadingSkeleton v-if="imageLoading && !imageError" class="reader-placeholder absolute inset-0" variant="media" :label="'Loading page ' + pageNumber" />
      <div v-if="imageError" role="alert" class="absolute left-1/2 top-16 z-20 w-max max-w-[90%] -translate-x-1/2 rounded-xl bg-ink/90 px-4 py-3 text-sm">
        <template v-if="currentPage && missingCopies.has(currentPage.sourcePageId)">No R2 copy for this page. <NuxtLink :to="backTo" class="ml-2 text-gold underline">Go back</NuxtLink></template>
        <template v-else>{{ imageError }} <button class="ml-2 text-gold underline" @click="retryImage">Retry</button></template>
      </div>
      <button v-if="isImage(currentPage)" class="absolute inset-y-14 left-0 w-[34%] cursor-w-resize bg-transparent" :aria-label="direction === 'rtl' ? 'Next page' : 'Previous page'" @click="leftZone"><span class="sr-only">{{ direction === 'rtl' ? 'Next page' : 'Previous page' }}</span></button>
      <button v-if="isImage(currentPage)" class="absolute inset-y-14 left-[34%] w-[32%] bg-transparent" aria-label="Toggle reader controls" @click="toggleChrome"><span class="sr-only">Toggle controls</span></button>
      <button v-if="isImage(currentPage)" class="absolute inset-y-14 right-0 w-[34%] cursor-e-resize bg-transparent" :aria-label="direction === 'rtl' ? 'Previous page' : 'Next page'" @click="rightZone"><span class="sr-only">{{ direction === 'rtl' ? 'Previous page' : 'Next page' }}</span></button>
    </section>

    <section v-else class="grid min-h-screen place-items-center px-5 text-center text-sm text-muted">Opening manga…</section>

    <footer v-if="!singlePlayer" @focusin="keepChromeOpen" @focusout="scheduleChromeHide" class="fixed inset-x-0 bottom-0 z-50 border-t border-white/10 bg-ink/90 px-3 py-2 backdrop-blur-xl transition duration-200" :class="chromeVisible ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-full opacity-0'">
      <nav v-if="chapters.length" aria-label="Chapter navigation" class="mx-auto mb-2 flex max-w-5xl gap-2">
        <button v-if="chapterIndex > 0" class="btn btn-quiet" aria-label="Previous chapter" @click="goChapter(chapterIndex - 1)"><ActionIcon name="back" /></button>
        <select aria-label="Chapter" class="field min-w-0 flex-1" :value="chapterIndex" @change="goChapter(Number(($event.target as HTMLSelectElement).value))">
          <option v-for="(item, index) in chapters" :key="item.sourceChapterId" :value="index">{{ item.titleOriginal }}</option>
        </select>
        <button v-if="chapterIndex < chapters.length - 1" class="btn btn-quiet" aria-label="Next chapter" @click="goChapter(chapterIndex + 1)"><ActionIcon name="next" /></button>
      </nav>
      <div class="mx-auto flex max-w-5xl flex-wrap items-center gap-2">
        <div class="flex rounded-lg border border-white/10 p-0.5 text-[10px]"><button class="rounded-md px-2 py-1.5" :class="mode === 'manga' ? 'bg-gold text-ink' : 'text-muted'" :aria-pressed="mode === 'manga'" @click="switchMode('manga')">Manga</button><button class="rounded-md px-2 py-1.5" :class="mode === 'webtoon' ? 'bg-gold text-ink' : 'text-muted'" :aria-pressed="mode === 'webtoon'" @click="switchMode('webtoon')">Webtoon</button></div>
        <template v-if="mode === 'manga'">
          <label class="sr-only" for="manga-reading-direction">Reading direction</label>
          <select id="manga-reading-direction" v-model="direction" class="rounded-lg border border-white/10 bg-black px-2 py-2 text-xs" @change="($event.target as HTMLSelectElement).blur()" @focus="keepChromeOpen" @blur="scheduleChromeHide">
            <option value="ltr">Left → right</option><option value="rtl">Right → left</option>
          </select>
          <button class="rounded-lg border border-white/10 px-2 py-2 text-xs" @click="fit = fit === 'height' ? 'width' : 'height'">Fit {{ fit === 'height' ? 'height' : 'width' }}</button>
        </template>
        <div class="flex min-w-0 basis-full items-center gap-2 sm:flex-1 sm:basis-0">
        <input v-model.number="sliderPage" type="range" @change="setPage(sliderPage - 1)" min="1" :max="Math.max(1, pages.length)" class="min-w-0 flex-1 accent-gold" aria-label="Current manga page" />
        <label class="flex items-center gap-2 text-xs"><span class="sr-only">Go to page</span><input :value="pageNumber" type="number" min="1" :max="pages.length" class="w-16 rounded-lg border border-white/20 bg-black px-2" @change="setPage(Number(($event.target as HTMLInputElement).value) - 1)" /> / {{ pages.length }}</label>
        </div>
      </div>
      <div v-if="mode === 'manga' && !isImage(currentPage)" class="mx-auto mt-2 flex max-w-5xl justify-between"><button class="btn btn-quiet" :disabled="currentIndex === 0" @click="previousPage"><ActionIcon name="back" /> Previous</button><button class="btn btn-quiet" :disabled="currentIndex === pages.length - 1" @click="nextPage">Next <ActionIcon name="next" /></button></div><p v-if="mode === 'manga' && isImage(currentPage)" class="mx-auto mt-1 max-w-5xl text-[10px] text-muted">{{ direction === 'ltr' ? 'Next page: tap right, swipe left, or press →' : 'Next page: tap left, swipe right, or press ←' }} · Arrow keys navigate pages</p>
    </footer>
  </div>
</template>

<style scoped>
/* Allow even a short final strip to reach the same top anchor as any page jump. */
.bin-strips > :last-child { min-height:100dvh; }
.bin-reader footer #manga-reading-direction { width:137px; padding-inline:6px; }
@media(max-width:359px) {
  .bin-reader footer #manga-reading-direction { width:105px; appearance:none; text-align:center; padding-inline:0; }
  .bin-reader footer > div:first-of-type button { padding-inline:5px; }
}
</style>
