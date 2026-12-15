<script setup lang="ts">
import { computed, shallowRef, triggerRef, watch } from 'vue'
import { readerMedia, savedPageUrl } from '~/shared/utils/reader-media'
import { galleryPreviewSize } from '~/shared/utils/gallery-window'
import { deliverySuffix } from '~/shared/utils/delivery'

const props = defineProps<{
  book: any; readerPath: string; showPreviews: boolean; downloaded: number; busy: boolean; locked: boolean; isTorrent: boolean; complete: boolean; preparing: boolean; preparingId: string
}>()
const emit = defineEmits<{ download: [event: MouseEvent, ids?: string[]]; remove: [scope: { ids?: string[]; label: string }] }>()
const { vDirectoryRow, nearby, openReader } = useDirectoryViewport()
const archive = computed(() => props.book.sourceSite === 'archive')
const { data: cloud } = useNuxtData<{ cdn: boolean, provider: 'baidu' | 'r2' }>('cloud-settings')
const thumbnailDelivery = computed(() => {
  const settings = props.book.cdn === undefined ? cloud.value : props.book
  return settings?.cdn ? deliverySuffix(settings.provider, archive.value) : ''
})
const newestFirst = ref(true)
const pageStatus = (page: any) => page.local?.downloadStatus || 'NOT_DOWNLOADED'
const isSaved = (page: any) => pageStatus(page) === 'COMPLETED'
const queued = (page: any) => props.locked && ['PENDING', 'DOWNLOADING'].includes(pageStatus(page))
const jobLabels: Record<string, string> = {
  PENDING: 'Queued', RUNNING: 'Downloading', CANCEL_REQUESTED: 'Stopping',
  PAUSED: 'Paused', WAITING_FOR_ACCESS: 'Waiting for access', RATE_LIMITED: 'Rate limited'
}
function thumbnail(page: any) {
  const local = page.local
  if (local && isSaved(page)) return savedPageUrl(local) + thumbnailDelivery.value
  return '/api/manga/stream/' + props.book.sourceSite + '/' + encodeURIComponent(props.book.sourceNovelId) + '/' + page.position + '?thumbnail=1'
}

const illustrated = computed(() => ['nhentai', 'hentainexus', 'hitomi', 'ehentai'].includes(props.book.sourceSite))

type Chapter = {
  sourceChapterId: string; titleOriginal: string; total: number; saved: number; jobLabel: string; removeLocked: boolean
  complete: boolean; cover: string; ids: string[]; pageIds: string[]
}

const chapters = computed<Chapter[]>(() => {
  const list = props.book.mangaChapters
  if (!list?.length) return []
  const byId = new Map<string, any>()
  for (const page of props.book.pages) byId.set(page.sourcePageId, page)
  const activity = props.book.activity
  const byChapter = props.book.deferredChapters
  const scoped = byChapter && activity?.chapterStates && !activity.unscoped
  const rows = list.map((ch: { sourceChapterId: string; titleOriginal: string; sourcePageIds: string[]; saved?: number }) => {
    const ids = ch.sourcePageIds
    // A canceled chapter may still have fileless pages left over from an
    // older worker. Only a live chapter job can put it back in the queue.
    const status = byChapter && activity?.chapterStates?.[ch.sourceChapterId]
    let saved = 0, jobLabel = status ? jobLabels[status] || 'Queued' : ''
    let cover
    for (const id of ids) {
      const page = byId.get(id)
      if (!page) continue
      cover ??= page
      if (isSaved(page)) saved++
      if (!byChapter && queued(page)) jobLabel = activity?.paused ? 'Paused' : pageStatus(page) === 'DOWNLOADING' ? 'Downloading' : 'Queued'
    }
    if (props.book.deferredChapters) saved = ch.saved || 0
    return {
      sourceChapterId: ch.sourceChapterId, titleOriginal: ch.titleOriginal, total: ids.length,
      saved, jobLabel, removeLocked: props.locked && (!scoped || !!status), complete: ids.length > 0 && ids.length === saved,
      cover: illustrated.value && cover ? thumbnail(cover) : '',
      ids: props.book.deferredChapters ? [ch.sourceChapterId] : ids, pageIds: ids
    }
  })
  return newestFirst.value ? rows.reverse() : rows
})

// A bulk queue can change hundreds of rows at once. Apply all visible
// changes immediately and paint offscreen controls in small batches. Keep
// every title and reader link present, even during the initial render.
const nuxt = useNuxtApp()
const rows = shallowRef<(Chapter & { loading?: boolean })[]>([])
watch(chapters, (next: Chapter[], _, onCleanup) => {
  const batchSize = 48
  // Match the server's complete HTML on a direct visit.
  if (import.meta.server || nuxt.isHydrating || next.length <= batchSize * 2) {
    rows.value = next
    return
  }
  const previous = new Map(rows.value.map(row => [row.sourceChapterId, row] as const))
  const pending: number[] = []
  const first = next.map((ch, i) => {
    if (i < batchSize || nearby(ch.sourceChapterId, i)) return ch
    const prior = previous.get(ch.sourceChapterId)
    if (!prior) {
      pending.push(i)
      return { ...ch, loading: true }
    }
    if (!prior.loading && prior.saved === ch.saved && prior.jobLabel === ch.jobLabel && prior.removeLocked === ch.removeLocked && prior.total === ch.total) return ch
    pending.push(i)
    return prior
  })
  rows.value = first
  if (!pending.length) return
  let start = 0, frame = requestAnimationFrame(paint)
  function paint() {
    const end = Math.min(start + batchSize, pending.length)
    while (start < end) {
      const index = pending[start++]!
      first[index] = next[index]!
    }
    triggerRef(rows)
    if (start < pending.length) frame = requestAnimationFrame(paint)
  }
  onCleanup(() => cancelAnimationFrame(frame))
}, { immediate: true })

// Resolve IDs from the latest response, even when a memoized row hasn't
// changed visually or a background refresh supplies new page IDs.
const current = computed(() => new Map(chapters.value.map(ch => [ch.sourceChapterId, ch] as const)))
function downloadChapter(event: MouseEvent, id: string) {
  const row = current.value.get(id)
  if (row?.ids.length && !row.jobLabel && !row.complete) emit('download', event, row.ids)
}
function removeChapter(id: string) {
  const row = current.value.get(id)
  if (row?.saved && !row.removeLocked) emit('remove', { ids: row.pageIds, label:'the downloaded pages of ' + row.titleOriginal })
}
const bulk = computed(() => ({
  download: props.complete ? undefined : props.isTorrent ? 'Download gallery' : props.book.deferredChapters ? 'Download all' : 'Download',
  remove: props.downloaded ? 'Delete all downloads' : undefined,
  disabled: props.busy,
  preparing: props.preparing,
  job: props.locked ? (props.book.activity?.paused ? 'paused' as const : 'busy' as const) : undefined,
  onDownload: (event: MouseEvent) => emit('download', event),
  onRemove: () => emit('remove', { label: 'all ' + props.downloaded + ' downloaded pages' })
}))
</script>

<template>
  <section v-if="chapters.length" class="mt-6" aria-label="Manga chapters">
    <div class="mb-3 flex items-center justify-between gap-1">
      <h2 class="font-serif text-xl font-semibold">{{ chapters.length }} {{ chapters.length === 1 ? 'chapter' : 'chapters' }}</h2>
      <div class="flex items-center gap-1">
        <button class="btn btn-quiet chapter-sort" :aria-label="newestFirst ? 'Newest first' : 'Oldest first'" @click="newestFirst = !newestFirst">
          <ActionIcon name="sort" /><span>{{ newestFirst ? 'Newest first' : 'Oldest first' }}</span>
        </button>
        <DownloadActions v-if="!archive" v-bind="bulk" data-title-download />
      </div>
    </div>
    <fieldset :disabled="busy">
      <ul class="surface divide-y divide-white/10 overflow-hidden rounded-xl">
        <li v-for="(ch, i) in rows" :key="ch.sourceChapterId" v-directory-row="ch.sourceChapterId"
          v-memo="[ch.loading, ch.titleOriginal, ch.saved, ch.jobLabel, ch.total, ch.cover, !!ch.ids.length, ch.removeLocked && !!ch.saved,
            preparingId === ch.ids[0], isTorrent, archive, illustrated && showPreviews, readerPath, nearby(ch.sourceChapterId, i)]" class="manga-row flex items-center gap-1 pl-3 pr-1 py-1">
          <a :href="readerPath + '?chapter=' + encodeURIComponent(ch.sourceChapterId)" @click="openReader" class="flex min-w-0 flex-1 items-center gap-2 py-2 text-gold">
            <BookCover v-if="ch.cover && showPreviews" :src="ch.cover" :title="ch.titleOriginal" class="h-16 w-12 shrink-0 rounded-md" />
            <span>{{ ch.titleOriginal }}
              <span class="mt-1 block text-xs" :class="ch.complete ? 'text-[#9fd6b0]' : 'text-muted'">
                {{ ch.jobLabel ? ch.jobLabel + ' · ' : '' }}{{ ch.total ? ch.saved + '/' + ch.total + ' pages downloaded' : 'Read online' }}
              </span>
            </span>
          </a>
          <span v-if="ch.loading && !nearby(ch.sourceChapterId, i) && !isTorrent && !archive" aria-hidden="true" class="h-11 shrink-0" :class="ch.saved && !ch.complete ? 'w-[88px]' : 'w-11'" />
          <DownloadActions v-else-if="!isTorrent && !archive" :defer-icon="!nearby(ch.sourceChapterId, i)" :preparing="!!preparingId && preparingId === ch.ids[0]" :remove-disabled="ch.removeLocked" :queued="!!ch.jobLabel" :queue-label="ch.jobLabel"
            :download="!ch.complete && ch.ids.length ? 'Download ' + ch.titleOriginal : undefined"
            :remove="ch.saved ? 'Delete download for ' + ch.titleOriginal : undefined"
            @download="downloadChapter($event, ch.sourceChapterId)" @remove="removeChapter(ch.sourceChapterId)" />
        </li>
      </ul>
    </fieldset>
  </section>
  <section v-else-if="book.pages.length">
    <div class="mt-8 flex items-end justify-between gap-1" :class="{ 'border-b border-white/10 pb-4': book.pages.length <= galleryPreviewSize }">
      <div><p class="text-xs font-semibold uppercase tracking-[.18em] text-gold">{{ archive ? 'Archive' : 'Source index' }}</p>
        <h2 class="mt-1 font-serif text-2xl font-semibold">{{ book.pages.length }} {{ archive ? 'file' : 'page' }}{{ book.pages.length === 1 ? '' : 's' }}</h2>
      </div>
      <div class="flex items-center gap-1">
        <p class="download-count text-sm tabular-nums text-muted">{{ downloaded }} downloaded</p>
        <DownloadActions v-if="!archive" v-bind="bulk" data-title-download />
      </div>
    </div>
    <GalleryViewport :key="readerPath" :pages="book.pages" :archive="archive" :busy="busy" v-slot="{ page: p, inView }">
      <a :href="readerPath + '?page=' + p.position + '&pageId=' + encodeURIComponent(p.sourcePageId)" @click="openReader" :aria-label="'Read from page ' + p.position" class="relative block aspect-[3/4] overflow-hidden bg-white/5">
        <span v-if="archive && readerMedia(p.sourcePageId)?.mediaType === 'audio'" class="flex h-full items-center justify-center text-sm text-gold"><ActionIcon name="audio" class="mr-1" /> Audio</span>
        <BookCover v-else-if="showPreviews && inView" :src="thumbnail(p)" :title="'Page ' + p.position" class="h-full w-full transition duration-500 group-hover:scale-105" />
        <div v-else aria-hidden="true" class="h-full w-full loading-art" />
        <div v-if="isTorrent || archive" class="absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/90 px-2 pb-2 pt-7 text-[10px]">
          <span><template v-if="archive && readerMedia(p.sourcePageId)?.mediaType === 'video'"><ActionIcon name="play" /> Video</template><template v-else>Page</template> {{ p.position }}</span>
          <span v-if="isSaved(p)" class="text-[#9fd6b0]">Saved</span>
        </div>
      </a>
      <div v-if="!isTorrent && !archive" class="page-footer">
        <span class="tabular-nums"><span class="page-word">Page </span>{{ p.position }}</span>
        <DownloadActions :preparing="preparingId === p.sourcePageId" :remove-disabled="locked" :queued="queued(p)"
          :download="isSaved(p) ? undefined : (pageStatus(p) === 'FAILED' ? 'Retry page ' : 'Download page ') + p.position"
          :remove="isSaved(p) ? 'Delete download for page ' + p.position : undefined"
          @download="emit('download', $event, [p.sourcePageId])" @remove="emit('remove', { ids: [p.sourcePageId], label: 'page ' + p.position })" />
      </div>
    </GalleryViewport>
  </section>
  <div v-else class="mt-5 flex items-center justify-between gap-2">
    <p class="text-sm text-muted">{{ book.deferredChapters ? 'No chapters available.' : 'No preview available. Download to index pages, or open the source to retry.' }}</p>
    <DownloadActions v-if="!archive && !book.deferredChapters" v-bind="bulk" data-title-download />
  </div>
</template>

<style scoped>
.manga-row { content-visibility:auto; contain-intrinsic-block-size:auto 60px; }
.page-footer { height:44px; display:flex; justify-content:space-between; align-items:center; padding-left:.6rem; font-size:.75rem; color:var(--muted); }
@media(max-width:379px) {
  .download-count { font-size:.75rem; }
  .chapter-sort span, .page-word { display:none; }
  .chapter-sort { min-width:44px; padding-inline:0; }
}
</style>
