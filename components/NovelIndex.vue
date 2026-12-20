<script setup lang="ts">
import { dictionaryTypes } from '~/shared/utils/dictionary'
import { titleLinks } from '~/shared/utils/title-search'
import { representativeSkins } from '~/shared/utils/representative-skins'
const { data: features, pending: loadingFeatures } = await useLazyFetch('/api/features')
const props = defineProps<{ slug: string; fromSource?: boolean }>()
const libraryCache = useState('library-pages-v2', () => ({}))
const base = `/api/novels/${encodeURIComponent(String(props.slug))}` as const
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
const sourceMenu = ref<HTMLDetailsElement | null>(null)
function dismissActionMenus(event:Event) {
  for (const menu of [sourceMenu.value, translateMenu.value]) {
    if (menu?.open && !menu.contains(event.target as Node)) menu.open = false
  }
}
onMounted(() => document.addEventListener('click', dismissActionMenus, true))
onBeforeUnmount(() => document.removeEventListener('click', dismissActionMenus, true))
const notice = ref('')
const selected = ref<string[]>([])
const selectionOpen = ref(false)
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
const route = useRoute()
const router = useRouter()
const dictionaryOpen = computed(() => route.query.tab === 'dictionary')
function showDictionary(open:boolean) {
  if (open === dictionaryOpen.value) return
  const query = { ...route.query }
  if (open) query.tab = 'dictionary'
  else delete query.tab
  void router.replace({ query })
}
const visualBusy = ref('')
const skinProfileId = ref('')
const selectedSkinIds = ref<string[]>([])
const referenceRequest = useLazyFetch<any>(`${base}/reference`, { server: false, immediate: false, watch: false })
const { data: reference, pending: referencePending, error: referenceError } = referenceRequest
const activeSkinProfile = computed(() => (reference.value?.characterVisuals || []).find((profile: any) => profile.id === skinProfileId.value) || null)
type SelectableLook = {id:string,introducedAtPosition:number,locked:boolean,status:string,changeType?:string}
const availableLooks = computed(():SelectableLook[] =>
  activeSkinProfile.value?.skins.filter((skin:SelectableLook) => !skin.locked && ['PROPOSED','FAILED'].includes(skin.status)) || [])
const neededFace=computed(()=>reference.value?.consistent ? availableLooks.value.find((s:SelectableLook)=>s.changeType==='INITIAL') : undefined)
let visualPoller: ReturnType<typeof setInterval> | undefined
let directoryTimer: ReturnType<typeof setTimeout> | undefined
let directoryVersion = 0
let mounted = false, polling = false, referenceVersion = '', directoryAttempts = 0
const directoryChecking = ref(false), directoryError = ref('')
async function refreshReference() {
  const [status] = await Promise.all([$fetch(`${base}/reference-status` as const), referenceRequest.execute()])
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
  if (dictionaryOpen.value) loadReference()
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
function loadReference() {
  void refreshReference().catch(() => { notice.value = 'Could not load the dictionary. Please retry.' })
}
watch(dictionaryOpen, (value: boolean) => { if (mounted && value) loadReference() })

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

const dictionaryTotal = computed(() => reference.value?.encyclopediaEntries?.length ??
  dictionaryTypes.reduce((n, type) => n + (novel.value?.dictionaryCounts?.[type] || 0), 0))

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
  const first=neededFace.value
  const next=new Set(selectedSkinIds.value)
  if (next.has(id)) {
    next.delete(id)
    if (first?.id===id) next.clear()
  } else {
    if (first) next.add(first.id)
    next.add(id)
  }
  selectedSkinIds.value=[...next]
}

function selectStoryLooks() {
  selectedSkinIds.value=representativeSkins<SelectableLook>(availableLooks.value,3).map(look=>look.id)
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
    notice.value = result.queued ? `${result.queued} chapter${result.queued === 1 ? '' : 's'}${boundary} queued for translation.` : `No eligible chapters${boundary} are waiting.`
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

function toggleSelectionTools() {
  if (selected.value.length) {
    clearSelection()
    selectionOpen.value = false
  } else selectionOpen.value = !selectionOpen.value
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
    <LibraryBreadcrumbs v-else :title="display.titleOriginal" :library="novel.libraryEntries?.[0]?.library" />
    <DownloadRemovalDialog v-if="removal" :novel-id="novel.id" media="NOVEL" :site="novel.sourceSite" :title="display.titleOriginal"
      :scope="removal" @close="removal = null" @removed="removed" />
    <TitleOverview compact-synopsis class="novel-overview" :class="{ 'translation-pending': translating }" :title="display.titleOriginal" :cover="`/api/novels/${novel.id}/cover`" :description="display.description">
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

    <div class="chapter-bar" role="group" aria-label="Novel actions">
      <details ref="sourceMenu" class="chapter-tally" @keydown.esc="($event.currentTarget as HTMLDetailsElement).open = false">
        <summary :title="directoryError || 'Source status'" :class="{ 'source-warning': directoryError && !directoryChecking }">
          <span class="tally-label">{{ downloadCount }} downloaded<span v-if="unavailableCount" class="unavailable"><span class="separator"> · </span>{{ unavailableCount }} unavailable</span></span>
          <ActionIcon :name="directoryChecking ? 'waiting' : directoryError ? 'info' : 'down'" />
          <span class="sr-only">Source status</span>
        </summary>
        <div class="source-note">
          <p role="status">{{ directoryChecking ? 'Checking the source for new chapters…' : directoryError || 'The local chapter list is up to date.' }}</p>
          <button class="text-gold" :disabled="directoryChecking" @click="refreshDirectory(true)">{{ directoryError ? 'Retry source check' : 'Check again' }}</button>
        </div>
      </details>
      <DownloadActions data-title-download :download="full ? undefined : downloadCount ? 'Download missing' : 'Download all'"
        :remove="downloadCount ? 'Delete all downloads' : undefined" :disabled="downloadBusy" :preparing="downloading"
        :job="working ? (novel.activity.paused ? 'paused' : 'busy') : undefined"
        @download="downloadChapters" @remove="removal = { label: 'all ' + downloadCount + ' downloaded chapters' }" />
      <button class="btn btn-quiet sync-button" :disabled="syncing" @click="syncChapters" aria-label="Sync and download new chapters" title="Sync and download new chapters"><ActionIcon name="retry" /> <span>{{ syncing ? 'Syncing…' : 'Sync' }}</span></button>
      <details v-if="features?.translation" ref="translateMenu" class="group relative" @keydown.esc="($event.currentTarget as HTMLDetailsElement).open = false"><summary class="chapter-translate btn btn-primary flex w-full cursor-pointer list-none items-center justify-center gap-2 px-3 text-sm sm:w-auto" :class="queuing ? 'pointer-events-none opacity-75' : ''"><ActionIcon name="language" /><span>{{ queuing ? 'Queueing…' : 'Translate' }}</span><ActionIcon name="down" class="text-sm transition-transform group-open:rotate-180" /></summary><div class="absolute right-0 z-30 mt-2 w-64 overflow-hidden rounded-xl border border-white/10 bg-[#1d1c27] p-1.5 shadow-2xl"><button class="w-full rounded-lg px-3 py-2.5 text-left text-sm hover:bg-white/[.06]" @click="queueTranslations($event, undefined, 'all')"><span class="block font-semibold"><ActionIcon name="language" /> All untranslated</span><span class="mt-0.5 block text-xs text-muted">Every downloaded chapter</span></button><button class="w-full rounded-lg px-3 py-2.5 text-left text-sm hover:bg-white/[.06] disabled:cursor-not-allowed disabled:opacity-75" :disabled="!novel.readingProgress" @click="queueTranslations($event, undefined, 'recent')"><span class="block font-semibold"><ActionIcon name="waiting" /> Recent only</span><span class="mt-0.5 block text-xs text-muted">{{ novel.readingProgress ? `Chapter ${novel.readingProgress.chapter.position} onward` : 'Start reading to set the boundary' }}</span></button></div></details>
    </div>

    <nav class="book-tabs" aria-label="Novel sections">
      <button type="button" aria-controls="chapters" :aria-pressed="!dictionaryOpen" @click="showDictionary(false)">
        <ActionIcon name="list" /> Chapters <span>{{ chapterResult?.directoryCount ?? novel.chapterCount }}</span>
      </button>
      <button type="button" aria-label="Story dictionary" aria-controls="dictionary" :aria-pressed="dictionaryOpen" @click="showDictionary(true)">
        <ActionIcon name="library" /> Dictionary <span>{{ dictionaryTotal }}</span>
      </button>
    </nav>
    <section v-show="dictionaryOpen" id="dictionary" aria-label="Dictionary">
      <template v-if="dictionaryOpen || reference">
        <LoadingSkeleton v-if="!reference && !referenceError" label="Loading dictionary" />
        <p v-if="referenceError" role="alert" class="mb-4 text-sm text-[#efa58b]">Could not load reference. <button class="underline" @click="refreshReference()">Retry</button></p>
        <DictionaryBrowser v-if="reference" :entries="reference.encyclopediaEntries || []" :through="reference.throughPosition ?? 0" :world="reference.world">
          <p v-if="features && !features.translation" class="mb-4 text-sm text-muted">Translation and character generation are disabled. In tray Settings → Edit configuration, set INKRAIL_ENABLE_TRANSLATION=true and apply configuration to enable them.</p>
          <div class="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <p class="max-w-2xl text-sm leading-6 text-muted">The full downloaded-novel dictionary runs before translation to keep names and character identities consistent. This reference view only shows details through your reading progress.</p>
            <div class="flex flex-wrap gap-2"><button class="btn btn-quiet py-2" :disabled="dictionaryBusy || !features?.translation" @click="updateDictionary" aria-label="Scan all downloaded chapters"><ActionIcon name="search" /> {{ dictionaryBusy ? 'Queueing…' : 'Scan chapters' }}</button><button class="btn btn-quiet py-2" :disabled="dictionaryRepairBusy || !features?.translation" @click="repairDictionaryAndTranslations" aria-label="Repair names and translations"><ActionIcon name="repair" /> {{ dictionaryRepairBusy ? 'Queueing…' : 'Repair' }}</button></div>
          </div>
          <section class="mt-5 rounded-2xl border border-white/[.08] bg-black/10 p-4">
            <div class="flex items-center justify-between gap-3"><div><h3 class="font-serif text-xl font-semibold">Main character art</h3><p class="mt-1 text-xs text-muted">Candidates and skins unlock only through chapter {{ reference.throughPosition }}.</p></div><button class="btn btn-quiet shrink-0 px-3 py-2 text-xs" :disabled="Boolean(visualBusy)" @click="refreshCharacterVisuals"><ActionIcon name="retry" /> {{ visualBusy === 'refresh' ? 'Scoring…' : 'Refresh' }}</button></div>
            <div v-if="reference?.characterVisuals?.length" class="mt-4 grid max-h-[32rem] gap-3 overflow-y-auto overscroll-contain pr-1 sm:grid-cols-2">
              <article v-for="profile in reference?.characterVisuals" :key="profile.id" class="flex min-w-0 flex-wrap gap-3 rounded-xl border border-white/[.08] p-3">
                <div class="h-20 w-20 shrink-0 overflow-hidden rounded-xl bg-white/5"><img v-if="profile.skins.find((skin: any) => !skin.locked && skin.imageUrl)" :src="profile.skins.find((skin: any) => !skin.locked && skin.imageUrl).imageUrl" :alt="profile.name" loading="lazy" decoding="async" class="h-full w-full object-cover" /><span v-else class="grid h-full place-items-center font-serif text-2xl text-muted">{{ profile.name.slice(0, 1) }}</span></div>
                <div class="min-w-0 flex-1"><div class="flex items-center gap-2"><h4 class="truncate font-semibold">{{ profile.name }}</h4><span class="badge badge-muted text-[9px]">{{ profile.status.replaceAll('_', ' ') }}</span></div><p class="mt-1 text-xs text-muted">{{ profile.originalName }} · {{ profile.mentionedChapterCount }} chapters</p><p v-if="profile.visualIdentity" class="mt-1 line-clamp-2 text-[10px] leading-4 text-muted">Source-grounded identity; unspecified colors remain artistic interpretation.</p>
                  <div class="mt-2 flex flex-wrap gap-3"><button class="text-xs font-semibold text-gold" @click="openSkinTimeline(profile)"><ActionIcon name="grid" /> Skins ({{ profile.skins.filter((skin: any) => skin.locked || skin.status !== 'DISMISSED').length }})<span v-if="profile.lockedSkinCount" class="ml-2 text-muted"><ActionIcon name="lock" /> {{ profile.lockedSkinCount }} locked</span></button><button v-if="!profile.skins.length && !['QUEUED','GENERATING'].includes(profile.status)" class="text-xs font-semibold text-muted disabled:opacity-75" :disabled="Boolean(visualBusy) || !features?.translation" @click="generateCharacter($event, profile.entryId)"><ActionIcon name="sparkle" /> Avatar</button><span v-else-if="['QUEUED','GENERATING'].includes(profile.status)" class="text-xs text-gold">{{ profile.status === 'GENERATING' ? 'Generating…' : 'Queued…' }}</span></div>
                </div>
                <details v-if="profile.skins.find((skin: any) => !skin.locked && skin.fullBodyImageUrl)" class="group basis-full border-t border-white/[.08] pt-2"><summary class="cursor-pointer list-none text-center text-[11px] font-semibold text-muted hover:text-white/70"><span class="group-open:hidden">Preview full body</span><span class="hidden group-open:inline">Hide full body</span></summary><img :src="profile.skins.find((skin: any) => !skin.locked && skin.fullBodyImageUrl).fullBodyImageUrl" :alt="`Full-body view of ${profile.name}`" class="mx-auto mt-3 max-h-96 w-auto rounded-xl object-contain" /></details>
              </article>
            </div>
            <p v-else class="mt-4 text-xs text-muted">Refresh after the dictionary has identified recurring characters.</p>
          </section>
        </DictionaryBrowser>
      </template>
    </section>

    <Teleport to="body">
      <div v-if="activeSkinProfile" class="title-index fixed inset-0 z-[90] flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm sm:items-center sm:p-6" @click.self="skinProfileId = ''">
        <section class="flex max-h-[92dvh] w-full max-w-3xl flex-col overflow-hidden rounded-t-3xl border border-white/10 bg-[#171620] shadow-2xl sm:rounded-3xl">
          <header class="flex items-start justify-between gap-4 border-b border-white/[.08] p-4 sm:p-6">
            <div class="min-w-0"><p class="text-[10px] uppercase tracking-[.2em] text-gold">Character skins</p><h2 class="mt-1 truncate font-serif text-2xl font-semibold">{{ activeSkinProfile.name }}</h2><p class="mt-1 text-xs text-muted">{{ neededFace ? 'The first look is included to establish the face for later skins.' : 'Skins unlock as you read. Each look uses the original chapter.' }}</p></div>
            <button class="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-white/10 text-muted" aria-label="Close skin timeline" @click="skinProfileId = ''"><ActionIcon name="clear" /></button>
          </header>
          <div class="flex flex-wrap gap-2 border-b border-white/[.08] p-3 sm:px-6">
            <button class="btn btn-quiet px-3 py-2 text-xs" :disabled="Boolean(visualBusy) || !features?.translation || ['QUEUED','RUNNING'].includes(activeSkinProfile.skinDetectionStatus)" @click="detectSkins($event, activeSkinProfile.entryId)"><ActionIcon name="search" /> {{ ['QUEUED','RUNNING'].includes(activeSkinProfile.skinDetectionStatus) ? 'Detecting…' : activeSkinProfile.skinDetectedAt ? 'Rescan source' : 'Detect skins' }}</button>
            <button v-if="availableLooks.length > 3" type="button" class="btn btn-quiet px-3 py-2 text-xs" :disabled="Boolean(visualBusy)" @click="selectStoryLooks">Select 3 across the story</button>
            <button class="btn btn-primary px-3 py-2 text-xs" :disabled="Boolean(visualBusy) || !features?.translation || !selectedSkinIds.length" @click="generateSkins($event, 'selected')"><ActionIcon name="sparkle" /> Generate selected ({{ selectedSkinIds.length }})</button>
            <button class="btn btn-quiet px-3 py-2 text-xs" :disabled="Boolean(visualBusy) || !features?.translation || !availableLooks.length" @click="generateSkins($event, 'unlocked')"><ActionIcon name="sparkle" /> Generate unlocked ({{ availableLooks.length }})</button>
            <button v-if="!reference?.consistent && !activeSkinProfile.skins.some((skin: any) => skin.locked)" class="btn btn-quiet px-3 py-2 text-xs" :disabled="Boolean(visualBusy) || !features?.translation" @click="generateSkins($event, 'all')"><ActionIcon name="sparkle" /> Generate all</button>
          </div>
          <p v-if="activeSkinProfile.skinDetectionError" class="mx-4 mt-3 rounded-xl bg-red-400/10 p-3 text-xs text-red-200 sm:mx-6">{{ activeSkinProfile.skinDetectionError }}</p>
          <div class="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 sm:p-6">
            <article v-for="(skin, index) in activeSkinProfile.skins" :key="skin.locked ? 'locked-' + index : skin.id" class="relative overflow-hidden rounded-2xl border p-3" :class="skin.locked ? 'border-white/6 bg-white/[.02]' : skin.status === 'DISMISSED' ? 'border-white/5 opacity-75' : 'border-white/10 bg-white/[.025]'">
              <div v-if="skin.locked" class="flex min-h-24 items-center gap-3">
                <div class="grid h-20 w-16 shrink-0 place-items-center rounded-xl border border-dashed border-white/20 bg-white/5 text-2xl text-muted"><ActionIcon name="lock" /></div>
                <div><h3 class="font-semibold">Locked skin</h3><p class="mt-1 text-xs text-muted">Keep reading to unlock</p></div>
              </div>
              <div v-else class="flex items-start gap-3">
                <AgentSwitch v-if="['PROPOSED','FAILED'].includes(skin.status)" compact class="mt-5 shrink-0" :model-value="selectedSkinIds.includes(skin.id)" :label="`Select ${skin.name}`" :disabled="Boolean(visualBusy)" @update:model-value="toggleSkinSelection(skin.id)" />
                <div class="h-24 w-20 shrink-0 overflow-hidden rounded-xl bg-white/5"><img v-if="skin.imageUrl" :src="skin.imageUrl" :alt="skin.name" loading="lazy" decoding="async" class="h-full w-full object-cover" /><span v-else class="grid h-full place-items-center text-2xl text-muted">◇</span></div>
                <div class="min-w-0 flex-1"><div class="flex flex-wrap items-center gap-2"><h3 class="font-semibold">{{ skin.name }}</h3><span class="badge badge-muted text-[9px]">{{ skin.status.replaceAll('_', ' ') }}</span></div><p class="mt-1 text-[10px] uppercase tracking-[.12em] text-muted">Chapter {{ skin.introducedAtPosition }} · {{ skin.changeType?.replaceAll('_', ' ') }}</p><p class="mt-2 text-sm leading-5 text-muted">{{ skin.description || 'No description yet.' }}</p><div class="mt-3 flex flex-wrap gap-3"><button v-if="!['QUEUED','GENERATING','DISMISSED'].includes(skin.status)" class="text-xs text-[#efa58b] hover:text-white" :disabled="Boolean(visualBusy)" @click="setSkinDismissed(skin.id, true)">Remove skin</button><button v-if="skin.status === 'DISMISSED'" class="text-xs text-muted hover:text-white" :disabled="Boolean(visualBusy)" @click="setSkinDismissed(skin.id, false)">Restore</button><a v-if="skin.fullBodyImageUrl" :href="skin.fullBodyImageUrl" target="_blank" class="text-xs text-gold">Full body</a></div></div>
              </div>
            </article>
            <p v-if="!activeSkinProfile.skins.length" class="rounded-2xl border border-dashed border-white/10 px-5 py-10 text-center text-sm text-muted">No skins yet. Detect visual changes from the original chapters you’ve downloaded.</p>
          </div>
        </section>
      </div>
    </Teleport>

    <section v-show="!dictionaryOpen" id="chapters" class="scroll-mt-24">
      <div class="chapter-filters">
        <div class="chapter-search">
          <ActionIcon name="search" class="text-base text-muted" />
          <input v-model="chapterSearch" type="search" class="min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted" placeholder="Search chapters…" aria-label="Search chapters" />
          <span v-if="chapterSearch" class="shrink-0 text-[10px] text-muted">{{ chapterResult?.total ?? 0 }} found</span>
          <button v-if="chapterSearch" class="shrink-0 px-1 text-xs text-muted hover:text-white" aria-label="Clear chapter search" @click="chapterSearch = ''"><ActionIcon name="clear" /></button>
        </div>
        <label class="chapter-filter">
          <ActionIcon name="filter" />
          <select v-model="filter" aria-label="Filter chapters">
            <option value="all">All</option><option value="ready">Ready</option><option value="untranslated">Untranslated</option>
          </select>
          <ActionIcon name="down" />
        </label>
        <button v-if="features?.translation" type="button" class="chapter-select" title="Select chapters"
          :aria-pressed="selectionOpen || !!selected.length" :aria-label="selected.length ? 'Clear selection' : 'Select chapters'"
          @click="toggleSelectionTools">
          <ActionIcon :name="selected.length ? 'clear' : 'check'" />
        </button>
      </div>
      <template v-if="selectionOpen || selected.length">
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
      </template>
      <ChapterPagination v-if="chapterResult && chapterResult.pageCount > 1" compact placement="top" :page="chapterResult?.page || 1" :page-count="chapterResult?.pageCount || 1" :total="chapterResult?.total || 0" :pending="chapterPending || !chapterResult" @change="changeChapterPage" />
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
      <ChapterPagination v-if="chapterResult && chapterResult.pageCount > 1" placement="bottom" :page="chapterResult?.page || 1" :page-count="chapterResult?.pageCount || 1" :total="chapterResult?.total || 0" :pending="chapterPending || !chapterResult" @change="changeChapterPage" />
    </section>
  </div>
  <div v-else class="title-index mx-auto max-w-7xl px-3 pt-3 sm:px-5 sm:pt-10 md:pt-14">
    <LoadingSkeleton variant="line" class="mb-6" label="Opening novel" />
    <LoadingSkeleton variant="title" title-kind="novel" label="Loading novel" />
    <LoadingSkeleton variant="strip" class="mt-4 h-11" label="Loading novel actions" />
    <LoadingSkeleton variant="strip" class="mt-1 h-12" label="Loading novel sections" />
    <LoadingSkeleton variant="line" class="mt-3 h-11" label="Loading chapter search" />
    <LoadingSkeleton variant="chapters" class="mt-4" label="Loading chapters" />
  </div>
</template>

<style scoped>
.chapter-bar,.chapter-filters,.chapter-search,.chapter-filter,.chapter-select { display:flex; align-items:center; gap:.5rem; min-width:0; }
.chapter-bar { margin-top:1rem; gap:.4rem; }
.chapter-tally { position:relative; flex:1; min-width:0; font-size:.82rem; line-height:1.45; color:var(--muted); }
.chapter-bar .chapter-tally summary { display:flex; gap:.35rem; align-items:center; min-height:44px; padding-block:0; list-style:none; cursor:pointer; width:fit-content; max-width:100%; }
.chapter-tally .tally-label { min-width:0; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; font-variant-numeric:tabular-nums; }
/* Keep both 44px slots stable while the directory check discovers missing chapters. */
.chapter-bar :deep(.download-actions) { min-width:88px; flex-direction:row-reverse; }
.chapter-tally summary::-webkit-details-marker { display:none; }
.chapter-tally summary svg { flex:none; width:15px; height:15px; }
.chapter-tally summary.source-warning svg { color:var(--accent); }
.chapter-tally .source-note { position:absolute; top:100%; left:0; z-index:31; width:min(17rem,85vw); border:1px solid #ffffff26; border-radius:12px; background:var(--panel); box-shadow:0 10px 26px #0006; padding:.85rem .85rem 0; }
.chapter-tally .source-note button { min-height:44px; }
.chapter-bar .btn { min-height:44px; padding-inline:.75rem; font-size:.84rem; }
.chapter-filters { margin-bottom:.8rem; }
.chapter-search,.chapter-filter,.chapter-select { background:#ffffff06; border:1px solid #ffffff1f; border-radius:12px; height:44px; padding-inline:.75rem; }
.chapter-search { flex:1; }
.chapter-search:focus-within,.chapter-filter:focus-within { border-color:var(--accent); }
.chapter-filter { position:relative; padding:0; }
.chapter-filter svg { position:absolute; pointer-events:none; color:var(--muted); }
.chapter-filter svg:first-child { left:.65rem; }
.chapter-filter svg:last-child { right:.65rem; }
.chapter-filter select { appearance:none; cursor:pointer; padding:0 2rem; min-height:100%; color:inherit; background:transparent; font-size:.9rem; }
.chapter-filter option { background:var(--panel); color:white; }
.chapter-select { justify-content:center; flex:0 0 44px; padding:0; }
.chapter-select[aria-pressed=true] { background:#ffae8e20; color:var(--accent); }
@media(max-width:640px) {
  .chapter-bar { gap:.25rem; }
  .chapter-tally { font-size:.75rem; }
  .chapter-tally .unavailable { display:block; overflow:hidden; text-overflow:ellipsis; }
  .chapter-tally .separator { display:none; }
  .chapter-bar .sync-button { padding:0; width:44px; flex:none; }
  .chapter-bar .sync-button span { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); }
  .chapter-filter svg:first-child { display:none; }
  .chapter-filter select { padding:0 1.6rem 0 .6rem; font-size:.83rem; }
  .chapter-filter svg:last-child { right:.4rem; }
  .chapter-search { padding-inline:.55rem; }
  .chapter-filters { gap:.375rem; }
}
@media(max-width:430px) {
  .chapter-bar .chapter-translate svg:first-child { display:none; }
}
@media(max-width:380px) {
  .chapter-bar { flex-wrap:wrap; }
  .chapter-tally { flex-basis:100%; }
  .chapter-tally .unavailable,.chapter-tally .separator { display:inline; }
  .chapter-bar .sync-button { flex:1; }
  .chapter-bar .sync-button span { position:static; width:auto; height:auto; clip-path:none; }
  .chapter-search>svg { display:none; }
}

.book-tabs { display:flex; margin:.375rem 0 1rem; gap:1.5rem; border-bottom:1px solid #ffffff1c; }
.book-tabs button { display:flex; gap:.5rem; align-items:center; justify-content:center; color:var(--muted); font-size:.94rem; font-weight:600; padding:0 .5rem; height:48px; margin-bottom:-1px; border-bottom:2px solid transparent; }
.book-tabs button[aria-pressed=true] { color:var(--accent); border-color:currentColor; }
.book-tabs span { font-size:.76rem; font-weight:500; font-variant-numeric:tabular-nums; background:#ffffff0c; padding:.05rem .45rem; border-radius:20px; }
.book-tabs button[aria-pressed=true] span { background:#ffad8919; }
@media(max-width:700px) {
  .book-tabs { gap:.5rem; margin:.25rem 0 .875rem; }
  .book-tabs button { flex:1; gap:.375rem; padding:0; font-size:.875rem; }
}
@media(max-width:370px) {
  .book-tabs svg { display:none; }
}
</style>
