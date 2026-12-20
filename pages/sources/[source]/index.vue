<script setup lang="ts">
import { catalogFilters, type CatalogField } from '~/composables/usePreparedCatalog'
import { metadataSearch } from '~/shared/utils/title-search'
import { sourceLanguage } from '~/shared/utils/tachiyomi'
import { pageScroller, pageScrollTop } from '~/shared/utils/page-scroll'
const route = useRoute()
const source = String(route.params.source)
const { save: saveBrowse } = useBrowsePreferences()
const lastManifest = useState<any>('source-manifest:' + source, () => null)
const { data: sources, status: sourcesStatus } = await useLazyFetch<any[]>('/api/sources')
watch(sources, (list: any[] | null | undefined) => {
  if (list) lastManifest.value = list.find(item => item.id === source) || null
}, { immediate: true })
const manifest = computed(() => lastManifest.value)
const mangaCatalog = computed(() => manifest.value?.mediaType === 'MANGA')
useHead({ title: () => `${manifest.value?.name || 'Source unavailable'} — Inkrail` })

const term = typeof route.query.q === 'string' ? route.query.q.trim() : ''
const by = typeof route.query.by === 'string' ? route.query.by : ''
const { state } = usePersistedSearchState<any>(`source:${source}`, { query: '', page: 1, filters: {}, display: 'grid' },
  term ? { query: term, page: 1, filters: {} } : {})
const query = computed({ get: () => state.query, set: (value: string) => { state.query = value } })
// A pasted book link is transient. Keep the previous search, filters and scroll
// position intact when the reader returns from a directly opened title.
const pastedLink = ref(''), linkError = ref(''), resolving = ref(false)
const supportsLinks = computed(() => manifest.value?.capabilities?.includes('resolve'))
const searchText = computed({
  get: () => pastedLink.value || query.value,
  set: (value: string) => {
    linkError.value = ''
    if (supportsLinks.value && /^https?:\/\//i.test(value.trim())) pastedLink.value = value
    else { pastedLink.value = ''; query.value = value }
  }
})
async function openLink() {
  if (!pastedLink.value || resolving.value || !supportsLinks.value) return
  const link = pastedLink.value
  linkError.value = ''
  resolving.value = true
  try {
    const { id } = await $fetch(`/api/sources/${source}/resolve`, {method:'POST',body:{url:link.trim()}})
    if (mounted && pastedLink.value === link) await navigateTo(`/sources/${source}/books/${encodeURIComponent(id)}`)
  } catch (e: any) {
    if (pastedLink.value === link) linkError.value = e.data?.data?.message || e.data?.statusMessage || 'Could not open the pasted link.'
  } finally { resolving.value = false }
}
const page = computed({ get: () => state.page, set: (value: number) => { state.page = value } })
const fields = computed<CatalogField[]>(() => manifest.value?.filters || [])
const visibleFields = computed(() => fields.value.filter((field: CatalogField) => !field.browseOnly || !query.value.trim()))
const filters = computed(() => catalogFilters(fields.value, state.filters, query.value))
const defaults = computed(() => catalogFilters(fields.value, null))
const activeFilters = computed(() => visibleFields.value.filter((field: CatalogField) => filters.value[field.key] !== defaults.value[field.key]))
const listView = computed(() => state.display === 'list')
const skeleton = computed(() => listView.value ? 'book-list' : 'books')
const needsQuery = computed(() => !!manifest.value?.capabilities?.includes('search') &&
  !manifest.value.capabilities.includes('browse') && !query.value.trim())
const metadata = computed(() => metadataSearch(source, manifest.value?.filters || [], by, term))
const matchingMetadata = computed(() => {
  const match = metadata.value
  return !!match && query.value === match.query && (!match.key || filters.value[match.key] === match.value)
})
const localOnly = computed(() => matchingMetadata.value && !metadata.value?.key &&
  Array.isArray(manifest.value?.capabilities) && !manifest.value.capabilities.includes('search'))
const { mode: browseMode } = useBrowseMode()
const filterDialog = ref<HTMLDialogElement | null>(null)

const draft = ref<Record<string, string>>({})
function showFilters() {
  draft.value = catalogFilters(fields.value, state.filters)
  filterDialog.value?.showModal()
  filterDialog.value?.scrollTo(0, 0)
}
function applyFilters() {
  state.filters = catalogFilters(fields.value, draft.value)
  filterDialog.value?.close()
}
function clearFilter(field: CatalogField) {
  state.filters = { ...state.filters, [field.key]: defaults.value[field.key] }
}

function optionLabel(field: any, option: string) {
  if (field.key === 'excludeGenre' && option === 'all') return 'None'
  if (field.label.toLowerCase().startsWith('minimum ')) {
    if (option === 'all') return 'Any'
    if (/^\d+(\.\d+)?$/.test(option)) return option + '+'
  }
  if (!option || option === 'all') {
    const plurals: Record<string, string> = { 'publication status': 'statuses', language: 'languages', type: 'types', category: 'categories', genre: 'genres', 'minimum rating': 'ratings', 'minimum chapters': 'lengths', 'minimum reviews': 'review counts', 'added within': 'dates' }
    return `All ${plurals[field.label.toLowerCase()] || `${field.label.toLowerCase()} options`}`
  }
  if (source === 'nhentai' && option === 'popular') return 'Popular · All Time'
  if (source === 'ehentai') {
    const labels: Record<string, string> = { artistcg: 'Artist CG', gamecg: 'Game CG', imageset: 'Image Set', asianporn: 'Asian Porn', nonh: 'Non-H', 'title-and-tags': 'Title & tags' }
    if (labels[option]) return labels[option]
    if (field.key === 'minimumRating' && /^[2-5]$/.test(option)) return `${option}+ stars`
  }
  if (option.startsWith('popular-')) return `Popular · ${option.slice(8).replace(/\b\w/g, value => value.toUpperCase())}`
  return option.replace(/^artistcg$/, 'Artist CG').replace(/^gamecg$/, 'Game CG').replace(/-/g, ' ').replace(/\b\w/g, value => value.toUpperCase())
}
type PageMap = Record<number, any[]>
type BrowseEntry = { pages: PageMap, hasNext: boolean, highestPage: number, currentPage: number, scroll: number, updatedAt: number }
const retained = useState<Record<string, BrowseEntry>>('source-browse-retained-v4', () => ({}))
const retainedPages = ref<PageMap>({})
const hasNext = ref(false), busy = ref(false), error = ref('')
const initialized = ref(false)
const appending = ref(false)
const sentinel = ref<HTMLElement | null>(null), resultTop = ref<HTMLElement | null>(null)
const failedPage = ref(1)
let generation = 0, controller: AbortController | undefined, timer: ReturnType<typeof setTimeout> | undefined
let mounted = false, observer: IntersectionObserver | undefined, activeKey = ''

function stateKey() {
  const orderedFilters = Object.fromEntries(Object.keys(filters.value).sort().map(key => [key, filters.value[key]]))
  return JSON.stringify({ source, version: manifest.value?.version || 'builtin', query: query.value.trim(), filters: orderedFilters })
}

function compactResult(item: any) {
  return {
    sourceNovelId: item.sourceNovelId, titleOriginal: item.titleOriginal, author: item.author || null,
    publisher: item.publisher || null, coverUrl: item.coverUrl || null, category: item.category || null,
    language: item.language || null, sourceStatus: item.sourceStatus || null,
    latestChapter: typeof item.latestChapter === 'string' && /^\d{1,7}$/.test(item.latestChapter) ? item.latestChapter : null,
    chapterCount: Number.isSafeInteger(item.chapterCount) && item.chapterCount > 0 ? item.chapterCount : null,
    tags: Array.isArray(item.tags) ? item.tags.slice(0, 8) : [], deferred: item.deferred === true,
    localStatus: item.localStatus === 'Downloaded' || item.localStatus === 'Bookmarked' ? item.localStatus : null
  }
}

function flattenPages(pages: PageMap) {
  const known = new Set<string>()
  return Object.keys(pages).map(Number).sort((a, b) => a - b).flatMap(number => pages[number] || []).filter(item => {
    if (known.has(item.sourceNovelId)) return false
    known.add(item.sourceNovelId)
    return true
  })
}

const highestLoadedPage = computed(() => Math.max(0, ...Object.keys(retainedPages.value).map(Number)))
const allRetainedResults = computed(() => flattenPages(retainedPages.value))
const results = computed(() => browseMode.value === 'pages' ? (retainedPages.value[page.value] || []) : allRetainedResults.value)
const canGoNext = computed(() => Boolean(retainedPages.value[page.value + 1]) || (page.value === highestLoadedPage.value && hasNext.value))

function saveSessionCache() {
  if (!import.meta.client) return
  try {
    const entries = Object.fromEntries(Object.entries(retained.value).filter(([key]) => key.includes(`"source":"${source}"`)))
    sessionStorage.setItem(`inkrail:source-results-v4:${source}`, JSON.stringify(entries))
  } catch { /* A large result session can exceed browser storage. In-memory retention still works. */ }
}

function rememberActive(persist = true) {
  if (!activeKey || !retained.value[activeKey]) return
  retained.value[activeKey] = { ...retained.value[activeKey], currentPage: page.value, scroll: import.meta.client ? pageScrollTop() : 0 }
  if (persist) {
    try { sessionStorage.setItem('inkrail:source-position:' + activeKey, JSON.stringify([page.value, retained.value[activeKey].scroll])) } catch {}
  }
}

function applyEntry(key: string, entry: BrowseEntry) {
  activeKey = key
  retainedPages.value = entry.pages
  hasNext.value = entry.hasNext
  page.value = browseMode.value === 'pages' ? Math.max(1, entry.currentPage) : Math.max(1, entry.highestPage)
}

let summaryController = new AbortController()
onBeforeRouteLeave(() => { summaryController.abort() })
onScopeDispose(() => { summaryController.abort() })
async function hydrateResults(key: string, targetPage: number, items: any[]) {
  const signal = summaryController.signal
  const deferred = items.filter(item => item.deferred)
  if (!deferred.length) return
  let cursor = 0
  await Promise.all(Array.from({ length: Math.min(source === 'hitomi' ? 6 : 4, deferred.length) }, async () => {
    while (!signal.aborted && mounted && activeKey === key && cursor < deferred.length) {
      const item = deferred[cursor++]
      try {
        const summary: any = await $fetch(`/api/sources/${source}/summary/${encodeURIComponent(item.sourceNovelId)}`, { signal })
        if (!mounted || activeKey !== key) return
        const entry = retained.value[key]
        if (!entry?.pages[targetPage]) continue
        const pages = { ...entry.pages, [targetPage]: entry.pages[targetPage].map(result => result.sourceNovelId === item.sourceNovelId ? compactResult(summary) : result) }
        retained.value[key] = { ...entry, pages, updatedAt: Date.now() }
        if (activeKey === key) retainedPages.value = pages
      } catch { /* Keep the result link usable even if one summary cannot hydrate. */ }
    }
  }))
  if (mounted) saveSessionCache()
}

async function loadPage(targetPage: number, reset = false) {
  if (!manifest.value || busy.value || localOnly.value || needsQuery.value) return
  const run = ++generation
  controller?.abort(); controller = new AbortController()
  const key = stateKey()
  const previous = reset ? {} : retained.value[key]?.pages || {}
  if (key !== activeKey) {
    rememberActive(false)
    activeKey = ''
    page.value = 1
    retainedPages.value = {}
    hasNext.value = false
  }
  busy.value = true; error.value = ''
  try {
    const response = await loadCatalog(source, manifest.value.version, { ...filters.value, query: query.value.trim(), page: targetPage }, controller.signal)
    if (run !== generation || !mounted) return
    rememberActive(false)
    const nextPages = { ...previous, [targetPage]: (response.results || []).map(compactResult) }
    const highestPage = Math.max(1, ...Object.keys(nextPages).map(Number))
    const entry: BrowseEntry = {
      pages: nextPages,
      hasNext: targetPage === highestPage ? response.hasNext === true : (retained.value[key]?.hasNext ?? true),
      highestPage, currentPage: targetPage, scroll: 0, updatedAt: Date.now()
    }
    retained.value[key] = entry
    applyEntry(key, entry)
    saveSessionCache()
    if (source === 'hitomi') void hydrateResults(key, targetPage, nextPages[targetPage] || [])
  } catch (cause: any) {
    if (run === generation && !controller.signal.aborted) {
      failedPage.value = targetPage
      error.value = cause.data?.data?.message || cause.data?.statusMessage || 'Could not reach this source. Check your connection and try again.'
    }
  } finally { if (run === generation) busy.value = false }
}

function scheduleBrowse() {
  if (!mounted) return
  generation++
  controller?.abort()
  summaryController.abort()
  summaryController = new AbortController()
  clearTimeout(timer)
  error.value = ''
  busy.value = !localOnly.value && !needsQuery.value
  if (!busy.value) { timer = undefined; return }
  timer = setTimeout(() => {
    timer = undefined
    busy.value = false
    void loadPage(1, true)
  }, 300)
}

function clearFilters() {
  query.value = ''
  state.filters = {}
  filterDialog.value?.close()
}

async function loadMore() {
  if (timer || busy.value || !hasNext.value || !activeKey) return
  appending.value = true
  try { await loadPage(highestLoadedPage.value + 1) }
  finally { appending.value = false }
}

async function previousPage() {
  if (page.value <= 1) return
  page.value--
  if (activeKey && retained.value[activeKey]) retained.value[activeKey].currentPage = page.value
  await nextTick(); resultTop.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

async function nextPage() {
  if (!canGoNext.value || busy.value) return
  const target = page.value + 1
  if (retainedPages.value[target]) page.value = target
  else await loadPage(target)
  if (activeKey && retained.value[activeKey]) retained.value[activeKey].currentPage = page.value
  await nextTick(); resultTop.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}


watch(browseMode, (value: 'infinite' | 'pages') => {
  if (!mounted) return
  page.value = value === 'pages' ? 1 : Math.max(1, highestLoadedPage.value)
})
watch(sentinel, (next: HTMLElement | null, previous: HTMLElement | null) => {
  if (previous) observer?.unobserve(previous)
  if (next) observer?.observe(next)
})

onMounted(() => {
  mounted = true
  if (manifest.value) void initializeCatalog().finally(() => { initialized.value = true })
  else {
    const stop = watch(manifest, (value: any) => {
      if (value) { stop(); void initializeCatalog().finally(() => { initialized.value = true }) }
    })
  }
})

async function initializeCatalog() {
  saveBrowse({ last: source })
  if (manifest.value?.mediaType === 'REELS') {
    await navigateTo({ path: '/sources/' + source + '/explore', query: route.query }, { replace: true })
    return
  }
  if (manifest.value?.capabilities?.includes('threads')) return
  // Start a title link on page one, without a previous search's hidden filters.
  const match = metadata.value
  if (match) {
    query.value = match.query
    state.filters = match.key ? { [match.key]: match.value } : {}
  }
  state.filters = catalogFilters(fields.value, state.filters)
  // Restore saved filters before observing edits so mount cannot cancel its own request.
  watch([query, () => JSON.stringify(filters.value)], scheduleBrowse)
  try {
    if (!retained.value[stateKey()]) {
      const saved = JSON.parse(sessionStorage.getItem(`inkrail:source-results-v4:${source}`) || '{}')
      if (saved && typeof saved === 'object') retained.value = { ...saved, ...retained.value }
    }
  } catch { /* Ignore stale session data. */ }
  const key = stateKey(), cached = retained.value[key]
  if (cached) {
    try {
      const pos = JSON.parse(sessionStorage.getItem('inkrail:source-position:' + key) || 'null')
      if (Array.isArray(pos) && cached.pages[pos[0]] && Number.isFinite(pos[1])) {
        cached.currentPage = pos[0]; cached.scroll = pos[1]
      }
    } catch {}
    applyEntry(key, cached)
    if (source === 'hitomi') {
      void (async () => {
        for (const [number, items] of Object.entries(cached.pages)) {
          if (!mounted || activeKey !== key) break
          await hydrateResults(key, Number(number), items)
        }
      })()
    }
    await nextTick()
    requestAnimationFrame(() => pageScroller().scrollTo({ top: cached.scroll || 0, behavior: 'instant' }))
  } else if (!localOnly.value && !needsQuery.value) await loadPage(1, true)
  if (!mounted) return
  observer = new IntersectionObserver(entries => {
    if (browseMode.value === 'infinite' && entries.some(entry => entry.isIntersecting) && !error.value) void loadMore()
  }, { rootMargin: '700px' })
  if (sentinel.value) observer.observe(sentinel.value)
}

onBeforeUnmount(() => {
  rememberActive(); mounted = false; generation++; controller?.abort(); observer?.disconnect()
  if (timer) clearTimeout(timer)
})
</script>

<template>
  <ForumThreads v-if="manifest?.capabilities?.includes('threads')" :key="source" :manifest="manifest" />
  <div v-else class="catalog mx-auto max-w-7xl px-3 pb-24 pt-2 sm:px-5 sm:pt-4">
    <NuxtLink class="inline-flex min-h-8 items-center gap-1 text-sm text-gold" to="/sources"><ActionIcon name="back" /> All sources</NuxtLink>
    <template v-if="!manifest && (sourcesStatus === 'pending' || sourcesStatus === 'idle')">
      <div class="catalog-placeholder">
        <LoadingSkeleton variant="strip" :count="2" label="Loading source" />
        <LoadingSkeleton variant="strip" :count="1" label="Loading search" />
        <LoadingSkeleton variant="strip" :count="3" label="Loading display controls" />
      </div>
      <LoadingSkeleton :variant="skeleton" :count="12" label="Loading source results" />
    </template>
    <p v-else-if="!manifest" class="mt-3">Source unavailable · <NuxtLink class="text-gold" to="/extensions">Manage extensions</NuxtLink></p>
    <template v-else>
      <header class="my-2 flex flex-wrap items-center gap-x-2 gap-y-1">
        <h1 class="font-serif font-semibold">{{ manifest.name }}</h1>
        <span v-if="manifest.repoBadge" class="text-xs text-muted" :title="manifest.repository">{{ manifest.repoBadge }} · {{ sourceLanguage(manifest.language) }}</span>
        <span v-if="manifest.contentRating === 'ADULT'" class="badge badge-bad">{{ manifest.contentWarning === 'MIXED' ? 'Mixed' : '18+' }}</span>
        <NuxtLink v-if="manifest.capabilities?.includes('browser')" class="ml-auto inline-flex min-h-10 items-center gap-1 text-xs font-medium text-gold"
          :to="{path:'/settings',query:{source}}" :aria-label="'Browser session for ' + manifest.name"><ActionIcon name="browser" /> Session</NuxtLink>
      </header>
      <div class="mb-3 flex items-center gap-2">
        <label class="search-box"><ActionIcon name="search" /><input v-model="searchText" :enterkeyhint="pastedLink ? 'go' : 'search'" @keydown.enter.prevent="openLink" type="search" class="field min-w-0 flex-1" aria-label="Search this source" :placeholder="mangaCatalog ? (supportsLinks ? 'Title, artist, tag or URL…' : 'Title, artist, tag…') : (supportsLinks ? 'Title, author or URL…' : 'Title or author…')" /></label>
        <button v-if="pastedLink" type="button" class="btn btn-primary" :disabled="resolving" @click="openLink">{{ resolving ? 'Opening…' : 'Open' }}</button>
        <button v-else-if="visibleFields.length" class="btn btn-quiet filter-trigger" aria-haspopup="dialog" aria-label="Filters" :class="{ applied: activeFilters.length }" @click="showFilters"><ActionIcon name="filter" /> Filters<span v-if="activeFilters.length">{{ activeFilters.length }}</span></button>
      </div>
      <div v-if="activeFilters.length" class="active-filters" aria-label="Applied filters">
        <button v-for="field in activeFilters" :key="field.key" type="button" :aria-label="'Clear ' + field.key + ' filter'" @click="clearFilter(field)">
          <span><template v-if="!['genre','status','category','language'].includes(field.key)">{{ field.label }} · </template>{{ field.type === 'select' ? optionLabel(field, filters[field.key]) : filters[field.key] }}</span>
          <ActionIcon name="clear" />
        </button>
      </div>
      <p v-if="linkError" class="mb-3 text-sm text-red-300" role="alert">{{ linkError }}</p>
      <dialog ref="filterDialog" class="app-dialog catalog-dialog" aria-labelledby="catalog-filter-title" @click="($event.target === filterDialog) && filterDialog?.close()">
        <form @submit.prevent="applyFilters">
          <div class="filter-header">
            <h2 id="catalog-filter-title" tabindex="-1" autofocus class="font-serif text-xl">Filters</h2>
            <button type="button" class="btn btn-quiet" aria-label="Close filters" @click="filterDialog?.close()"><ActionIcon name="clear" /></button>
          </div>
          <div class="filter-fields">
            <label v-for="field in visibleFields" :key="field.key" class="grid min-w-0 gap-1 text-sm">
              {{ field.label }}
              <input v-if="field.type === 'select' && field.options?.length === 2 && field.options.includes('off') && field.options.includes('on')" v-model="draft[field.key]" :aria-label="field.label" type="checkbox" role="switch" true-value="on" false-value="off" class="h-5 w-5 accent-gold" />
              <select v-else-if="field.type === 'select'" v-model="draft[field.key]" :aria-label="field.label" class="field min-w-0">
                <option v-for="option in field.options" :key="option" :value="option">{{ optionLabel(field, option) }}</option>
              </select>
              <input v-else v-model="draft[field.key]" :aria-label="field.label" class="field min-w-0" :type="field.type === 'secret' ? 'password' : 'text'" />
            </label>
          </div>
          <div class="filter-actions">
            <button type="button" class="btn btn-quiet" aria-label="Clear search and filters" @click="clearFilters">Clear all</button>
            <button class="btn btn-primary" type="submit"><ActionIcon name="check" /> Apply filters</button>
          </div>
        </form>
      </dialog>
    </template>

    <p v-if="localOnly" class="text-sm text-muted">This source does not support keyword search.</p>
    <p v-else-if="needsQuery" class="text-sm text-muted">{{ supportsLinks ? 'Enter a title, author or book link' : 'Enter a title or author' }}</p>
    <template v-else-if="manifest">
      <div ref="resultTop" class="scroll-mt-28">
        <div class="catalog-tools">
          <span role="status" class="result-count">
            <template v-if="busy && !appending">Loading…</template>
            <template v-else-if="browseMode === 'pages'">Page {{ page }}</template>
            <template v-else>{{ results.length }} {{ results.length === 1 ? 'result' : 'results' }}</template>
          </span>
          <BrowseModeToggle v-model="browseMode" />
          <button type="button" class="display-toggle" :aria-label="listView ? 'Grid view' : 'List view'" :title="listView ? 'Grid view' : 'List view'" @click="state.display = listView ? 'grid' : 'list'">
            <ActionIcon :name="listView ? 'grid' : 'list'" />
          </button>
        </div>
        <p v-if="error" role="alert" class="surface mb-6 rounded-xl border-[#b75b65]/40 p-4 text-sm text-red-300">{{ error }} <button class="ml-2 font-semibold text-gold underline" @click="loadPage(failedPage)"><ActionIcon name="retry" /> Retry</button></p>
        <LoadingSkeleton v-if="!error && ((!initialized && !results.length) || (busy && !appending))" :variant="skeleton" :count="12" label="Loading source results" />
        <section v-else-if="results.length" aria-label="Source results" :aria-busy="busy" :class="listView ? 'catalog-list' : 'grid grid-cols-2 gap-2 min-[380px]:grid-cols-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-5 xl:grid-cols-6'">
          <SourceMangaCard v-for="item in results" :key="item.sourceNovelId" :source="source" :item="item" :icon="manifest.icon" :novel="!mangaCatalog" :list="listView" />
        </section>
        <section v-else-if="initialized && !busy && !error" class="surface rounded-3xl px-4 py-6 text-center"><div class="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-white/5 font-serif text-2xl text-gold">{{ manifest.icon }}</div><h2 class="mt-5 font-serif text-2xl font-semibold">No matching titles</h2><p v-if="hasNext || page > 1" class="mt-2 text-sm text-muted">Try another page or clear your filters.</p><button v-if="activeFilters.length || query" class="btn btn-quiet mt-3" @click="clearFilters">Clear search and filters</button></section>
      </div>

      <LoadingSkeleton v-if="appending && busy" :variant="skeleton" :count="3" label="Loading more results" class="mt-4" />
      <div v-if="browseMode === 'pages' && (results.length || page > 1 || hasNext)" class="mt-8 flex items-center justify-center gap-3"><button class="btn btn-quiet" :disabled="busy || page <= 1" @click="previousPage"><ActionIcon name="back" /> Previous</button><span class="min-w-20 text-center text-sm text-muted">Page <strong class="text-white">{{ page }}</strong></span><button class="btn btn-quiet" :disabled="busy || !canGoNext" @click="nextPage"><ActionIcon name="next" /> Next</button></div>
      <div v-else-if="browseMode === 'infinite'" ref="sentinel" class="py-10 text-center text-sm text-muted"><button v-if="hasNext" class="btn btn-quiet" :disabled="busy" @click="loadMore"><ActionIcon name="down" /> {{ busy ? 'Loading more…' : 'Load more results' }}</button><span v-else-if="results.length">End of results</span></div>
    </template>

    <SourceLocalMatches v-if="matchingMetadata && (localOnly || (!manifest && sourcesStatus === 'success') ||
      (initialized && !busy && !results.length && page === 1))" :source="source" :term="term" />
  </div>
</template>

<style scoped>
.catalog-placeholder { min-height:174px; display:grid; gap:10px; padding-block:8px; align-content:start; }
.catalog-placeholder :deep([data-skeleton=strip]:nth-child(2) i) { flex:1; height:44px; }
.catalog header { min-height:40px; }
#catalog-filter-title:focus { outline:none; }
.catalog-tools,.filter-header,.filter-actions,.active-filters,.active-filters button { display:flex; align-items:center; gap:8px; }
.catalog-tools { justify-content:space-between; margin-bottom:8px; }
.result-count { margin-right:auto; color:var(--muted); font-size:.82rem; font-variant-numeric:tabular-nums; white-space:nowrap; }
.display-toggle { display:grid; place-items:center; width:44px; height:44px; flex-shrink:0; color:var(--muted); border:1px solid var(--line); border-radius:12px; }
.display-toggle:active,.filter-trigger.applied,.active-filters button { color:var(--accent); background:var(--accent-soft); }
.filter-trigger span { font-variant-numeric:tabular-nums; }
.active-filters { margin-top:-6px; margin-bottom:6px; overflow:auto; scrollbar-width:none; }
.active-filters button { white-space:nowrap; max-width:85%; flex:none; border-radius:10px; font-size:.82rem; padding:8px 10px; }
.active-filters span { text-overflow:ellipsis; overflow:hidden; }
.filter-header,.filter-actions { position:sticky; background:var(--panel); z-index:1; justify-content:space-between; padding:10px 16px; }
.filter-header { top:0; border-bottom:1px solid var(--line); }
.filter-actions { bottom:0; border-top:1px solid var(--line); }
.filter-actions .btn-primary { flex:1; }
.filter-fields { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(145px,100%),1fr)); gap:14px 12px; padding:16px; }
.filter-fields > label:first-child:nth-last-child(odd) { grid-column:1 / -1; }
.filter-fields label { color:var(--muted); align-content:start; }
.filter-fields .field { width:100%; text-overflow:ellipsis; color:var(--text); background-color:var(--bg); padding-left:11px; }
.filter-fields select { padding-right:28px; }
.filter-header .btn { width:44px; min-height:44px; }
.filter-actions button { min-height:44px; }
.catalog-list { display:grid; gap:0 22px; grid-template-columns:minmax(0,1fr); }
@media(min-width:1150px) { .catalog-list { grid-template-columns:repeat(2,minmax(0,1fr)); } }
@media(max-width:379px) {
  .catalog-tools { gap:4px; }
  .result-count { font-size:.76rem; }
  .catalog :deep(.browse-mode-button svg) { display:none; }
}
.catalog-dialog { overflow:auto; }
@media(min-width:640px) { .catalog-dialog { width:min(30rem,calc(100% - 2rem)); max-height:80dvh; } }
@media(max-width:639px) {
  .catalog header h1 { font-size:1.4rem; }
  .catalog-placeholder { min-height:162px; }
  .catalog .catalog-tools :deep([aria-label="Results navigation"]) { padding:2px; }

  .catalog :deep(.browse-mode-button) { padding:.2rem .5rem; }
}
</style>
