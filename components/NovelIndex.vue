<script setup lang="ts">
import { titleLinks } from '~/shared/utils/title-search'
const { data: features, pending: loadingFeatures } = await useLazyFetch('/api/features')
const props = defineProps<{ slug: string; fromSource?: boolean }>()
const libraryCache = useState('library-pages-v2', () => ({}))
const base = `/api/novels/${encodeURIComponent(String(props.slug))}`
const filter = ref<'all' | 'ready' | 'untranslated'>('all')
const chapterSearch = ref('')
const appliedSearch = ref('')
const chapterPage = ref<number | undefined>(undefined)
const chapterQuery = computed(() => ({ q: appliedSearch.value, filter: filter.value, page: chapterPage.value }))
const overviewRequest = useLazyFetch<any>(`${base}/overview`, { deep: false })
const chapterRequest = useLazyFetch<any>(`${base}/chapters`, { deep: false, query: chapterQuery })
const { data: novel, error: novelError, refresh: refreshOverview } = overviewRequest
const { data: chapterData, pending: chapterPending, error: chapterError, refresh: refreshChapters } = chapterRequest
await Promise.all([overviewRequest, chapterRequest])
const { display, language, supported, selectLanguage, translating, useID } = useNovelLanguage(novel)
const links = computed(() => titleLinks(novel.value, display.value, props.fromSource ? novel.value.sourceSite : undefined))
useHead({ title: () => (display.value?.titleOriginal || 'Novel') + ' — Inkrail' })
const chapterResult = shallowRef<any>(chapterData.value)
const changingDirectory = ref(false)
watch(chapterQuery, () => { changingDirectory.value = true })
watch(chapterPending, (pending: boolean) => { if (!pending) changingDirectory.value = false })
watch(chapterData, (value: any) => { if (value) chapterResult.value = value })
const chapters = computed<any[]>(() => chapterResult.value?.items || [])
const selectedDetails = shallowRef<Record<string, any>>({})
watch(chapters, (items: any[]) => { selectedDetails.value = { ...selectedDetails.value, ...Object.fromEntries(items.filter(x => x.id).map(x => [x.id, x])) } }, { immediate: true })
const selecting = ref(false)
let searchTimer: ReturnType<typeof setTimeout> | undefined
watch(chapterSearch, (value: string) => {
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => { chapterPage.value = 1; appliedSearch.value = value.trim() }, 350)
})
watch(filter, () => { chapterPage.value = 1 })
function changeChapterPage(page: number) {
  if (chapterPending.value) return
  chapterPage.value = Math.max(1, Math.min(chapterResult.value?.pageCount || 1, page))
  document.getElementById('chapters')?.scrollIntoView({ block: 'start' })
}
const queuing = ref(false)
const translateMenu = ref<HTMLDetailsElement | null>(null)
const notice = ref('')
const selected = ref<string[]>([])
const selectionAnchor = ref('')
const downloading = ref(false)
const downloadingChapter = ref('')
const openingChapter = ref('')
const syncing = ref(false)
const shelfBusy = ref(false)
const removal = ref<{ label: string; ids?: string[] } | null>(null)
const downloadCount = computed(() => novel.value?.downloaded ?? chapters.value.filter((c: any) => c.scrapeStatus === 'COMPLETED').length)
const unavailableCount = computed(() => novel.value?.unavailable ?? chapters.value.filter((c: any) => c.scrapeStatus === 'UNAVAILABLE').length)
const full = computed(() => downloadCount.value + unavailableCount.value > 0 &&
  downloadCount.value + unavailableCount.value >= (chapterResult.value?.directoryCount ?? novel.value?.chapterCount))
const working = computed(() => !!novel.value?.activity?.busy || !!novel.value?.activity?.paused)
const downloadBusy = computed(() => downloading.value || !!downloadingChapter.value || shelfBusy.value || syncing.value)
async function changedShelf(message: string) {
  notice.value = message
  await refreshOverview()
}
async function removed(message: string) {
  removal.value = null
  clearSelection()
  notice.value = message
  await refresh()
}
useVisiblePolling(async () => {
  if (downloadBusy.value || !novel.value?.activity?.locked || chapterPending.value) return
  const before = downloadCount.value
  await refresh()
  if (before !== downloadCount.value) libraryCache.value = {}
}, 3500)
const dictionaryBusy = ref(false)
const dictionaryRepairBusy = ref(false)
const dictionaryOpen = ref(false)
const dictionaryType = ref<'CHARACTER' | 'PLACE'>('CHARACTER')
const dictionarySearch = ref('')
const dictionaryShowAll = ref(false)
const expandedDictionaryEntries = ref<string[]>([])
const visualBusy = ref('')
const skinProfileId = ref('')
const selectedSkinIds = ref<string[]>([])
const referenceRequest = useLazyFetch<any>(`${base}/reference`, { server: false, immediate: false, watch: false })
const { data: reference, pending: referencePending, error: referenceError } = referenceRequest
const activeSkinProfile = computed(() => (reference.value?.characterVisuals || []).find((profile: any) => profile.id === skinProfileId.value) || null)
let visualPoller: ReturnType<typeof setInterval> | undefined
let directoryTimer: ReturnType<typeof setTimeout> | undefined
let directoryVersion = 0
let mounted = false, polling = false, referenceVersion = '', directoryAttempts = 0
const directoryChecking = ref(false), directoryError = ref('')
async function refreshReference() {
  const [status] = await Promise.all([$fetch<{version: string}>(`${base}/reference-status`), referenceRequest.execute()])
  if (!referenceError.value) referenceVersion = status.version
}
async function refresh() {
  await Promise.all([refreshOverview(), refreshChapters()])
}
async function refreshSyncedDirectory() {
  // The write already checked the source. An older background response
  // must not start another poll or restore a stale warning.
  directoryVersion++
  clearTimeout(directoryTimer)
  directoryChecking.value = false
  directoryError.value = ''
  directoryAttempts = 0
  await refresh()
}
async function refreshDirectory(force = false) {
  if (!mounted) return
  const version = ++directoryVersion
  if (directoryTimer) clearTimeout(directoryTimer)
  if (force) directoryAttempts = 0
  directoryChecking.value = true
  try {
    const state: any = await $fetch(`${base}/directory`, { query: force ? { force: '1' } : {} })
    if (!mounted || version !== directoryVersion) return
    directoryError.value = state.error
    if (state.refreshing && ++directoryAttempts < 30) directoryTimer = setTimeout(() => void refreshDirectory(), 2000)
    else {
      directoryChecking.value = false
      if (state.refreshing) directoryError.value = 'The source is taking longer than usual. Local chapters are ready to read.'
      if (!state.refreshing && !state.error) await refreshChapters({ dedupe: 'defer' })
    }
  } catch {
    if (!mounted || version !== directoryVersion) return
    directoryChecking.value = false
    directoryError.value = 'Could not check the source. Local chapters are still available.'
  }
}
onMounted(() => {
  mounted = true
  try { dictionaryOpen.value = localStorage.getItem(`inkrail-dictionary-open:${props.slug}`) === 'true' } catch { /* Storage may be disabled. */ }
  void refreshDirectory()
  visualPoller = setInterval(async () => {
    if (!dictionaryOpen.value || document.hidden || polling || referencePending.value) return
    polling = true
    try {
      const status: any = await $fetch(`${base}/reference-status`)
      if (mounted && dictionaryOpen.value && status.version !== referenceVersion) { await referenceRequest.execute(); if (!referenceError.value) referenceVersion = status.version }
    } catch { /* Retry the small status request on the next interval. */ }
    finally { polling = false }
  }, 3000)
})
onBeforeUnmount(() => { mounted = false; if (visualPoller) clearInterval(visualPoller); if (searchTimer) clearTimeout(searchTimer); if (directoryTimer) clearTimeout(directoryTimer) })
watch(dictionaryOpen, (value: boolean) => {
  if (!import.meta.client) return
  try { localStorage.setItem(`inkrail-dictionary-open:${props.slug}`, String(value)) } catch { /* Storage may be disabled. */ }
  if (value) void refreshReference().catch(() => { notice.value = 'Could not load the dictionary. Please retry.' })
})

async function updateDictionary(event: MouseEvent) {
  const launch = prepareFlight('workspace', event)
  if (!novel.value || dictionaryBusy.value) return
  dictionaryBusy.value = true; notice.value = ''
  try {
    const result: any = await $fetch('/api/encyclopedia/infer', { method: 'POST', body: { novelId: novel.value.id } })
    if (result.queued > 0) launch()
    notice.value = result.queued
      ? `${result.queued} downloaded chapter${result.queued === 1 ? '' : 's'} queued for dictionary scanning before translation.`
      : 'The dictionary is already current for all downloaded chapters.'
  } catch (cause: any) {
    notice.value = cause?.data?.statusMessage || cause?.message || 'Dictionary inference could not be queued.'
  } finally { dictionaryBusy.value = false }
}

async function repairDictionaryAndTranslations(event: MouseEvent) {
  const launch = prepareFlight('workspace', event)
  if (!novel.value || dictionaryRepairBusy.value) return
  dictionaryRepairBusy.value = true; notice.value = ''
  try {
    await $fetch('/api/encyclopedia/reconcile', { method: 'POST', body: { novelId: novel.value.id, repairTranslations: true } })
    launch()
    notice.value = `Dictionary cleanup queued through chapter ${novel.value.readingProgress?.chapter.position || 0}. Translation repairs will queue only after it finishes.`
  } catch (cause: any) {
    notice.value = cause?.data?.statusMessage || cause?.message || 'Dictionary cleanup could not be queued.'
  } finally { dictionaryRepairBusy.value = false }
}

const dictionaryCounts = computed(() => reference.value ? {
  CHARACTER: reference.value.encyclopediaEntries.filter((entry: any) => entry.type === 'CHARACTER').length,
  PLACE: reference.value.encyclopediaEntries.filter((entry: any) => entry.type === 'PLACE').length
} : { CHARACTER: novel.value?.dictionaryCounts?.CHARACTER || 0, PLACE: novel.value?.dictionaryCounts?.PLACE || 0 })

const filteredDictionaryEntries = computed(() => {
  const query = dictionarySearch.value.trim().toLocaleLowerCase()
  return (reference.value?.encyclopediaEntries || [])
    .filter((entry: any) => entry.type === dictionaryType.value)
    .filter((entry: any) => !query || [entry.originalName, entry.translatedName, entry.description, ...(entry.aliases || [])]
      .some(value => String(value || '').toLocaleLowerCase().includes(query)))
    .sort((left: any, right: any) => right.lastPosition - left.lastPosition || left.firstPosition - right.firstPosition)
})
const visibleDictionaryEntries = computed(() => dictionaryShowAll.value || dictionarySearch.value ? filteredDictionaryEntries.value : filteredDictionaryEntries.value.slice(0, 10))

function toggleDictionaryEntry(id: string) {
  expandedDictionaryEntries.value = expandedDictionaryEntries.value.includes(id)
    ? expandedDictionaryEntries.value.filter((entryId: string) => entryId !== id)
    : [...expandedDictionaryEntries.value, id]
}

async function refreshCharacterVisuals() {
  if (!novel.value || visualBusy.value) return
  visualBusy.value = 'refresh'; notice.value = ''
  try {
    await $fetch('/api/character-visuals/refresh', { method: 'POST', body: { novelId: novel.value.id } })
    await refreshReference()
    notice.value = 'Main-character candidates refreshed through your reading progress.'
  } catch (cause: any) { notice.value = cause?.data?.statusMessage || cause?.message || 'Could not refresh character candidates.' }
  finally { visualBusy.value = '' }
}

async function generateCharacter(event: MouseEvent, entryId: string) {
  const launch = prepareFlight('workspace', event)
  visualBusy.value = entryId; notice.value = ''
  try {
    await $fetch(`/api/character-visuals/${entryId}/generate`, { method: 'POST' })
    launch()
    await refreshReference()
    notice.value = 'Character art queued. The live work button will show generation progress.'
  } catch (cause: any) { notice.value = cause?.data?.statusMessage || cause?.message || 'Could not queue character art.' }
  finally { visualBusy.value = '' }
}

async function approveSkin(id: string) {
  visualBusy.value = id
  try { await $fetch(`/api/character-visuals/skins/${id}/approve`, { method: 'POST' }); await refreshReference(); notice.value = 'Character skin approved for spoiler-safe reader popovers.' }
  catch (cause: any) { notice.value = cause?.data?.statusMessage || cause?.message || 'Could not approve this skin.' }
  finally { visualBusy.value = '' }
}

function openSkinTimeline(profile: any) {
  skinProfileId.value = profile.id
  selectedSkinIds.value = []
}

async function detectSkins(event: MouseEvent, entryId: string) {
  const launch = prepareFlight('workspace', event)
  visualBusy.value = `detect:${entryId}`; notice.value = ''
  try { await $fetch(`/api/character-visuals/${entryId}/detect`, { method: 'POST' }); launch(); await refreshReference(); notice.value = 'Skin detection queued. Future descriptions stay hidden until your progress unlocks them.' }
  catch (cause: any) { notice.value = cause?.data?.statusMessage || cause?.message || 'Could not queue skin detection.' }
  finally { visualBusy.value = '' }
}

function toggleSkinSelection(id: string) {
  selectedSkinIds.value = selectedSkinIds.value.includes(id) ? selectedSkinIds.value.filter((item: string) => item !== id) : [...selectedSkinIds.value, id]
}

async function generateSkins(event: MouseEvent, scope: 'selected' | 'all' | 'unlocked') {
  const launch = prepareFlight('workspace', event)
  const profile = activeSkinProfile.value
  if (!profile || (scope === 'selected' && !selectedSkinIds.value.length)) return
  visualBusy.value = `generate:${scope}`; notice.value = ''
  try {
    const result: any = await $fetch('/api/character-visuals/generate', { method: 'POST', body: scope === 'selected' ? { skinIds: selectedSkinIds.value, scope } : { entryId: profile.entryId, scope } })
    if (result.queued > 0) launch()
    selectedSkinIds.value = []; await refreshReference(); notice.value = `${result.queued} skin${result.queued === 1 ? '' : 's'} queued for image generation.`
  } catch (cause: any) { notice.value = cause?.data?.statusMessage || cause?.message || 'Could not queue the selected skins.' }
  finally { visualBusy.value = '' }
}

async function setSkinDismissed(id: string, dismissed: boolean) {
  visualBusy.value = id
  try { await $fetch(`/api/character-visuals/skins/${id}`, { method: 'PATCH' as any, body: { action: dismissed ? 'dismiss' : 'restore' } }); await refreshReference() }
  catch (cause: any) { notice.value = cause?.data?.statusMessage || cause?.message || 'Could not update this skin.' }
  finally { visualBusy.value = '' }
}

const translationStatus = (chapter: any) => chapter?.translations?.[0]?.status || 'NOT_STARTED'
const chapterStatus = (chapter: any) => chapter.scrapeStatus === 'COMPLETED' ? translationStatus(chapter) : chapter.scrapeStatus
function chapterLabel(chapter: any) {
  const status = chapterStatus(chapter)
  if (status === 'NOT_STARTED') return 'Original'
  return status.replaceAll('_', ' ')
}
const canTranslate = (chapter: any) => features.value?.translation && chapter?.scrapeStatus === 'COMPLETED' && ['NOT_STARTED', 'FAILED', 'SOURCE_CHANGED'].includes(translationStatus(chapter))
const canCancel = (chapter: any) => ['QUEUED', 'TRANSLATING'].includes(translationStatus(chapter))
const canSelect = (chapter: any) => Boolean(chapter.id) && (canTranslate(chapter) || canCancel(chapter))


async function syncChapters(event: MouseEvent) {
  const launch = prepareFlight('workspace', event)
  if (!novel.value || syncing.value) return
  syncing.value = true; notice.value = ''
  try {
    const result: any = await $fetch(`/api/novels/${novel.value.id}/sync`, { method: 'POST' })
    if (result.queued > 0) launch()
    notice.value = result.added
      ? `Found ${result.added} new chapter${result.added === 1 ? '' : 's'}; ${result.queued} queued for download.`
      : `Chapter list is up to date (${result.total} entries).`
    libraryCache.value = {}
    await refreshSyncedDirectory()
  } catch (cause: any) {
    notice.value = cause?.data?.statusMessage || cause?.message || 'Chapter sync failed.'
  } finally { syncing.value = false }
}

async function downloadChapters(event: MouseEvent, sourceChapterIds?: string[]) {
  const launch = prepareFlight('workspace', event)
  if (!novel.value || downloadBusy.value) return
  downloading.value = !sourceChapterIds
  downloadingChapter.value = sourceChapterIds?.[0] || ''
  try {
    const result: any = await $fetch(`/api/downloads/${novel.value.sourceSite}`, { method: 'POST', body: { sourceNovelId: novel.value.sourceNovelId, sourceChapterIds } })
    if (result.queued > 0) launch()
    notice.value = result.queued ? `${result.queued} chapter${result.queued === 1 ? '' : 's'} queued for download.` : 'Those chapters are already downloaded or queued.'
    libraryCache.value = {}
    await refreshSyncedDirectory()
  } catch (cause: any) {
    notice.value = cause.data?.statusMessage || 'Could not queue the download.'
  } finally { downloading.value = false; downloadingChapter.value = '' }
}

async function openChapter(chapter: any) {
  if (chapter.id && chapter.scrapeStatus === 'COMPLETED') return navigateTo(`/novels/${novel.value.slug}/chapters/${chapter.id}`)
  openingChapter.value = chapter.sourceChapterId
  try {
    const result: any = await $fetch(`/api/downloads/${novel.value.sourceSite}`, { method: 'POST', body: { sourceNovelId: novel.value.sourceNovelId, sourceChapterIds: [chapter.sourceChapterId] } })
    const local = result.chapters?.find((item: any) => item.sourceChapterId === chapter.sourceChapterId)
    if (!local?.id) throw new Error('Chapter could not be indexed')
    await navigateTo(`/novels/${novel.value.slug}/chapters/${local.id}`)
  } catch (cause: any) {
    notice.value = cause.data?.statusMessage || 'Could not open the chapter.'
  } finally { openingChapter.value = '' }
}

async function queueTranslations(event: MouseEvent, chapterIds?: string[], scope: 'all' | 'recent' = 'all') {
  const launch = prepareFlight('workspace', event)
  if (!novel.value || (chapterIds && !chapterIds.length)) return
  queuing.value = true
  try {
    const result: any = await $fetch('/api/translations/queue', { method: 'POST', body: { novelId: novel.value.id, chapterIds, scope } })
    if (result.queued > 0) launch()
    const boundary = scope === 'recent' ? ` from chapter ${novel.value.readingProgress?.chapter.position} onward` : ''
    notice.value = result.queued ? `${result.queued} chapter${result.queued === 1 ? '' : 's'}${boundary} queued for Codex CLI.` : `No eligible chapters${boundary} are waiting.`
    clearSelection()
    await refresh()
  } catch (cause: any) {
    notice.value = cause?.data?.statusMessage || cause?.message || 'Translations could not be queued.'
  } finally {
    queuing.value = false
    if (translateMenu.value) translateMenu.value.open = false
  }
}

async function cancelTranslations(chapterIds: string[]) {
  if (!chapterIds.length) return
  queuing.value = true
  try {
    const result: any = await $fetch('/api/translations/cancel', { method: 'POST', body: { chapterIds } })
    notice.value = `${result.canceled} queued translation${result.canceled === 1 ? '' : 's'} canceled${result.cancellationRequested ? `; stopping ${result.cancellationRequested} active translation` : ''}.`
    clearSelection()
    await refresh()
  } finally { queuing.value = false }
}

function clearSelection() {
  selected.value = []
  selectionAnchor.value = ''
}

function toggleChapter(id: string, event: MouseEvent) {
  const checkbox = event.currentTarget as HTMLInputElement
  const shouldSelect = checkbox.checked
  const anchorIndex = chapters.value.findIndex((chapter: any) => chapter.id === selectionAnchor.value)
  const targetIndex = chapters.value.findIndex((chapter: any) => chapter.id === id)
  const next = new Set(selected.value)

  if (event.shiftKey && anchorIndex >= 0 && targetIndex >= 0) {
    const start = Math.min(anchorIndex, targetIndex)
    const end = Math.max(anchorIndex, targetIndex)
    for (const chapter of chapters.value.slice(start, end + 1)) {
      if (!canSelect(chapter)) continue
      if (shouldSelect) next.add(chapter.id)
      else next.delete(chapter.id)
    }
  } else if (shouldSelect) next.add(id)
  else next.delete(id)

  selected.value = [...next]
  selectionAnchor.value = id
}

async function selectWaiting() {
  selecting.value = true
  const key = JSON.stringify(chapterQuery.value)
  try {
    const result: any = await $fetch(`${base}/chapters`, { query: { ...chapterQuery.value, selection: 'waiting' } })
    if (key !== JSON.stringify(chapterQuery.value)) return
    selectedDetails.value = { ...selectedDetails.value, ...Object.fromEntries(result.items.map((x: any) => [x.id, x])) }
    selected.value = result.items.map((x: any) => x.id)
    selectionAnchor.value = ''
  } catch { notice.value = 'Could not select matching chapters. Please retry.' }
  finally { selecting.value = false }
}
const selectedSet = computed(() => new Set(selected.value))

const visibleSelectable = computed(() => chapters.value.filter(canSelect).map((chapter: any) => chapter.id))
const allVisibleSelected = computed(() => visibleSelectable.value.length > 0 && visibleSelectable.value.every((id: string) => selectedSet.value.has(id)))

function toggleVisibleSelection() {
  const deselecting = allVisibleSelected.value
  const next = new Set(selected.value)
  if (deselecting) visibleSelectable.value.forEach((id: string) => next.delete(id))
  else visibleSelectable.value.forEach((id: string) => next.add(id))
  selected.value = [...next]
  selectionAnchor.value = deselecting ? '' : visibleSelectable.value.at(-1) || ''
}

const selectedTranslatable = computed(() => selected.value.filter((id: string) => canTranslate(selectedDetails.value[id])))
const selectedCancelable = computed(() => selected.value.filter((id: string) => canCancel(selectedDetails.value[id])))

function statusClass(status: string) {
  if (['TRANSLATED', 'APPROVED'].includes(status)) return 'badge-good'
  if (['NEEDS_REVIEW', 'SOURCE_CHANGED'].includes(status)) return 'badge-warn'
  if (status === 'FAILED') return 'badge-bad'
  if (['QUEUED', 'TRANSLATING'].includes(status)) return 'badge-warn'
  return 'badge-muted'
}
</script>

<template>
  <PageError v-if="novelError" :error="novelError" @retry="refreshOverview()" />
  <div v-else-if="novel" class="title-index mx-auto max-w-7xl px-3 pt-3 sm:px-5 sm:pt-10 pb-[calc(8rem+env(safe-area-inset-bottom))] md:pt-14">
    <NuxtLink v-if="fromSource" :to="'/sources/' + novel.sourceSite" class="inline-flex min-h-11 items-center gap-1 text-sm text-gold"><ActionIcon name="back" /> Browse source</NuxtLink>
    <LibraryBreadcrumbs v-else :title="display.titleOriginal" :library="novel.libraryEntries?.[0]?.library" media="NOVEL" />
    <DownloadRemovalDialog v-if="removal" :novel-id="novel.id" media="NOVEL" :site="novel.sourceSite" :title="display.titleOriginal"
      :scope="removal" @close="removal = null" @removed="removed" />
    <TitleOverview class="novel-overview" :class="{ 'translation-pending': translating }" :title="display.titleOriginal" :cover="`/api/novels/${novel.id}/cover`" :description="display.description">
      <template #metadata>
        <NovelLanguageSwitch v-if="supported" :language="language" @select="selectLanguage" />
        <p v-if="links.creators.length"><TitleSearchLinks :links="links.creators" /></p>
        <p class="text-muted">{{ [display.sourceStatus, novel.sourceName || novel.sourceSite, novel.repoBadge, novel.sourceLanguage].filter(Boolean).join(' · ') }}</p>
        <div class="flex flex-wrap items-center gap-x-2">
          <p v-if="links.categories.length === 1 || display.wordCountLabel" class="text-muted">
            <TitleSearchLinks v-if="links.categories.length === 1" :links="links.categories" /><span v-if="links.categories.length === 1 && display.wordCountLabel"> · </span>{{ display.wordCountLabel }}
          </p>
          <TitleLibraryAction :site="novel.sourceSite" :book-id="novel.sourceNovelId" :local-id="novel.id" :current="novel.libraryEntries?.[0]?.library"
            :disabled="downloadBusy" @busy="shelfBusy = $event" @changed="changedShelf" />
        </div>
      </template>
      <template #actions>
        <OfflineSave :key="novel.slug" :id="novel.id" :slug="novel.slug" :title="display.titleOriginal" :chapter-count="novel.chapterCount" @notice="notice = $event" />
        <NuxtLink v-if="fromSource" :to="'/novels/' + novel.slug" class="btn btn-quiet" aria-label="Open library copy" @click.capture="linkFlight('library', $event)">
          <ActionIcon name="library" /> Library
        </NuxtLink>
        <NuxtLink v-else :to="`/sources/${novel.sourceSite}/books/${encodeURIComponent(novel.sourceNovelId)}`" class="btn btn-quiet" aria-label="View source" @click.capture="linkFlight('browse', $event)">
          <ActionIcon name="browse" /> Source
        </NuxtLink>
        <DailySyncAction :key="novel.id" :novel-id="novel.id" media="NOVEL" :schedule="novel.syncSchedule"
          :book-title="display.titleOriginal" :translation="features?.translation === true" :disabled="loadingFeatures"
          @notice="notice = $event" @scheduled="refreshOverview()" />
      </template>
      <template v-if="links.chips.length" #tags><TitleSearchLinks :links="links.chips" chips /></template>
      <template #primary>
        <NuxtLink v-if="novel.readingProgress" :to="`/novels/${novel.slug}/chapters/${novel.readingProgress.chapterId}`" class="btn btn-primary">
          <ActionIcon name="book" /> Continue · Ch. {{ novel.readingProgress.chapter.position }}
        </NuxtLink>
        <NuxtLink v-else-if="novel.firstChapter" :to="`/novels/${novel.slug}/chapters/${novel.firstChapter.id}`" class="btn btn-primary">
          <ActionIcon name="book" /> Read
        </NuxtLink>
      </template>
    </TitleOverview>
    <TitleNotice v-model="notice" />

    <section class="mt-6 sm:mt-12 overflow-hidden rounded-3xl border border-white/10 bg-white/[.025]">
      <button type="button" class="flex w-full items-center justify-between gap-5 p-5 text-left sm:p-7" :aria-expanded="dictionaryOpen" @click="dictionaryOpen = !dictionaryOpen">
        <div><p class="text-xs uppercase tracking-[.2em] text-gold">Spoiler-safe reference</p><h2 class="mt-2 font-serif text-2xl font-semibold sm:text-3xl">Characters & places</h2><p class="mt-2 text-xs text-muted">{{ dictionaryCounts.CHARACTER }} characters · {{ dictionaryCounts.PLACE }} places · through chapter {{ novel.readingProgress?.chapter.position || 0 }}</p></div>
        <span class="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-white/10 text-lg text-muted transition" :class="dictionaryOpen ? 'rotate-180' : ''"><ActionIcon name="down" /></span>
      </button>
      <div v-if="dictionaryOpen" class="border-t border-white/[.08] p-5 sm:p-7">
        <p v-if="features && !features.translation" class="mb-4 text-sm text-muted">Translation and character generation are disabled. In tray Settings → Edit configuration, set INKRAIL_ENABLE_TRANSLATION=true and apply configuration to enable them.</p>
        <LoadingSkeleton v-if="!reference && !referenceError" label="Loading characters and places" />
        <p v-if="referenceError" role="alert" class="mb-4 text-sm text-[#efa58b]">Could not load reference. <button class="underline" @click="refreshReference()">Retry</button></p>
        <template v-if="reference">
        <div class="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <p class="max-w-2xl text-sm leading-6 text-muted">The full downloaded-novel dictionary runs before translation to keep names and character identities consistent. This reference view only shows details through your reading progress.</p>
          <div class="flex flex-wrap gap-2"><button class="btn btn-quiet py-2" :disabled="dictionaryBusy || !features?.translation" @click="updateDictionary" aria-label="Scan all downloaded chapters"><ActionIcon name="search" /> {{ dictionaryBusy ? 'Queueing…' : 'Scan chapters' }}</button><button class="btn btn-quiet py-2" :disabled="dictionaryRepairBusy || !features?.translation" @click="repairDictionaryAndTranslations" aria-label="Repair names and translations"><ActionIcon name="repair" /> {{ dictionaryRepairBusy ? 'Queueing…' : 'Repair' }}</button></div>
        </div>
        <section class="mt-5 rounded-2xl border border-white/[.08] bg-black/10 p-4">
          <div class="flex items-center justify-between gap-3"><div><h3 class="font-serif text-xl font-semibold">Main character art</h3><p class="mt-1 text-xs text-muted">Candidates and skins unlock only through chapter {{ novel.readingProgress?.chapter.position || 0 }}.</p></div><button class="btn btn-quiet shrink-0 px-3 py-2 text-xs" :disabled="Boolean(visualBusy)" @click="refreshCharacterVisuals"><ActionIcon name="retry" /> {{ visualBusy === 'refresh' ? 'Scoring…' : 'Refresh' }}</button></div>
          <div v-if="reference?.characterVisuals?.length" class="mt-4 grid max-h-[32rem] gap-3 overflow-y-auto overscroll-contain pr-1 sm:grid-cols-2">
            <article v-for="profile in reference?.characterVisuals" :key="profile.id" class="flex min-w-0 flex-wrap gap-3 rounded-xl border border-white/[.08] p-3">
              <div class="h-20 w-20 shrink-0 overflow-hidden rounded-xl bg-white/5"><img v-if="profile.skins.find((skin: any) => skin.imageUrl)" :src="profile.skins.find((skin: any) => skin.imageUrl).imageUrl" :alt="profile.name" loading="lazy" decoding="async" class="h-full w-full object-cover" /><span v-else class="grid h-full place-items-center font-serif text-2xl text-muted">{{ profile.name.slice(0, 1) }}</span></div>
              <div class="min-w-0 flex-1"><div class="flex items-center gap-2"><h4 class="truncate font-semibold">{{ profile.name }}</h4><span class="badge badge-muted text-[9px]">{{ profile.status.replaceAll('_', ' ') }}</span></div><p class="mt-1 text-xs text-muted">{{ profile.originalName }} · {{ profile.mentionedChapterCount }} chapters</p><p v-if="profile.visualIdentity" class="mt-1 line-clamp-2 text-[10px] leading-4 text-muted">Source-grounded identity; unspecified colors remain artistic interpretation.</p>
                <div class="mt-2 flex flex-wrap gap-3"><button class="text-xs font-semibold text-gold" @click="openSkinTimeline(profile)"><ActionIcon name="grid" /> Skins ({{ profile.skins.filter((skin: any) => skin.status !== 'DISMISSED').length }})</button><button v-if="!profile.skins.length && !['QUEUED','GENERATING'].includes(profile.status)" class="text-xs font-semibold text-muted disabled:opacity-75" :disabled="Boolean(visualBusy) || !features?.translation" @click="generateCharacter($event, profile.entryId)"><ActionIcon name="sparkle" /> Avatar</button><span v-else-if="['QUEUED','GENERATING'].includes(profile.status)" class="text-xs text-gold">{{ profile.status === 'GENERATING' ? 'Generating…' : 'Queued…' }}</span></div>
              </div>
              <details v-if="profile.skins.find((skin: any) => skin.fullBodyImageUrl)" class="group basis-full border-t border-white/[.08] pt-2"><summary class="cursor-pointer list-none text-center text-[11px] font-semibold text-muted hover:text-white/70"><span class="group-open:hidden">Preview full body</span><span class="hidden group-open:inline">Hide full body</span></summary><img :src="profile.skins.find((skin: any) => skin.fullBodyImageUrl).fullBodyImageUrl" :alt="`Full-body view of ${profile.name}`" class="mx-auto mt-3 max-h-96 w-auto rounded-xl object-contain" /></details>
            </article>
          </div>
          <p v-else class="mt-4 text-xs text-muted">Refresh after the dictionary has identified recurring characters.</p>
        </section>
        <div class="mt-5 flex flex-col gap-3 sm:flex-row">
          <div class="flex shrink-0 rounded-xl border border-white/10 p-1 text-xs"><button v-for="type in ['CHARACTER','PLACE']" :key="type" class="rounded-lg px-3 py-2" :class="dictionaryType === type ? 'bg-white/10 text-white' : 'text-muted'" @click="dictionaryType = type as any; dictionaryShowAll = false">{{ type === 'CHARACTER' ? `Characters (${dictionaryCounts.CHARACTER})` : `Places (${dictionaryCounts.PLACE})` }}</button></div>
          <input v-model="dictionarySearch" type="search" class="field py-2 text-sm" placeholder="Search names, Chinese aliases, or descriptions…" aria-label="Search dictionary" />
        </div>
        <div v-if="visibleDictionaryEntries.length" class="mt-5 space-y-2">
          <article v-for="entry in visibleDictionaryEntries" :key="entry.id" class="overflow-hidden rounded-2xl border border-white/[.08] bg-black/10">
            <button type="button" class="flex w-full items-center gap-3 p-4 text-left" :aria-expanded="expandedDictionaryEntries.includes(entry.id)" @click="toggleDictionaryEntry(entry.id)">
              <div class="min-w-0 flex-1"><div class="flex min-w-0 items-baseline gap-2"><h3 class="truncate font-serif text-lg font-semibold">{{ entry.translatedName || entry.originalName }}</h3><span v-if="entry.nameCollision" class="badge badge-warn shrink-0">same name</span></div><p class="truncate text-xs text-muted">{{ entry.originalName }} · last seen chapter {{ entry.lastPosition }}</p></div><span class="text-muted">{{ expandedDictionaryEntries.includes(entry.id) ? '−' : '+' }}</span>
            </button>
            <div v-if="expandedDictionaryEntries.includes(entry.id)" class="border-t border-white/[.08] px-4 pb-4 pt-3"><p class="text-sm leading-6 text-white/60">{{ entry.description }}</p><p v-if="entry.physicalDescription" class="mt-3 text-sm leading-6 text-white/60"><span class="text-white/80">Appearance · </span>{{ entry.physicalDescription }}</p><p v-if="entry.aliases?.filter((alias: string) => ![entry.originalName, entry.translatedName].includes(alias)).length" class="mt-3 text-xs leading-5 text-muted">Aliases · {{ entry.aliases.filter((alias: string) => ![entry.originalName, entry.translatedName].includes(alias)).join(', ') }}</p><p class="mt-3 text-[10px] uppercase tracking-[.12em] text-muted">First seen · chapter {{ entry.firstPosition }}</p></div>
          </article>
          <button v-if="!dictionarySearch && filteredDictionaryEntries.length > 10" class="btn btn-quiet mt-3 w-full py-2" @click="dictionaryShowAll = !dictionaryShowAll">{{ dictionaryShowAll ? 'Show recent only' : `Show all ${filteredDictionaryEntries.length}` }}</button>
        </div>
        <p v-else class="mt-5 rounded-2xl border border-dashed border-white/10 px-5 py-8 text-center text-sm text-muted">{{ dictionarySearch ? 'No dictionary entries match this search.' : 'No spoiler-safe entries are known at this reading position yet.' }}</p>
        </template>
      </div>
    </section>

    <Teleport to="body">
      <div v-if="activeSkinProfile" class="title-index fixed inset-0 z-[90] flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm sm:items-center sm:p-6" @click.self="skinProfileId = ''">
        <section class="flex max-h-[92dvh] w-full max-w-3xl flex-col overflow-hidden rounded-t-3xl border border-white/10 bg-[#171620] shadow-2xl sm:rounded-3xl">
          <header class="flex items-start justify-between gap-4 border-b border-white/[.08] p-4 sm:p-6">
            <div class="min-w-0"><p class="text-[10px] uppercase tracking-[.2em] text-gold">Character skins</p><h2 class="mt-1 truncate font-serif text-2xl font-semibold">{{ activeSkinProfile.name }}</h2><p class="mt-1 text-xs text-muted">Generated skins are enabled automatically. Future details unlock with your reading progress.</p></div>
            <button class="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-white/10 text-muted" aria-label="Close skin timeline" @click="skinProfileId = ''"><ActionIcon name="clear" /></button>
          </header>
          <div class="flex flex-wrap gap-2 border-b border-white/[.08] p-3 sm:px-6">
            <button class="btn btn-quiet px-3 py-2 text-xs" :disabled="Boolean(visualBusy) || !features?.translation || ['QUEUED','RUNNING'].includes(activeSkinProfile.skinDetectionStatus)" @click="detectSkins($event, activeSkinProfile.entryId)"><ActionIcon name="search" /> {{ ['QUEUED','RUNNING'].includes(activeSkinProfile.skinDetectionStatus) ? 'Detecting…' : activeSkinProfile.skinDetectedAt ? 'Rescan source' : 'Detect skins' }}</button>
            <button class="btn btn-primary px-3 py-2 text-xs" :disabled="Boolean(visualBusy) || !features?.translation || !selectedSkinIds.length" @click="generateSkins($event, 'selected')"><ActionIcon name="sparkle" /> Generate selected ({{ selectedSkinIds.length }})</button>
            <button class="btn btn-quiet px-3 py-2 text-xs" :disabled="Boolean(visualBusy) || !features?.translation" @click="generateSkins($event, 'unlocked')"><ActionIcon name="sparkle" /> Generate unlocked</button>
            <button class="btn btn-quiet px-3 py-2 text-xs" :disabled="Boolean(visualBusy) || !features?.translation" @click="generateSkins($event, 'all')"><ActionIcon name="sparkle" /> Generate all</button>
          </div>
          <p v-if="activeSkinProfile.skinDetectionError" class="mx-4 mt-3 rounded-xl bg-red-400/10 p-3 text-xs text-red-200 sm:mx-6">{{ activeSkinProfile.skinDetectionError }}</p>
          <div class="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 sm:p-6">
            <article v-for="skin in activeSkinProfile.skins" :key="skin.id" class="relative overflow-hidden rounded-2xl border p-3" :class="skin.locked ? 'border-white/6 bg-white/[.02]' : skin.status === 'DISMISSED' ? 'border-white/5 opacity-75' : 'border-white/10 bg-white/[.025]'">
              <div v-if="skin.locked" class="flex min-h-24 items-center gap-3">
                <input v-if="['PROPOSED','FAILED'].includes(skin.status)" type="checkbox" class="h-4 w-4 accent-[#ffab89]" :checked="selectedSkinIds.includes(skin.id)" :aria-label="`Select locked skin at chapter ${skin.introducedAtPosition}`" @change="toggleSkinSelection(skin.id)" />
                <div class="grid h-20 w-16 shrink-0 place-items-center rounded-xl bg-gradient-to-b from-white/10 to-white/[.025] text-2xl blur-[1px]">🔒</div>
                <div><h3 class="font-semibold text-white/60">Locked skin</h3><p class="mt-1 text-xs text-muted">Unlocks at chapter {{ skin.introducedAtPosition }}</p><span class="badge badge-muted mt-2 text-[9px]">{{ skin.status.replaceAll('_', ' ') }}</span></div>
              </div>
              <div v-else class="flex items-start gap-3">
                <input v-if="['PROPOSED','FAILED'].includes(skin.status)" type="checkbox" class="mt-8 h-4 w-4 accent-[#ffab89]" :checked="selectedSkinIds.includes(skin.id)" :aria-label="`Select ${skin.name}`" @change="toggleSkinSelection(skin.id)" />
                <div class="h-24 w-20 shrink-0 overflow-hidden rounded-xl bg-white/5"><img v-if="skin.imageUrl" :src="skin.imageUrl" :alt="skin.name" loading="lazy" decoding="async" class="h-full w-full object-cover" /><span v-else class="grid h-full place-items-center text-2xl text-muted">◇</span></div>
                <div class="min-w-0 flex-1"><div class="flex flex-wrap items-center gap-2"><h3 class="font-semibold">{{ skin.name }}</h3><span class="badge badge-muted text-[9px]">{{ skin.status.replaceAll('_', ' ') }}</span></div><p class="mt-1 text-[10px] uppercase tracking-[.12em] text-muted">Chapter {{ skin.introducedAtPosition }} · {{ skin.changeType?.replaceAll('_', ' ') }}</p><p class="mt-2 text-sm leading-5 text-muted">{{ skin.description || 'No description yet.' }}</p><div class="mt-3 flex flex-wrap gap-3"><button v-if="!['QUEUED','GENERATING','DISMISSED'].includes(skin.status)" class="text-xs text-[#efa58b] hover:text-white" :disabled="Boolean(visualBusy)" @click="setSkinDismissed(skin.id, true)">Remove skin</button><button v-if="skin.status === 'DISMISSED'" class="text-xs text-muted hover:text-white" :disabled="Boolean(visualBusy)" @click="setSkinDismissed(skin.id, false)">Restore</button><a v-if="skin.fullBodyImageUrl" :href="skin.fullBodyImageUrl" target="_blank" class="text-xs text-gold">Full body</a></div></div>
              </div>
            </article>
            <p v-if="!activeSkinProfile.skins.length" class="rounded-2xl border border-dashed border-white/10 px-5 py-10 text-center text-sm text-muted">No skins yet. Detect visual changes from the downloaded Chinese source.</p>
          </div>
        </section>
      </div>
    </Teleport>

    <section id="chapters" class="mt-7 scroll-mt-24 sm:mt-12">
      <div class="mb-5 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div class="flex items-end justify-between gap-2 sm:flex-1">
          <div><p class="text-xs uppercase tracking-[.2em] text-muted">Directory</p><h2 class="mt-1 font-serif text-2xl font-semibold">{{ chapterResult?.directoryCount ?? novel.chapterCount }} {{ (chapterResult?.directoryCount ?? novel.chapterCount) === 1 ? 'chapter' : 'chapters' }}</h2><p class="mt-2 text-xs text-muted">{{ downloadCount }} downloaded<span v-if="unavailableCount"> · {{ unavailableCount }} unavailable</span></p></div>
          <DownloadActions data-title-download :download="full ? undefined : downloadCount ? 'Download missing' : 'Download all'"
            :remove="downloadCount ? 'Delete all downloads' : undefined" :disabled="downloadBusy" :preparing="downloading"
            :job="working ? (novel.activity.paused ? 'paused' : 'busy') : undefined"
            @download="downloadChapters" @remove="removal = { label: 'all ' + downloadCount + ' downloaded chapters' }" />
        </div>
        <div class="flex w-full flex-col gap-3 sm:w-auto sm:items-end"><div class="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap sm:justify-end"><button class="btn btn-quiet w-full px-3 text-sm sm:w-auto" :disabled="syncing" @click="syncChapters" aria-label="Sync and download new chapters" title="Sync and download new chapters"><ActionIcon name="retry" /> {{ syncing ? 'Syncing…' : 'Sync' }}</button><details v-if="features?.translation" ref="translateMenu" class="group relative"><summary class="chapter-translate btn btn-primary flex w-full cursor-pointer list-none items-center justify-center gap-2 px-3 text-sm sm:w-auto" :class="queuing ? 'pointer-events-none opacity-75' : ''"><ActionIcon name="language" /><span>{{ queuing ? 'Queueing…' : 'Translate' }}</span><ActionIcon name="down" class="text-sm transition-transform group-open:rotate-180" /></summary><div class="absolute right-0 z-30 mt-2 w-64 overflow-hidden rounded-xl border border-white/10 bg-[#1d1c27] p-1.5 shadow-2xl"><button class="w-full rounded-lg px-3 py-2.5 text-left text-sm hover:bg-white/[.06]" @click="queueTranslations($event, undefined, 'all')"><span class="block font-semibold"><ActionIcon name="language" /> All untranslated</span><span class="mt-0.5 block text-xs text-muted">Every downloaded chapter</span></button><button class="w-full rounded-lg px-3 py-2.5 text-left text-sm hover:bg-white/[.06] disabled:cursor-not-allowed disabled:opacity-75" :disabled="!novel.readingProgress" @click="queueTranslations($event, undefined, 'recent')"><span class="block font-semibold"><ActionIcon name="waiting" /> Recent only</span><span class="mt-0.5 block text-xs text-muted">{{ novel.readingProgress ? `Chapter ${novel.readingProgress.chapter.position} onward` : 'Start reading to set the boundary' }}</span></button></div></details>
        </div><div class="flex self-end rounded-xl border border-white/10 p-1 text-xs">
          <button v-for="option in ['all','ready','untranslated']" :key="option" class="rounded-lg px-3 py-2 capitalize" :class="filter === option ? 'bg-white/10 text-white' : 'text-muted'" @click="filter = option as any">{{ option }}</button>
        </div></div>
      </div>
      <div class="mb-4 flex items-center gap-2 rounded-xl border border-white/10 bg-white/[.025] px-3 py-2.5 focus-within:border-gold/40">
        <ActionIcon name="search" class="text-base text-muted" />
        <input v-model="chapterSearch" type="search" class="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted" placeholder="Search chapter number or title…" aria-label="Search chapters" />
        <span v-if="chapterSearch" class="shrink-0 text-[10px] text-muted">{{ chapterResult?.total ?? 0 }} found</span>
        <button v-if="chapterSearch" class="shrink-0 px-1 text-xs text-muted hover:text-white" aria-label="Clear chapter search" @click="chapterSearch = ''"><ActionIcon name="clear" /></button>
      </div>
      <div class="mb-3 rounded-lg border border-white/10 bg-[#171620]/95 p-1.5 shadow-xl backdrop-blur-xl sm:hidden">
        <div class="flex min-w-0 items-center gap-1">
          <span class="min-w-0 flex-1 truncate px-1 text-[10px] text-muted">{{ selected.length ? `${selected.length} selected · ${selectedTranslatable.length} ready` : 'Select chapters' }}</span>
          <button class="rounded-md border border-white/10 px-2 py-1.5 text-[10px] font-semibold text-white/65 disabled:opacity-75" :disabled="chapterPending || Boolean(chapterError) || !visibleSelectable.length" @click="toggleVisibleSelection">{{ allVisibleSelected ? 'None' : 'Visible' }}</button>
          <button class="rounded-md border border-white/10 px-2 py-1.5 text-[10px] font-semibold text-white/65" :disabled="selecting || chapterPending || Boolean(chapterError)" @click="selectWaiting">Waiting</button>
          <button v-if="selected.length" class="px-1.5 py-1 text-[10px] text-muted" @click="clearSelection">Clear</button>
        </div>
        <div v-if="selected.length" class="mt-1 grid grid-cols-2 gap-1">
          <button class="rounded-md bg-gold px-2 py-1.5 text-[11px] font-semibold text-ink disabled:opacity-75" :disabled="queuing || !selectedTranslatable.length" @click="queueTranslations($event, selectedTranslatable)"><ActionIcon name="language" /> Translate ({{ selectedTranslatable.length }})</button>
          <button class="rounded-md border border-white/10 bg-white/[.04] px-2 py-1.5 text-[11px] font-semibold disabled:opacity-75" :disabled="queuing || !selectedCancelable.length" @click="cancelTranslations(selectedCancelable)"><ActionIcon name="clear" /> Cancel ({{ selectedCancelable.length }})</button>
        </div>
      </div>
      <div class="sticky top-[77px] z-20 mb-4 hidden flex-wrap items-center gap-3 rounded-2xl border border-white/10 bg-[#171620]/95 p-3 shadow-xl backdrop-blur-xl sm:flex">
        <button class="btn btn-quiet" :disabled="chapterPending || Boolean(chapterError) || !visibleSelectable.length" @click="toggleVisibleSelection"><ActionIcon name="check" /> {{ allVisibleSelected ? 'Deselect' : `Select (${visibleSelectable.length})` }}</button>
        <button class="btn btn-quiet" :disabled="selecting || chapterPending || Boolean(chapterError)" @click="selectWaiting"><ActionIcon name="waiting" /> Untranslated</button>
        <div class="flex min-w-[180px] flex-1 items-center gap-3 text-xs text-muted">
          <span class="min-w-0 flex-1 truncate"><template v-if="selected.length">{{ selected.length }} selected · {{ selectedTranslatable.length }} ready · {{ selectedCancelable.length }} active</template><template v-else>Click a checkbox, then Shift-click another to select a range.</template></span>
          <button v-if="selected.length" class="shrink-0 text-muted hover:text-white" @click="clearSelection">Clear</button>
        </div>
        <button class="btn btn-primary" :disabled="queuing || !selectedTranslatable.length" @click="queueTranslations($event, selectedTranslatable)"><ActionIcon name="language" /> Translate {{ selectedTranslatable.length || '' }}</button>
        <button class="btn btn-quiet" :disabled="queuing || !selectedCancelable.length" @click="cancelTranslations(selectedCancelable)"><ActionIcon name="clear" /> Cancel {{ selectedCancelable.length || '' }}</button>
      </div>
      <ChapterPagination v-if="chapterResult" placement="top" :page="chapterResult?.page || 1" :page-count="chapterResult?.pageCount || 1" :total="chapterResult?.total || 0" :pending="chapterPending || !chapterResult" @change="changeChapterPage" />
      <p v-if="directoryChecking" role="status" class="mb-3 text-xs text-muted">Checking the source for new chapters…</p>
      <p v-if="directoryError" class="mb-3 text-xs text-muted">{{ directoryError }} <button class="text-gold underline" @click="refreshDirectory(true)">Retry source check</button></p>
      <p v-if="chapterError" role="alert" class="mb-3 text-sm text-[#efa58b]">Could not load chapters. <button class="underline" @click="refreshChapters()">Retry</button></p>
      <LoadingSkeleton v-if="!chapterError && (!chapterResult || (changingDirectory && chapterPending))" variant="chapters" :count="5" label="Loading chapters" />
      <p v-else-if="!chapters.length && !chapterError" class="py-10 text-center text-muted">{{ chapterSearch || filter !== 'all' ? 'No matching chapters.' : 'No chapters indexed yet.' }}</p>
      <div v-else-if="chapters.length" class="surface overflow-hidden rounded-2xl">
        <div v-for="chapter in chapters" data-chapter-row :key="chapter.sourceChapterId" class="grid grid-cols-[auto_1fr_auto] items-center gap-x-2 gap-y-2 border-b border-white/10 px-3 py-3 sm:grid-cols-[24px_48px_minmax(0,1fr)_auto] sm:gap-3 sm:px-4 sm:py-3.5 transition-colors last:border-0" :class="selectedSet.has(chapter.id) ? 'bg-gold/[.08] ring-1 ring-inset ring-gold/20' : 'hover:bg-white/[.025]'">
          <input type="checkbox" class="h-4 w-4 cursor-pointer accent-[#ffab89] disabled:cursor-not-allowed disabled:opacity-75" :disabled="chapterPending || Boolean(chapterError) || !canSelect(chapter)" :checked="selectedSet.has(chapter.id)" :aria-label="`Select ${chapter.titleOriginal}`" @click="toggleChapter(chapter.id, $event)" />
          <span class="whitespace-nowrap font-mono text-xs text-muted">{{ String(chapter.position).padStart(3, '0') }}</span>
          <NuxtLink v-if="chapter.scrapeStatus === 'COMPLETED'" no-prefetch :to="`/novels/${novel.slug}/chapters/${chapter.id}`" class="group col-span-full row-start-2 min-w-0 sm:col-span-1 sm:col-start-3 sm:row-start-1"><div class="break-words text-base font-medium leading-snug group-hover:text-gold">{{ useID && chapter.titleTranslated || chapter.titleOriginal }}</div><div v-if="useID && chapter.titleTranslated" class="mt-1 break-words text-sm leading-snug text-muted">{{ chapter.titleOriginal }}</div></NuxtLink>
          <div v-else-if="chapter.scrapeStatus === 'UNAVAILABLE'" class="col-span-full row-start-2 min-w-0 break-words text-muted sm:col-span-1 sm:col-start-3 sm:row-start-1">
            {{ chapter.titleOriginal }}<div class="mt-1 text-xs">Unavailable for web reading. Use the refresh icon to check again.</div>
          </div>
          <button v-else class="col-span-full row-start-2 min-w-0 text-left sm:col-span-1 sm:col-start-3 sm:row-start-1" :disabled="openingChapter === chapter.sourceChapterId" @click="openChapter(chapter)"><div class="break-words text-base leading-snug hover:text-gold">{{ openingChapter === chapter.sourceChapterId ? 'Opening and downloading…' : chapter.titleOriginal }}</div></button>
          <div class="col-start-3 row-start-1 flex min-w-0 flex-wrap items-center justify-end gap-1 min-[360px]:gap-2 sm:col-start-4">
            <button v-if="canTranslate(chapter)" class="text-xs text-gold hover:text-white" :disabled="queuing || !features?.translation" @click="queueTranslations($event, [chapter.id])"><ActionIcon name="language" /> Translate</button>
            <button v-else-if="canCancel(chapter)" class="text-xs text-[#efa58b] hover:text-white" :disabled="queuing || !features?.translation" @click="cancelTranslations([chapter.id])"><ActionIcon name="clear" /> Cancel</button>
            <span class="badge" :class="statusClass(chapterStatus(chapter))">{{ chapterLabel(chapter) }}</span>
            <DownloadActions :disabled="downloadBusy" :preparing="downloadingChapter === chapter.sourceChapterId" :remove-disabled="working" :queued="['PENDING', 'DOWNLOADING'].includes(chapter.scrapeStatus)"
              :recheck="chapter.scrapeStatus === 'UNAVAILABLE'"
              :download="chapter.scrapeStatus === 'COMPLETED' ? undefined : (chapter.scrapeStatus === 'UNAVAILABLE' ? 'Check availability of ' : chapter.scrapeStatus === 'FAILED' ? 'Retry download for ' : 'Download ') + chapter.titleOriginal"
              :remove="chapter.scrapeStatus === 'COMPLETED' ? 'Delete download for ' + chapter.titleOriginal : undefined"
              @download="downloadChapters($event, [chapter.sourceChapterId])" @remove="removal = { ids: [chapter.sourceChapterId], label: 'the downloaded chapter “' + chapter.titleOriginal + '”' }" />
          </div>
        </div>
      </div>
      <ChapterPagination v-if="chapterResult" placement="bottom" :page="chapterResult?.page || 1" :page-count="chapterResult?.pageCount || 1" :total="chapterResult?.total || 0" :pending="chapterPending || !chapterResult" @change="changeChapterPage" />
    </section>
  </div>
  <div v-else class="title-index mx-auto max-w-7xl px-3 pt-3 sm:px-5 sm:pt-10 md:pt-14">
    <LoadingSkeleton variant="line" class="mb-6" label="Opening novel" />
    <LoadingSkeleton variant="title" title-kind="novel" label="Loading novel" />
    <LoadingSkeleton variant="cards" :count="1" class="mt-6 block-reference" label="Loading reference" />
    <LoadingSkeleton variant="line" class="mt-7 sm:mt-12" label="Loading directory" />
    <LoadingSkeleton variant="strip" class="mt-4" label="Loading chapter controls" />
    <LoadingSkeleton variant="chapters" class="mt-4" label="Loading chapters" />
  </div>
</template>
