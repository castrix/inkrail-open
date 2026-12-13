import { pageScroller, pageScrollTop } from '~/shared/utils/page-scroll'
import { watch, type ComputedRef } from 'vue'

export function useLibraryPages(request: ComputedRef<Record<string, string>>, visibility: ComputedRef<string>, autoLoad: ComputedRef<boolean> = computed(() => true)) {
  const cache = useState<Record<string, { response: any, scroll: number }>>('library-pages-v2', () => ({}))
  const keyOf = (value: Record<string, string>) => JSON.stringify([visibility.value, value])
  const initial = { ...request.value }, initialKey = keyOf(initial)
  const requestFetch = useRequestFetch()
  const response = ref<any>(cache.value[initialKey]?.response || null)
  const pending = ref(false), loadingMore = ref(false), error = ref(''), dirty = ref(false)
  const sentinel = ref<HTMLElement | null>(null)
  let lastMore = false
  let activeKey = initialKey, generation = 0, timer: ReturnType<typeof setTimeout> | undefined
  let controller: AbortController | undefined, observer: IntersectionObserver | undefined
  const ready = useAsyncData(`library:${initialKey}`, () => requestFetch<any>('/api/library', { query: initial }), {
    getCachedData: (key, app) => cache.value[initialKey]?.response || (app.isHydrating ? app.payload.data[key] : undefined),
    deep: false, lazy: true
  })
  watch(ready.data, (value: any) => { if (value && !generation && keyOf(request.value) === initialKey) { response.value = value; cache.value[initialKey] = { response: value, scroll: cache.value[initialKey]?.scroll || 0 } } }, { immediate: true })
  watch(ready.error, (value: any) => { if (value && !generation && keyOf(request.value) === initialKey) error.value = 'Could not open your library. Please retry.' })

  function remember(scrollOnly = false) {
    // A download or bookmark action may have invalidated this page since its
    // last fetch. Never put that stale response back when leaving the shelf.
    if (!response.value || (scrollOnly && !cache.value[activeKey])) return
    cache.value[activeKey] = { response: response.value, scroll: import.meta.client ? pageScrollTop() : 0 }
    const keys = Object.keys(cache.value)
    while (keys.length > 6) { const key = keys.shift()!; if (key !== activeKey) delete cache.value[key] }
  }

  async function load(more = false) {
    if (more && (pending.value || loadingMore.value || dirty.value || !response.value?.hasMore)) return
    if (more && keyOf(request.value) !== activeKey) more = false
    lastMore = more
    const run = ++generation
    controller?.abort(); controller = new AbortController()
    const query = { ...request.value }, key = keyOf(query)
    if (!more) { pending.value = true; loadingMore.value = false }
    else loadingMore.value = true
    dirty.value = false; error.value = ''
    try {
      const result: any = await $fetch('/api/library', { query: { ...query, ...(more ? { cursor: response.value.nextCursor, summary: '0' } : {}) }, signal: controller.signal })
      if (run !== generation) return
      if (more) {
        const known = new Set(response.value.items.map((x: any) => x.id))
        response.value = { ...response.value, ...result, items: [...response.value.items, ...result.items.filter((x: any) => !known.has(x.id))] }
      } else response.value = result
      activeKey = key
      remember()
    } catch (cause: any) {
      if (run === generation && !controller.signal.aborted) error.value = cause?.data?.statusMessage || 'Could not load titles. Please retry.'
    } finally { if (run === generation) { pending.value = false; loadingMore.value = false } }
  }

  // Wait for all useCookie watchers to write before fetching. Clear filters
  // may change both All switches in one click.
  watch([request, visibility], ([next, mode], [previous, lastMode]) => {
    if (mode !== lastMode) clearCache()
    else remember(true)
    generation++; controller?.abort()
    if (timer) clearTimeout(timer)
    loadingMore.value = false; pending.value = false; dirty.value = true; error.value = ''
    const key = keyOf(next)
    if (cache.value[key]) { response.value = cache.value[key].response; activeKey = key }
    else { response.value = null; pending.value = true }
    if (next.q !== previous.q) timer = setTimeout(() => void load(), 250)
    else void load()
  }, { flush: 'post' })
  function clearCache() { cache.value = {} }
  function renameShelf(id: string, name: string) {
    // Keep the loaded pages, current scroll and grid/list choice on a cosmetic edit.
    for (const page of [response.value, ...Object.values(cache.value).map(entry => entry.response)]) {
      for (const item of page?.items || []) {
        for (const shelf of item.libraries || []) if (shelf.id === id) shelf.name = name
      }
    }
  }
  async function refresh() {
    if (timer) clearTimeout(timer)
    clearCache()
    await load()
  }
  onMounted(() => {
    const scroll = cache.value[initialKey]?.scroll || 0
    if (scroll) requestAnimationFrame(() => pageScroller().scrollTo({ top: scroll, behavior: 'instant' }))
    observer = new IntersectionObserver(entries => {
      if (autoLoad.value && entries.some(x => x.isIntersecting) && !error.value) void load(true)
    }, { rootMargin: '600px' })
    if (sentinel.value) observer.observe(sentinel.value)
  })
  onBeforeUnmount(() => { remember(true); generation++; controller?.abort(); if (timer) clearTimeout(timer); observer?.disconnect() })
  return { ready, response, pending: computed(() => pending.value || dirty.value || (!generation && ready.pending.value)), loadingMore, error, sentinel, loadMore: () => load(true), retry: () => load(lastMore), refresh, renameShelf, clearCache }
}
