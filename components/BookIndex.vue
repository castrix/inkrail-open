<script setup lang="ts">
import { titleLinks } from '~/shared/utils/title-search'
import { threadOrigin,threadMember,threadPath, type SavedThreadPage } from '~/shared/utils/thread-archive'
import { mangaPositionKey } from '~/shared/utils/manga-position'
import { isBridgeSource, sourceLanguage } from '~/shared/utils/tachiyomi'
import { readerMedia } from '~/shared/utils/reader-media'

const props = defineProps<{ slug?: string; site?: string; bookId?: string }>()
const saved = Boolean(props.slug)
const endpoint = saved ? '/api/manga/' + encodeURIComponent(props.slug!)
  : '/api/sources/' + props.site + '/books/' + encodeURIComponent(props.bookId!)
const libraryCache = useState('library-pages-v2', () => ({}))
const entryRequest = useLazyFetch<any>(endpoint, {
  deep: false,
  query: saved ? { compact: 1 } : isBridgeSource(props.site!) ? { index: 1 } : { index: 1, compact: 1 }
})
const { data: entry, error, refresh, pending } = entryRequest
const preferenceRequest = useLazyFetch<any>('/api/libraries/preference', {
  query: { sourceSite: props.site }, immediate: !saved, watch: false
})
const { data: libraryPreference, error: preferenceError, refresh: refreshPreference } = preferenceRequest
await Promise.all([entryRequest, preferenceRequest])
const source = computed(() => props.site || entry.value?.sourceSite)
const id = computed(() => props.bookId || entry.value?.sourceNovelId)
const sourcePath = computed(() => '/sources/' + source.value + '/books/' + encodeURIComponent(id.value))
const progressiveGallery = props.site === 'hitomi' || props.site === 'nhentai'
const archive = computed(() => source.value === 'archive')
const forum = computed(()=>archive.value?threadOrigin(entry.value?.sourceNovelId):undefined)
const book = computed<any>(() => {
  const row = entry.value
  if (!saved || !row) return row
  const local = row.mangaPages || []
  const remote = row.directoryPages?.length && row.sourceSite !== 'ehentai' ? row.directoryPages : null
  const lookup = remote ? new Map<string, any>(local.map((page: any) => [page.sourcePageId, page])) : null
  return {
    ...row, language: row.sourceLanguage, forum:forum.value,
    // Avoid copying full local records and building a second index for
    // titles whose local pages already are the directory.
    pages: (remote || local).map((page: any) => ({
      id: page.id, position: page.position, sourcePageId: page.sourcePageId,
      post:forum.value?threadMember(page.sourcePageId):undefined,
      local: lookup ? lookup.get(page.sourcePageId) : page
    })),
    localNovel: { id: row.id, slug: row.slug, libraries: (row.libraryEntries || []).map((entry: any) => entry.library) }
  }
})
const linkedNovel = computed(() => book.value?.linkedSlug || (book.value?.mediaType === 'NOVEL' && book.value.localNovel?.libraries?.length ? book.value.localNovel.slug : ''))
const { display, language, supported, selectLanguage, translating } = useNovelLanguage(computed(() => linkedNovel.value ? null : book.value))
useHead({ title: () => (display.value?.titleOriginal || 'Title') + ' — Inkrail' })
const cover = computed(() => {
  const row = book.value
  if (saved) return row.coverPath || row.coverUrl ? '/api/novels/' + row.id + '/cover?v=' + encodeURIComponent(row.updatedAt || '') : null
  return row?.coverUrl ? '/api/sources/' + source.value + '/cover/' + encodeURIComponent(id.value) : null
})
const busy = ref(false), message = ref(''), activeAction = ref<'download-all' | 'download-selection' | ''>('')
const currentLibrary = computed(() => book.value?.localNovel?.libraries?.[0])
const rememberedLibrary = computed(() => libraryPreference.value?.remembered && libraryPreference.value.name
  ? { id: libraryPreference.value.libraryId, name: libraryPreference.value.name } : undefined)
const selectedLibraryId = computed(() => currentLibrary.value?.id || libraryPreference.value?.libraryId)
const selectedLibraryName = computed(() => currentLibrary.value?.name || libraryPreference.value?.name || 'library')
async function changedShelf(text: string) {
  message.value = text
  await Promise.all([refresh(), !saved && refreshPreference()])
}
const isTorrentSource = computed(() => book.value?.isTorrent || source.value === 'ehentai')
const libraryLoading = computed(() => !saved && !currentLibrary.value && !libraryPreference.value && !preferenceError.value)
const isManga = computed(() => book.value?.mediaType === 'MANGA')
const syncAvailable = computed(() => !!(isManga.value && book.value?.localNovel && book.value?.mangaChapters?.length))
const syncSlug = computed(() => props.slug || book.value?.localNovel?.slug)
const syncing = ref(false)
async function syncNow(event: MouseEvent) {
  const slug = syncSlug.value
  if (!slug || !syncAvailable.value || busy.value) return
  const launch = prepareFlight('workspace', event)
  syncing.value = true
  busy.value = true
  message.value = ''
  try {
    const result: { added: number, total: number, queued: number } = await $fetch('/api/manga/' + encodeURIComponent(slug) + '/sync', { method: 'POST' })
    if (result.queued > 0) launch()
    message.value = !result.added ? 'Chapter list is up to date.'
      : result.added + (result.added === 1 ? ' new chapter.' : ' new chapters.') + (result.queued ? ' Download queued.' : ' No new download needed.')
    libraryCache.value = {}
    await refresh()
  } catch (cause: any) {
    message.value = cause?.data?.statusMessage || 'Could not sync chapters. Try again.'
  } finally {
    syncing.value = false
    busy.value = false
  }
}
const links = computed(() => titleLinks(book.value, display.value, props.site))
const readerPath = computed(() => saved ? '/manga/' + props.slug + '/read' : sourcePath.value + '/read')
const downloaded = computed(() => !isManga.value
  ? (book.value?.chapters || []).filter((ch: any) => ch.local?.scrapeStatus === 'COMPLETED').length
  : book.value?.deferredChapters
  ? (book.value?.mangaChapters || []).reduce((total: number, ch: any) => total + (ch.saved || 0), 0)
  : (book.value?.pages || []).filter((p: any) => p.local?.downloadStatus === 'COMPLETED').length)
const unavailable = computed(() => isManga.value ? 0 : (book.value?.chapters || []).filter((ch: any) => ch.local?.scrapeStatus === 'UNAVAILABLE').length)
const allSaved = computed(() => !isManga.value ? downloaded.value + unavailable.value > 0 && downloaded.value + unavailable.value === book.value?.chapters?.length : (book.value?.deferredChapters
  ? book.value.mangaChapters?.length && book.value.mangaChapters.every((ch: any) => ch.saved && ch.saved === ch.sourcePageIds.length)
  : book.value?.pages?.length && downloaded.value === book.value.pages.length))
const showOptions = computed(() => saved || archive.value || book.value?.syncSchedule || (isManga.value && book.value?.localNovel) || (!currentLibrary.value && preferenceError.value))
const waiting = computed(() => book.value?.activity?.busy || book.value?.activity?.paused)
const gallery = computed(() => (isManga.value && !book.value?.mangaAvailability && !book.value?.deferredChapters && !book.value?.mangaChapters?.length)
  || ['nhentai', 'hentainexus', 'hitomi', 'ehentai'].includes(source.value))
const checks = ref(0)
const retryDirectory = computed(() => book.value?.directoryPending && checks.value < 5)
let nextPausedCheck = 0
useVisiblePolling(async () => {
  if (busy.value || pending.value) return
  // A paused job can be resumed or canceled in another tab or on the host.
  const checkPaused = book.value?.activity?.paused && Date.now() >= nextPausedCheck
  if (book.value?.repairPending || book.value?.activity?.busy || checkPaused || (book.value?.directoryPending && checks.value < 5)) {
    const wasActive = waiting.value
    if (checkPaused) nextPausedCheck = Date.now() + 15000
    checks.value++
    await refresh()
    if (wasActive && !waiting.value) {
      libraryCache.value = {}
      message.value = book.value?.pages?.some((p: any) => p.local?.downloadStatus === 'FAILED')
        ? 'Some pages failed. Use Download to retry.' : ''
    }
  }
}, 3000)

const confirmAll = ref(false)
const { vDirectoryRow, nearby, openReader } = useDirectoryViewport()
const preparingId = ref('')
async function download(event: MouseEvent, sourcePageIds?: string[], confirmed = false) {
  if (busy.value) return
  const byChapter = book.value?.deferredChapters
  if (byChapter && !sourcePageIds && !confirmed) { confirmAll.value = true; return }
  const launch = prepareFlight('workspace', event)
  confirmAll.value = false
  preparingId.value = sourcePageIds?.[0] || ''
  activeAction.value = sourcePageIds?.length ? 'download-selection' : 'download-all'
  busy.value = true
  message.value = isTorrentSource.value ? 'Preparing the full gallery…' : sourcePageIds?.length ? (byChapter ? 'Preparing the selected chapter…' : 'Preparing the selected pages…') : 'Preparing the full download…'
  try {
    const result: any = await $fetch(`/api/downloads/${source.value}`, { method: 'POST', body: { sourceNovelId: id.value, allChapters: !!(byChapter && confirmed), [byChapter || !isManga.value ? 'sourceChapterIds' : 'sourcePageIds']: sourcePageIds, libraryId: currentLibrary.value ? undefined : selectedLibraryId.value } })
    if (result.queued > 0) launch()
    const unit = isManga.value && !result.chapterJobs ? 'page' : 'chapter'
    message.value = !result.queued ? 'All available downloads are saved or queued.' : isTorrentSource.value
      ? `Gallery queued in ${selectedLibraryName.value}.`
      : `Queued ${result.queued} ${unit}${result.queued === 1 ? '' : 's'} in ${selectedLibraryName.value}.`
    libraryCache.value = {}
    await refresh()
  } catch (cause: any) { message.value = cause.data?.data?.message || cause.data?.statusMessage || 'Could not queue the download.' }
  finally { busy.value = false; activeAction.value = ''; preparingId.value = '' }
}

const removal = ref<{ label: string; ids?: string[] } | null>(null)
const threadRemoval = shallowRef<SavedThreadPage>()
const archiveControls = ref(false)
const archiveBulkRemoval = ref(false)
const archiveVideo = computed<{ id: string; sourcePageId: string } | undefined>(() => {
  const pages = book.value?.pages
  if (!saved || !archive.value || forum.value || pages?.length !== 1 || !book.value?.localNovel) return
  const page = pages[0]
  if (page.local?.downloadStatus === 'COMPLETED' && readerMedia(page.sourcePageId)?.mediaType === 'video') {
    return { id: page.id, sourcePageId: page.sourcePageId }
  }
})
const archiveVideoRemoval = shallowRef<{ id: string; sourcePageId: string }>()
function closeArchiveControls() {
  archiveVideoRemoval.value = undefined
  archiveBulkRemoval.value = false
  archiveControls.value = false
}
async function archiveRemoved(remaining: number, text: string) {
  closeArchiveControls()
  if (remaining) void refreshArchiveStorage()
  await threadRemoved(remaining, text)
}
function refreshArchiveStorage() {
  return book.value?.localNovel ? refreshNuxtData('archive-storage-status-' + book.value.localNovel.id) : Promise.resolve()
}
async function threadRemoved(remaining: number, text: string) {
  threadRemoval.value = undefined
  libraryCache.value = {}
  if (!remaining) {
    try { localStorage.removeItem(mangaPositionKey(source.value, id.value)) } catch { /* Storage may be disabled. */ }
    const query = currentLibrary.value ? { library: currentLibrary.value.id } : undefined
    await navigateTo({ path: '/library', query }, { replace: true })
    return
  }
  busy.value = true
  try { await refresh(); message.value = text } finally { busy.value = false }
}
async function removed(text: string) {
  removal.value = null
  message.value = text
  await refresh()
}
const showPreviews = ref(true)
onBeforeRouteLeave(() => {
  showPreviews.value = false
  // Release the old document's native image requests before fetching the next route.
  if (progressiveGallery) window.stop()
})
const removeAfterHook = useRouter().afterEach((_to, _from, failure) => {
  if (failure) showPreviews.value = true
})
onScopeDispose(removeAfterHook)
</script>

<template>
  <Suspense v-if="linkedNovel">
    <LazyNovelIndex :key="linkedNovel" :slug="linkedNovel" from-source />
    <template #fallback><div class="title-index mx-auto max-w-7xl px-3 py-3"><LoadingSkeleton variant="line" class="mb-6" /><LoadingSkeleton variant="title" title-kind="novel" label="Opening novel" /></div></template>
  </Suspense>
  <div v-else class="title-index mx-auto" :class="saved ? 'max-w-7xl px-3 py-3 sm:px-5 md:py-14' : gallery ? 'max-w-6xl px-3 pb-28 pt-2 sm:px-5 md:pt-10' : 'max-w-4xl px-3 py-2 sm:px-5 sm:py-10'">
    <template v-if="saved">
      <LibraryBreadcrumbs v-if="book" :title="book.titleOriginal" :library="currentLibrary" />
      <LoadingSkeleton v-else-if="!error" variant="line" class="mb-6" label="Opening manga" />
    </template>
    <NuxtLink v-else :to="'/sources/' + source" class="inline-flex min-h-11 items-center gap-1 text-sm text-gold"><ActionIcon name="back" /> {{ gallery ? 'Back to results' : 'Browse source' }}</NuxtLink>
    <template v-if="!book && !error">
      <LoadingSkeleton variant="title" :title-kind="saved ? 'manga' : 'source'" label="Loading title" />
      <LoadingSkeleton variant="line" :class="gallery ? 'mt-8 min-h-[70px]' : 'mt-6 min-h-11'" label="Loading directory" />
      <LoadingSkeleton :variant="gallery ? 'books' : 'chapters'" :count="6" class="mt-3" label="Loading index" />
    </template>
    <PageError v-if="error" :error="error" :back-to="saved ? '/library' : '/sources/' + source" @retry="refresh()" />

    <AppDialog v-if="confirmAll" title="Download all chapters?" @close="confirmAll = false">
      <p class="mb-4 text-sm text-muted">This title has {{ book.mangaChapters.length }} chapters. Each missing chapter will be queued separately. To save just one, use its Download button.</p>
      <div class="flex justify-end gap-2">
        <button class="btn btn-quiet" @click="confirmAll = false">Cancel</button>
        <button class="btn btn-primary" @click="download($event, undefined, true)">Download all</button>
      </div>
    </AppDialog>
    <DownloadRemovalDialog v-if="removal && book?.localNovel" :novel-id="book.localNovel.id" :media="book.mediaType" :site="source" :title="display.titleOriginal"
      :scope="removal" @close="removal = null" @removed="removed" />
    <ArchiveDownloadControls v-if="(archiveControls || archiveVideoRemoval) && book?.localNovel" :novel-id="book.localNovel.id"
      :remove-video="archiveVideoRemoval" @close="closeArchiveControls" @removed="archiveRemoved" @policy-changed="refreshArchiveStorage" />
    <ArchiveBulkDeleteDialog v-if="archiveBulkRemoval && book?.localNovel" :novel-id="book.localNovel.id" @close="closeArchiveControls" @removed="archiveRemoved" />
    <ThreadFileRemovalDialog v-if="threadRemoval && forum && book?.localNovel" :page="threadRemoval" :pages="book.pages"
      :title="book.titleOriginal" :novel-id="book.localNovel.id" :shelf="currentLibrary?.name"
      @close="threadRemoval = undefined" @removed="threadRemoved" />
    <TitleOverview v-if="book" :class="{ 'translation-pending': translating, 'sync-overview': syncSlug && syncAvailable && !archive }" :title="display.titleOriginal" :cover="cover" :description="display.description">
      <template #metadata>
        <NovelLanguageSwitch v-if="supported" :language="language" @select="selectLanguage" />
        <ArchiveStorageSummary v-if="saved && archive && book.localNovel && book.pages.length" :key="book.localNovel.id" :novel-id="book.localNovel.id" />
        <p v-if="forum" class="text-gold">{{ book.category || forum.source }}</p>
        <p v-else-if="links.creators.length"><TitleSearchLinks :links="links.creators" /></p>
        <p v-else>Unknown creator</p>
        <p v-if="forum" class="text-muted">{{ currentLibrary?.name || 'Archive Collection' }}</p>
        <p v-else class="text-muted">{{ [display.sourceStatus, book.sourceName || source, book.repoBadge, book.language && sourceLanguage(book.language)].filter(Boolean).join(' · ') }}</p>
        <div class="flex flex-wrap items-center gap-1">
          <span v-if="book.contentWarning === 'MIXED'" class="badge badge-muted">Mixed</span>
          <span v-else-if="book.contentRating === 'ADULT'" class="badge badge-bad">18+</span>
          <span v-if="!forum && links.categories.length === 1" class="badge badge-muted"><TitleSearchLinks :links="links.categories" /></span>
          <span v-else-if="!isManga && !links.categories.length" class="badge badge-muted">{{ book.mediaType }}</span>
          <TitleLibraryAction v-if="!archive" :site="source" :book-id="id" :local-id="book.localNovel?.id" :current="currentLibrary"
            :remembered="rememberedLibrary" :disabled="busy" :loading="libraryLoading" @busy="busy = $event" @changed="changedShelf" />
        </div>
      </template>
      <template v-if="showOptions" #actions>
        <template v-if="forum">
          <NuxtLink class="btn btn-quiet" :to="threadPath(forum)" :prefetch="false"><ActionIcon name="browse" /> Open thread</NuxtLink>
          <NuxtLink class="btn btn-quiet" to="/sources/archive"><ActionIcon name="folder" /> Archives</NuxtLink>
          <button v-if="saved && book.localNovel" type="button" class="btn btn-quiet" @click="archiveControls = true"><ActionIcon name="folder" /> Storage</button>
        </template>
        <template v-else-if="archive">
          <a v-if="book.pages.length" class="btn btn-quiet" :href="'/api/archives/page/' + book.pages[0].id + '/original'"><ActionIcon name="download" hint /> Download original file</a>
          <button v-if="saved && book.localNovel" type="button" class="btn btn-quiet" @click="archiveControls = true"><ActionIcon name="folder" /> Storage</button>
        </template>
        <template v-else>
          <button v-if="!currentLibrary && preferenceError" class="btn btn-quiet" @click="refreshPreference()"><ActionIcon name="retry" /> Retry library check</button>
          <button v-if="syncSlug && syncAvailable" type="button" class="btn btn-quiet" :aria-busy="syncing" :disabled="busy"
            aria-label="Sync now" title="Sync and download new chapters" @click="syncNow">
            <ActionIcon name="retry" :class="{ 'animate-spin motion-reduce:animate-none': syncing }" /> {{ syncing ? 'Syncing…' : 'Sync now' }}
          </button>
          <DailySyncAction v-if="book.syncSchedule || syncAvailable" :key="book.localNovel.id" :novel-id="book.localNovel.id"
            media="MANGA" :schedule="book.syncSchedule" :disabled="busy" @notice="message = $event" @scheduled="refresh()" />
          <NuxtLink v-if="saved" :to="sourcePath" class="btn btn-quiet" aria-label="View source entry" @click.capture="linkFlight('browse', $event)"><ActionIcon name="browse" /> {{ syncAvailable ? 'Source' : 'View source entry' }}</NuxtLink>
          <NuxtLink v-else-if="book.localNovel && isManga" class="btn btn-quiet" aria-label="Open library copy" :to="'/manga/' + book.localNovel.slug" @click.capture="linkFlight('library', $event)"><ActionIcon name="library" /> {{ syncAvailable ? 'Library' : 'Open library copy' }}</NuxtLink>
        </template>
      </template>
      <template v-if="links.chips.length" #tags><TitleSearchLinks :links="links.chips" chips /></template>
      <template #primary>
        <a v-if="book.mangaAvailability" class="btn btn-primary" :href="book.sourceUrl" target="_blank" rel="noopener noreferrer">
          <ActionIcon name="external" /> View on {{ book.sourceName || source }}
        </a>
        <MangaContinueLink v-else-if="isManga && (!book.deferredChapters || book.mangaChapters?.length)" :source="source" :book="id" :chapters="book.mangaChapters" :thread-pages="forum ? book.pages : undefined" :path="readerPath" :label="forum?'Open media':saved || currentLibrary ? 'Read manga' : 'Read online'" />
        <NuxtLink v-else-if="book.localNovel && !isManga" :to="'/novels/' + book.localNovel.slug" class="btn btn-primary" aria-label="Open library copy" @click.capture="linkFlight('library', $event)"><ActionIcon name="library" /> Library</NuxtLink>
      </template>
    </TitleOverview>
    <TitleNotice v-model="message" />
    <template v-if="book">
      <LoadingSkeleton v-if="retryDirectory && !book.pages.length" variant="chapters" :count="5" class="mt-5" label="Opening chapter list" />
      <MangaAvailability v-else-if="book.mangaAvailability" :key="id" :directory="book.mangaAvailability"
        :source="source" :language="book.language" />
      <MangaDirectory v-else-if="isManga" :book="book" :show-previews="showPreviews" :reader-path="readerPath" :is-torrent="isTorrentSource"
        :downloaded="downloaded" :busy="busy || libraryLoading" :complete="Boolean(allSaved)" :preparing="activeAction === 'download-all'" :preparing-id="preparingId" :locked="waiting"
        :archive-video-id="archiveVideo?.id" :archive-bulk="saved && archive && !archiveVideo" @remove-archive-video="archiveVideoRemoval = archiveVideo" @remove-archive-all="archiveBulkRemoval = true"
        @download="download" @remove="removal = $event" @remove-thread="threadRemoval = $event" />
      <template v-else>
        <div class="mt-6 flex items-center justify-between gap-2">
          <div><h2 class="font-serif text-xl font-semibold">{{ book.chapters.length }} {{ book.chapters.length === 1 ? 'chapter' : 'chapters' }}</h2>
            <p class="mt-1 text-xs text-muted">{{ downloaded }} downloaded<span v-if="unavailable"> · {{ unavailable }} unavailable</span></p>
          </div>
          <DownloadActions data-title-download :disabled="busy || libraryLoading" :preparing="activeAction === 'download-all'"
            :download="allSaved ? undefined : 'Download'" :remove="downloaded ? 'Delete all downloads' : undefined"
            @download="download" @remove="removal = { label: 'all ' + downloaded + ' downloaded chapters' }" />
        </div>
        <fieldset :disabled="busy || libraryLoading" class="surface mt-5 max-h-[60vh] divide-y divide-white/10 overflow-y-auto rounded-xl">
          <div v-for="(chapter, i) in book.chapters" :key="chapter.sourceChapterId" v-directory-row="chapter.sourceChapterId"
            v-memo="[chapter, book.localNovel?.slug, preparingId === chapter.sourceChapterId, nearby(chapter.sourceChapterId, i)]" class="flex items-center justify-between gap-3 py-2 pl-3 pr-1 text-sm">
            <a v-if="chapter.local?.scrapeStatus === 'COMPLETED' && book.localNovel" @click="openReader" :href="'/novels/' + book.localNovel.slug + '/chapters/' + chapter.local.id" class="text-gold underline">{{ chapter.titleOriginal }} · Read</a>
            <span v-else>{{ chapter.titleOriginal }}<small v-if="chapter.local?.scrapeStatus === 'UNAVAILABLE'" class="mt-1 block text-muted">Unavailable for web reading</small></span>
            <DownloadActions :defer-icon="!nearby(chapter.sourceChapterId, i)" :preparing="preparingId === chapter.sourceChapterId" :queued="['PENDING','DOWNLOADING'].includes(chapter.local?.scrapeStatus)"
              :recheck="chapter.local?.scrapeStatus === 'UNAVAILABLE'"
              :download="chapter.local?.scrapeStatus === 'COMPLETED' ? undefined : (chapter.local?.scrapeStatus === 'UNAVAILABLE' ? 'Check availability of ' : 'Download ') + chapter.titleOriginal"
              :remove="chapter.local?.scrapeStatus === 'COMPLETED' ? 'Delete download for ' + chapter.titleOriginal : undefined"
              @download="download($event, [chapter.sourceChapterId])" @remove="removal = { label: 'the downloaded chapter “' + chapter.titleOriginal + '”', ids: [chapter.sourceChapterId] }" />
          </div>
        </fieldset>
      </template>
    </template>
  </div>
</template>
