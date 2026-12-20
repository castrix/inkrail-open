<script setup lang="ts">
import { ofetch } from 'ofetch'
import { pageScroller } from '~/shared/utils/page-scroll'
const route = useRoute()
const router = useRouter()
const stringValue = (input: unknown) => typeof input === 'string' ? input : ''
type MediaFilter = 'all' | 'NOVEL' | 'MANGA' | 'REELS'
const validMedia = (input: unknown): MediaFilter => ['NOVEL', 'MANGA', 'REELS'].includes(stringValue(input)) ? input as MediaFilter : 'all'
const defaultView = (media: string): 'list' | 'grid' => media === 'MANGA' || media === 'REELS' ? 'grid' : 'list'

const activeLibraryId = ref(stringValue(route.query.library) || 'all')
const query = ref(stringValue(route.query.q))
const mediaFilter = ref<MediaFilter>(validMedia(route.query.media))
const authorFilter = ref(stringValue(route.query.author))
const languageFilter = ref(stringValue(route.query.language))
const tagFilter = ref(stringValue(route.query.tag))
type View = 'list' | 'grid'
// Read the preference during SSR so the skeleton and first paint use the same layout.
// Only library IDs are stored. The All tab also remembers each format.
const shelfViews = useCookie<Record<string, View>>('inkrail-library-views', {
  default: () => ({}), maxAge: 365 * 24 * 3600, sameSite: 'lax', watch: 'shallow'
})
const shelfKey = () => activeLibraryId.value + '.' + (activeLibraryId.value === 'all' ? mediaFilter.value : 'all')
function shelfView(explicit?: unknown): View {
  const preferred = shelfViews.value?.[shelfKey()]
  if (explicit === 'list' || explicit === 'grid') return explicit
  return preferred === 'list' || preferred === 'grid' ? preferred : defaultView(mediaFilter.value)
}
const viewMode = ref<View>(shelfView(route.query.view))
const { mode: browseMode } = useBrowseMode()
const { adultTitles, visibility } = useLibraryVisibility()
const privateTabs = usePrivateLibraryTabs()
const { allAdult, allPrivate } = useAllLibraryFilters()
const isAll = computed(() => activeLibraryId.value === 'all')
const allFiltersActive = computed(() => isAll.value && (allAdult.value || allPrivate.value))
const displayLimited = computed(() => allAdult.value && !adultTitles.value)
const allDisplayNote = computed(() => displayLimited.value ? 'Adult titles are hidden by' : 'Adult titles also follow')
// The response also carries the All tab's count on individual shelves.
const listingKey = computed(() => [visibility.value, allAdult.value, allPrivate.value].join(':'))
const libraryPage = ref(1)
const libraryPageSize = 40
const libraryRequest = computed<Record<string, string>>(() => ({
  ...(activeLibraryId.value !== 'all' ? { libraryId: activeLibraryId.value } : {}),
  q: query.value.trim(), media: mediaFilter.value, author: authorFilter.value, language: languageFilter.value, tag: tagFilter.value, stats: '0'
}))
const { ready, response, pending, loadingMore, error: fetchError, sentinel, loadMore, retry, refresh: refreshLibrary, renameShelf, clearCache } = useLibraryPages(libraryRequest, listingKey, computed(() => browseMode.value === 'infinite'))
const { data: deliverySettings } = useNuxtData<{ cdn: boolean, provider: string }>('cloud-settings')
watch(() => deliverySettings.value?.cdn ? deliverySettings.value.provider : deliverySettings.value?.cdn, (enabled: string | boolean | undefined, previous: string | boolean | undefined) => {
  if (previous !== undefined && enabled !== previous) void refreshLibrary()
})
const librariesRequest = useLazyFetch<any[]>('/api/libraries', { watch: [visibility] })
const { data: libraries, error: shelvesError, refresh: refreshLibraries } = librariesRequest
const tabLibraries = computed(() => libraries.value?.filter((shelf: any) => privateTabs.value || !shelf.isPrivate))
const novels = computed<any[]>(() => response.value?.items || [])
if (import.meta.server) await Promise.all([ready, librariesRequest])
// SSR watchers do not rerun after async data settles; commit the first page before rendering.
if (!response.value && ready.data.value) response.value = ready.data.value
if (ready.error.value) fetchError.value = 'Could not open your library. Please retry.'
const actionsFor = ref<any>(null)
const progressMessage = ref('')
let messageTimer: ReturnType<typeof setTimeout> | undefined
function downloadUpdated(message: string, removed: boolean) {
  const title = actionsFor.value
  if (removed && title?.sourceSite === 'archive') {
    void Promise.all([refreshLibrary(), refreshLibraries()])
  } else if (removed && title) title[title.mediaType !== 'NOVEL' ? 'downloadedPageCount' : 'scrapedCount'] = 0
  checkProgress = true
  actionsFor.value = null
  progressMessage.value = message
  clearTimeout(messageTimer)
  messageTimer = setTimeout(() => { progressMessage.value = '' }, 4200)
}
onBeforeUnmount(() => clearTimeout(messageTimer))
const filtersOpen = ref(false)
const removeTarget = ref<any>(null)
const creating = ref(false)
const newLibraryName = ref('')
const newLibraryPrivate = ref(false)
const privacySaving = ref(false)
const selectedLibrary = computed(() => libraries.value?.find(library => library.id === activeLibraryId.value))
watch(privateTabs, (show: boolean) => {
  if (!show && selectedLibrary.value?.isPrivate) selectLibrary('all')
})
const libraryError = ref('')
let applyingRoute = false
const removingId = ref('')
const moveNovel = ref<any>(null)
const moveLibraryId = ref('')
const moving = ref(false)
watch(listingKey, () => {
  // A different browser tab may have just hidden the active title.
  actionsFor.value = null
  moveNovel.value = null
  removeTarget.value = null
  checkProgress = true
})

function urlState() {
  return {
    library: activeLibraryId.value,
    ...(query.value ? { q: query.value } : {}),
    media: mediaFilter.value,
    ...(authorFilter.value ? { author: authorFilter.value } : {}),
    ...(languageFilter.value ? { language: languageFilter.value } : {}),
    ...(tagFilter.value ? { tag: tagFilter.value } : {}),
    view: viewMode.value
  }
}

watch(() => route.query, (next: Record<string, any>) => {
  applyingRoute = true
  activeLibraryId.value = stringValue(next.library) || 'all'
  query.value = stringValue(next.q)
  mediaFilter.value = validMedia(next.media)
  authorFilter.value = stringValue(next.author)
  languageFilter.value = stringValue(next.language)
  tagFilter.value = stringValue(next.tag)
  viewMode.value = shelfView(next.view)
  nextTick(() => { applyingRoute = false })
})

watch([activeLibraryId, query, mediaFilter, authorFilter, languageFilter, tagFilter, viewMode], () => {
  if (applyingRoute) return
  const next = urlState()
  if (JSON.stringify(next) !== JSON.stringify(route.query)) {
    void router.replace({ query: next })
  }
})


const filtered = computed(() => browseMode.value === 'pages'
  ? novels.value.slice((libraryPage.value - 1) * libraryPageSize, libraryPage.value * libraryPageSize)
  : novels.value)
// The first poll covers a quick job that completed between navigation and the
// worker badge refreshing. When a queue drains, take one last reading.
const activeWorkers = useState<number | null>('active-workers', () => null)
const shelfBooks = ref<HTMLElement>()
let checkProgress = true
watch([activeWorkers, activeLibraryId, libraryPage], () => { checkProgress = true })
type Totals = { total: number; completed: number }
useVisiblePolling(async () => {
  if (pending.value || (!checkProgress && !activeWorkers.value)) return
  const nearby = new Set([...(shelfBooks.value?.querySelectorAll<HTMLElement>('[data-book-id]') ?? [])].filter((el: HTMLElement) => {
    const rect = el.getBoundingClientRect()
    return rect.bottom >= -200 && rect.top <= window.innerHeight + 200
  }).map((el: HTMLElement) => el.dataset.bookId))
  const items = filtered.value.filter((item: any) => nearby.has(item.id))
  if (!items.length) return
  for (let offset = 0; offset < items.length; offset += 80) {
    const batch = items.slice(offset, offset + 80)
    const ids = batch.map((item: any) => item.id).join(',')
    const counts = await ofetch<Record<string, { pages?: Totals; chapters?: Totals }>>('/api/library/download-counts', { query: { ids, totals: 1 }, cache: 'no-store' })
    for (const item of batch) {
      const visual = item.mediaType !== 'NOVEL'
      const count = counts[item.id]?.[visual ? 'pages' : 'chapters']
      if (!count) continue
      item.chapterCount = count.total
      item[visual ? 'downloadedPageCount' : 'scrapedCount'] = count.completed
    }
  }
  checkProgress = Boolean(activeWorkers.value)
}, 10000)
const loadedLibraryPages = computed(() => Math.max(1, Math.ceil(novels.value.length / libraryPageSize)))
const canNextLibraryPage = computed(() => libraryPage.value < loadedLibraryPages.value || Boolean(response.value?.hasMore))
const mangaAuthors = computed<string[]>(() => response.value?.facets?.authors || [])
const mangaLanguages = computed<string[]>(() => response.value?.facets?.languages || [])
const mangaTags = computed<string[]>(() => response.value?.facets?.tags || [])
const hasFilters = computed(() => Boolean(query.value || mediaFilter.value !== 'all' || authorFilter.value || languageFilter.value || tagFilter.value))
const hiddenShelf = computed(() => !hasFilters.value && selectedLibrary.value?.visibleCount === 0 &&
  selectedLibrary.value._count.novels > 0)
// A partly hidden shelf keeps its normal grid. Give it the same way back to
// Display settings as the empty state, without naming the hidden category.
const hiddenCount = computed(() => {
  const shelf = selectedLibrary.value
  if (isAll.value || adultTitles.value || !shelf?.visibleCount || hasFilters.value) return 0
  return Math.max(0, shelf._count.novels - shelf.visibleCount)
})
const pickerOpen = ref(false)
async function updateShelves(switchTo?: string, rename?: { id: string, name: string }) {
  if (rename) {
    renameShelf(rename.id, rename.name)
    await refreshLibraries()
    return
  }
  libraryPage.value = 1
  if (switchTo && activeLibraryId.value !== switchTo) {
    clearCache()
    activeLibraryId.value = switchTo
    viewMode.value = shelfView()
    await refreshLibraries()
  } else {
    await Promise.all([refreshLibraries(), refreshLibrary()])
  }
}

useThreadShelfUpdates(async () => {
  // Keep a reader's place when they have paged far into a collection.
  if (libraryPage.value > 1 || novels.value.length > libraryPageSize || loadingMore.value) {
    clearCache()
    await refreshLibraries()
    return
  }
  await updateShelves()
})

function downloadCount(novel: any) {
  return novel.mediaType !== 'NOVEL' ? novel.downloadedPageCount : novel.scrapedCount
}

function setMedia(media: MediaFilter) {
  mediaFilter.value = media
  viewMode.value = shelfView()
  authorFilter.value = ''; languageFilter.value = ''; tagFilter.value = ''
}

function selectLibrary(libraryId: string) {
  pickerOpen.value = false
  if (activeLibraryId.value === libraryId) return
  activeLibraryId.value = libraryId
  viewMode.value = shelfView()
}

function setView(mode: View) {
  viewMode.value = mode
  const key = shelfKey()
  const saved = Object.entries(shelfViews.value || {}).filter(([id, view]) => id !== key && (view === 'list' || view === 'grid'))
  // Keep recent entries within browser cookie limits even with a large collection.
  const next = Object.fromEntries([...saved, [key, mode]])
  while (saved.length && encodeURIComponent(JSON.stringify(next)).length > 3600) delete next[saved.shift()![0]]
  shelfViews.value = next
}

function clearFilters() {
  if (isAll.value) { allAdult.value = false; allPrivate.value = false }
  query.value = ''
  authorFilter.value = ''
  languageFilter.value = ''
  tagFilter.value = ''
  setMedia('all')
}

async function previousLibraryPage() {
  if (libraryPage.value <= 1) return
  libraryPage.value--
  await nextTick(); pageScroller().scrollTo({ top: 0, behavior: 'smooth' })
}

async function nextLibraryPage() {
  if (!canNextLibraryPage.value || loadingMore.value) return
  if (libraryPage.value >= loadedLibraryPages.value && response.value?.hasMore) await loadMore()
  if (libraryPage.value < loadedLibraryPages.value) libraryPage.value++
  await nextTick(); pageScroller().scrollTo({ top: 0, behavior: 'smooth' })
}

watch([libraryRequest, listingKey], () => { libraryPage.value = 1 })
watch(browseMode, () => { libraryPage.value = 1 })

async function addLibrary(event: SubmitEvent) {
  const launch = prepareFlight('library', event)
  const name = newLibraryName.value.trim()
  if (!name) return
  libraryError.value = ''
  try {
    const library: any = await $fetch('/api/libraries', { method: 'POST', body: { name, isPrivate: newLibraryPrivate.value } })
    await refreshLibraries()
    selectLibrary(library.id)
    newLibraryName.value = ''
    newLibraryPrivate.value = false
    creating.value = false
    launch()
  } catch (cause: any) { libraryError.value = cause?.data?.statusMessage || 'Could not create library.' }
}

async function removeFromLibrary(novel: any) {
  if (removingId.value) return
  if (removeTarget.value?.id !== novel.id) { removeTarget.value = novel; return }
  removingId.value = novel.id
  libraryError.value = ''
  try {
    await $fetch('/api/library/bookmark', {
      method: 'DELETE',
      body: { novelId: novel.id, ...(activeLibraryId.value !== 'all' ? { libraryId: activeLibraryId.value } : {}) }
    })
    await Promise.all([refreshLibrary(), refreshLibraries()])
  } catch (cause: any) { libraryError.value = cause?.data?.statusMessage || 'Could not remove this bookmark.' }
  finally { removingId.value = ''; removeTarget.value = null }
}

async function setLibraryPrivacy(isPrivate: boolean) {
  if (!selectedLibrary.value || privacySaving.value) return
  privacySaving.value = true; libraryError.value = ''
  try {
    await $fetch(`/api/libraries/${selectedLibrary.value.id}`, { method: 'PATCH', body: { isPrivate } })
    await Promise.all([refreshLibrary(), refreshLibraries()])
  } catch (cause: any) { libraryError.value = cause?.data?.statusMessage || 'Could not update library privacy.' }
  finally { privacySaving.value = false }
}

function openMove(novel: any) {
  moveNovel.value = novel
  moveLibraryId.value = novel.libraries?.[0]?.id || libraries.value?.[0]?.id || ''
}

async function moveBookmark(event: MouseEvent) {
  const launch = prepareFlight('library', event)
  if (!moveNovel.value || !moveLibraryId.value || moving.value) return
  moving.value = true
  libraryError.value = ''
  try {
    await $fetch('/api/library/bookmark', {
      method: 'PATCH', body: { novelId: moveNovel.value.id, libraryId: moveLibraryId.value }
    })
    moveNovel.value = null
    launch()
    await Promise.all([refreshLibrary(), refreshLibraries()])
  } catch (cause: any) { libraryError.value = cause?.data?.statusMessage || 'Could not move this bookmark.' }
  finally { moving.value = false }
}
</script>

<template>
  <div class="collection-page mx-auto max-w-7xl px-5 pb-28 pt-5 md:pb-32 md:pt-8">
    <header class="shelf-title">
      <h1><button class="shelf-picker" aria-label="Switch library" aria-haspopup="dialog" @click="pickerOpen = true"><span class="truncate" v-if="!privateTabs && selectedLibrary?.isPrivate">{{ selectedLibrary.name }}</span><template v-else>Library</template> <ActionIcon name="down" hint /></button></h1>
      <div class="flex items-center gap-2">
        <div class="view-switch" role="group" aria-label="Library layout">
          <button v-for="mode in (['list', 'grid'] as const)" :key="mode" :aria-label="mode === 'list' ? 'List view' : 'Grid view'" :aria-pressed="viewMode === mode" @click="setView(mode)"><ActionIcon :name="mode" /></button>
        </div>
        <button class="icon-button add-shelf" aria-label="New library" title="New library" aria-haspopup="dialog" @click="libraryError = ''; creating = true"><ActionIcon name="plus" hint /></button>
      </div>
    </header>
    <OverflowTabs label="Bookmark destinations" strip-class="library-shelf-strip">
      <button :aria-pressed="isAll" :aria-haspopup="isAll ? 'dialog' : undefined" :title="isAll ? 'All filters' : 'All'"
        @click="isAll ? filtersOpen = true : selectLibrary('all')">
        All <ActionIcon name="filter" /><span>{{ response?.allCount ?? '…' }}</span>
      </button>
      <LoadingSkeleton v-if="!libraries && !shelvesError" variant="strip" label="Loading libraries" />
      <button v-for="library in tabLibraries" :key="library.id" :aria-pressed="activeLibraryId === library.id" @click="selectLibrary(library.id)">
        <template v-if="library.isPrivate"><ActionIcon name="lock" /><span class="sr-only">Private</span></template><span class="truncate" :title="library.name">{{ library.name }}</span> <span>{{ library.visibleCount ?? library._count.novels }}</span>
      </button>
    </OverflowTabs>
    <LibrarySwitcher
      v-if="pickerOpen" :libraries="libraries" :active-id="activeLibraryId" :all-count="response?.allCount"
      :failed="!!shelvesError" :reload="updateShelves" @close="pickerOpen = false" @select="selectLibrary" @retry="refreshLibraries()"
    />
    <AppDialog v-if="creating" title="New library" @close="creating = false">
      <form class="grid gap-4" @submit.prevent="addLibrary">
        <label>Library name<input v-model="newLibraryName" class="field mt-2" maxlength="60" placeholder="e.g. Weekend reads" required /></label>
        <label class="flex items-center justify-between gap-2"><span>Private library</span><input v-model="newLibraryPrivate" type="checkbox" role="switch" /></label>
        <p v-if="libraryError" role="alert" class="text-sm text-[#efa58b]">{{ libraryError }}</p>
        <button class="btn btn-primary" :disabled="!newLibraryName.trim()"><ActionIcon name="plus" /> Create library</button>
      </form>
    </AppDialog>
    <p v-if="libraryError && !creating" role="alert" class="mb-3 text-sm text-[#efa58b]">{{ libraryError }}</p>
    <section class="collection-search">
      <label class="search-box"><ActionIcon name="search" /><input v-model="query" type="search" enterkeyhint="search" aria-label="Search your library" class="field" placeholder="Search library" @keydown.enter="($event.target as HTMLInputElement).blur()" /></label>
      <NuxtLink v-if="hiddenCount" to="/settings#display" :prefetch="false" class="inline-flex min-h-11 shrink-0 items-center text-xs font-medium text-gold"
        :aria-label="hiddenCount + (hiddenCount === 1 ? ' title hidden' : ' titles hidden') + ' · Display settings'">
        <span class="inline-flex items-center gap-0.5 rounded-lg bg-[var(--accent-soft)] px-2 py-1.5">{{ hiddenCount }} hidden <ActionIcon name="next" /></span>
      </NuxtLink>
      <button class="icon-button" :class="{ applied: hasFilters || allFiltersActive }" aria-label="Library options" :title="isAll ? 'All filters' : 'Library options'" aria-haspopup="dialog" @click="filtersOpen = true"><ActionIcon name="filter" hint /></button>
    </section>
    <div v-if="(hasFilters || allFiltersActive) && response?.total !== 0" class="flex items-center justify-between gap-2 text-sm text-muted">
      <span role="status">{{ response?.total ?? '…' }} {{ response?.total === 1 ? 'title' : 'titles' }}<template v-if="isAll && allAdult"> · 18+</template><template v-if="selectedLibrary?.isPrivate || (isAll && allPrivate)"> · Private</template></span>
      <button class="min-h-11 shrink-0 text-gold" @click="clearFilters">Clear filters</button>
    </div>
    <ShelfBookActions v-if="actionsFor" :book="actionsFor" @close="actionsFor = null" @updated="downloadUpdated"
      @move="openMove(actionsFor); actionsFor = null" @unbookmark="removeFromLibrary(actionsFor); actionsFor = null" />
    <p v-if="progressMessage" role="status" class="shelf-notice">{{ progressMessage }}</p>
    <AppDialog v-if="filtersOpen" class="library-filters" :title="isAll ? 'All filters' : 'Library options'" @close="filtersOpen = false"><div class="grid gap-4">
      <fieldset v-if="isAll" class="all-visibility">
        <legend>Show in All</legend>
        <label><span class="all-age" aria-hidden="true">18+</span> Adult titles
          <input v-model="allAdult" type="checkbox" role="switch" aria-label="Include adult titles in All" aria-describedby="all-display-note" />
        </label>
        <label><ActionIcon name="lock" /> Private libraries
          <input v-model="allPrivate" type="checkbox" role="switch" aria-label="Include private libraries in All" />
        </label>
        <p id="all-display-note" aria-live="polite">{{ allDisplayNote }} <NuxtLink to="/settings#display">Display settings</NuxtLink>.</p>
      </fieldset>
      <div v-else-if="selectedLibrary">
        <label class="flex items-center justify-between gap-2"><span>Private library</span><input type="checkbox" role="switch" :checked="selectedLibrary.isPrivate" :disabled="privacySaving" @change="setLibraryPrivacy(($event.target as HTMLInputElement).checked)" /></label>
        <p class="text-xs text-muted">{{ selectedLibrary.isPrivate ? 'Hidden from All and search unless you include private libraries.' : 'Titles follow the filters in All and search.' }}</p>
      </div>
      <fieldset><legend class="mb-2">Page navigation</legend><BrowseModeToggle v-model="browseMode" /></fieldset>
      <div class="library-facets">
        <label>Format<select aria-label="Format" :value="mediaFilter" class="field mt-1" @change="setMedia(($event.target as HTMLSelectElement).value as any)"><option value="all">All formats</option><option value="NOVEL">Novels</option><option value="MANGA">Manga</option><option value="REELS">Reels</option></select></label>
        <template v-if="mediaFilter !== 'NOVEL'">
          <label>{{ mediaFilter === 'MANGA' ? 'Manga author' : 'Creator' }}<select v-model="authorFilter" class="field mt-1"><option value="">Any</option><option v-for="author in mangaAuthors" :key="author">{{ author }}</option></select></label>
          <label>{{ mediaFilter === 'MANGA' ? 'Manga language' : 'Language' }}<select v-model="languageFilter" class="field mt-1"><option value="">Any</option><option v-for="language in mangaLanguages" :key="language">{{ language }}</option></select></label>
          <label>{{ mediaFilter === 'MANGA' ? 'Manga tag' : 'Tag' }}<select v-model="tagFilter" class="field mt-1"><option value="">Any</option><option v-for="tag in mangaTags" :key="tag">{{ tag }}</option></select></label>
        </template>
      </div>
      <div class="filter-actions"><button class="btn btn-quiet" @click="clearFilters"><ActionIcon name="clear" /> Clear filters</button><button class="btn btn-primary" @click="filtersOpen = false"><ActionIcon name="check" /> {{ pending ? 'Updating…' : 'Show ' + (response?.total ?? 0) + (response?.total === 1 ? ' title' : ' titles') }}</button></div>
    </div></AppDialog>
    <p v-if="fetchError" role="alert" class="mb-4 text-sm text-[#efa58b]">{{ fetchError }} <button class="underline" @click="retry"><ActionIcon name="retry" /> Retry</button></p>
    <p v-if="pending && filtered.length" role="status" class="sr-only">Updating titles…</p>
    <LoadingSkeleton v-if="!fetchError && (!response || (pending && !filtered.length))" label="Opening your library" :variant="viewMode === 'list' ? 'book-list' : 'books'" :count="9" class="shelf-loading" />
    <section v-else-if="filtered.length" ref="shelfBooks" class="shelf-books" :aria-busy="pending" :class="viewMode" :aria-label="`${response?.total} titles`">
      <ShelfBookCard v-for="novel in filtered" :key="novel.id" :id="novel.id"
        :to="novel.mediaType === 'REELS' ? '/reels/' + novel.slug + '?view=grid' : novel.mediaType === 'MANGA' ? `/manga/${novel.slug}` : `/novels/${novel.slug}`"
        :cover="novel.coverUrl" :cover-title="novel.titleOriginal" :title="novel.titleTranslated || novel.titleOriginal"
        @options="actionsFor = novel">
        <template #kind>
              <span v-if="novel.contentRating === 'ADULT'" class="text-[#ff9b9b]">18+</span>
              <span>{{ novel.threadSource ? 'Thread' : novel.mediaType === 'REELS' ? 'Reels' : novel.mediaType === 'MANGA' ? 'Manga' : 'Novel' }}</span>
              <span v-if="novel.category && !novel.threadSource" class="truncate">{{ novel.category }}</span>
              <span v-if="novel.sourceStatus && !novel.threadSource" class="truncate">{{ novel.sourceStatus }}</span>
        </template>
        <p class="creator truncate">{{ novel.mediaType === 'REELS' ? novel.chapterCount + (novel.chapterCount === 1 ? ' saved clip' : ' saved clips') : novel.threadSource || novel.author || 'Unknown creator' }}<template v-if="viewMode === 'list' && novel.libraries.length"> · {{ novel.libraries.map((item: any) => item.name).join(', ') }}</template></p>
            <div class="download-info" :class="{ complete: novel.chapterCount && downloadCount(novel) === novel.chapterCount }">
              <ActionIcon name="download" />
              <span v-if="novel.mediaType === 'REELS'">{{ downloadCount(novel) }} downloaded</span>
              <span v-else-if="novel.threadSource">{{ downloadCount(novel) }} {{ downloadCount(novel) === 1 ? 'file' : 'files' }}<span class="sr-only"> downloaded</span></span>
              <span v-else>{{ downloadCount(novel) }}/{{ novel.chapterCount }} {{ novel.mediaType === 'MANGA' ? 'pages' : 'chapters' }}<span class="sr-only"> downloaded</span></span>
            </div>
      </ShelfBookCard>
    </section>
    <LibraryEmpty v-else-if="!fetchError" :all="isAll" :filtered="hasFilters" :hidden="hiddenShelf"
      :display-limited="displayLimited" :fresh="isAll && !hasFilters && !!libraries && libraries.every(s => s.isDefault && !s._count.novels)"
      @filters="filtersOpen = true" @clear="clearFilters" />

    <LoadingSkeleton v-if="loadingMore" :variant="viewMode === 'list' ? 'book-list' : 'books'" :count="3" class="mt-3" label="Loading more titles" />
    <div ref="sentinel" class="py-8 text-center text-sm text-muted">
      <div v-if="browseMode === 'pages' && filtered.length" class="flex flex-wrap items-center justify-center gap-2"><button class="btn btn-quiet" :disabled="pending || libraryPage <= 1" @click="previousLibraryPage"><ActionIcon name="back" /> Previous</button><span class="min-w-20">Page <strong class="text-white">{{ libraryPage }}</strong></span><button class="btn btn-quiet" :disabled="pending || loadingMore || !canNextLibraryPage" @click="nextLibraryPage"><ActionIcon name="next" /> {{ loadingMore ? 'Loading…' : 'Next' }}</button></div>
      <template v-else><button v-if="response?.hasMore" class="btn btn-quiet" :disabled="pending || loadingMore" @click="loadMore"><ActionIcon name="down" /> {{ loadingMore ? 'Loading more…' : 'Load more' }}</button><span v-else-if="filtered.length && !pending">{{ response?.total === 1 ? '1 title loaded' : 'All ' + response?.total + ' titles loaded' }}</span></template>
    </div>
    <AppDialog v-if="moveNovel" title="Change bookmark destination" @close="moveNovel = null">
      <section class="surface w-full max-w-md rounded-3xl p-6 shadow-2xl"><p class="text-xs font-semibold uppercase tracking-[.2em] text-gold">Bookmark destination</p><h2 class="mt-3 line-clamp-2 font-serif text-2xl font-semibold">{{ moveNovel.titleTranslated || moveNovel.titleOriginal }}</h2><label for="move-library" class="mt-6 block text-xs text-muted">Library</label><select id="move-library" v-model="moveLibraryId" class="field mt-2"><option v-for="library in libraries" :key="library.id" :value="library.id">{{ library.name }}</option></select><div class="mt-6 flex justify-end gap-2"><button class="btn btn-quiet" :disabled="moving" @click="moveNovel = null"><ActionIcon name="clear" /> Cancel</button><button class="btn btn-primary" :disabled="moving || !moveLibraryId" @click="moveBookmark"><ActionIcon name="check" /> {{ moving ? 'Saving…' : 'Save destination' }}</button></div></section>
    </AppDialog>
    <AppDialog v-if="removeTarget" title="Remove bookmark?" @close="removeTarget = null"><p class="mb-5">Remove {{ removeTarget.titleTranslated || removeTarget.titleOriginal }} from {{ activeLibraryId === 'all' ? 'your libraries' : 'this library' }}? Downloaded files and reading progress stay on this computer.</p><button class="btn btn-danger" :disabled="Boolean(removingId)" @click="removeFromLibrary(removeTarget)"><ActionIcon name="remove" /> Remove bookmark</button></AppDialog>
  </div>
</template>
