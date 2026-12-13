<script setup lang="ts">
import { computed, shallowRef, triggerRef, watch } from 'vue'
import { readerMedia } from '~/shared/utils/reader-media'

const props = defineProps<{
  book: any; readerPath: string; showPreviews: boolean; downloaded: number; busy: boolean; locked: boolean; isTorrent: boolean; complete: boolean; preparing: boolean; preparingId: string
}>()
const emit = defineEmits<{ download: [event: MouseEvent, ids?: string[]]; remove: [scope: { ids?: string[]; label: string }] }>()
const { vDirectoryRow, nearby, openReader } = useDirectoryViewport()
const newestFirst = ref(true)
const expanded = ref(false)
const archive = computed(() => props.book.sourceSite === 'archive')
// Seven complete rows on a three-column phone, including ZIP archives.
const previewLimit = 21
const canExpand = computed(() => props.book.pages.length > previewLimit)
const visible = computed<any[]>(() => expanded.value || !canExpand.value ? props.book.pages : props.book.pages.slice(0, previewLimit))
const previewUnit = computed(() => archive.value ? 'files' : 'pages')
watch(() => props.readerPath, () => { expanded.value = false })
const pageStatus = (page: any) => page.local?.downloadStatus || 'NOT_DOWNLOADED'
const isSaved = (page: any) => pageStatus(page) === 'COMPLETED'
const queued = (page: any) => ['PENDING', 'DOWNLOADING'].includes(pageStatus(page))
function thumbnail(page: any) {
  const local = page.local
  if (local && isSaved(page)) return '/api/manga/pages/' + local.id + '/image?v=' + encodeURIComponent(local.downloadedAt || local.updatedAt || '') + (archive.value && props.book.cdn ? '&cloudZip=1' : '')
  return '/api/manga/stream/' + props.book.sourceSite + '/' + encodeURIComponent(props.book.sourceNovelId) + '/' + page.position + '?thumbnail=1'
}

const illustrated = computed(() => ['nhentai', 'hentainexus', 'hitomi', 'ehentai'].includes(props.book.sourceSite))

type Chapter = {
  sourceChapterId: string; titleOriginal: string; total: number; saved: number; waiting: boolean
  complete: boolean; cover: string; ids: string[]; pageIds: string[]
}

const chapters = computed<Chapter[]>(() => {
  const list = props.book.mangaChapters
  if (!list?.length) return []
  const byId = new Map<string, any>()
  for (const page of props.book.pages) byId.set(page.sourcePageId, page)
  const pending = new Set(props.book.activity?.chapters || [])
  const rows = list.map((ch: { sourceChapterId: string; titleOriginal: string; sourcePageIds: string[]; saved?: number }) => {
    const ids = ch.sourcePageIds
    let saved = 0, waiting = pending.has(ch.sourceChapterId)
    let cover
    for (const id of ids) {
      const page = byId.get(id)
      if (!page) continue
      cover ??= page
      if (isSaved(page)) saved++
      if (queued(page)) waiting = true
    }
    if (props.book.deferredChapters) saved = ch.saved || 0
    return {
      sourceChapterId: ch.sourceChapterId, titleOriginal: ch.titleOriginal, total: ids.length,
      saved, waiting, complete: ids.length > 0 && ids.length === saved,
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
    if (!prior.loading && prior.saved === ch.saved && prior.waiting === ch.waiting && prior.total === ch.total) return ch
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
  if (row?.ids.length && !row.waiting && !row.complete) emit('download', event, row.ids)
}
function removeChapter(id: string) {
  const row = current.value.get(id)
  if (row?.saved && !props.locked) emit('remove', { ids: row.pageIds, label:'the downloaded pages of ' + row.titleOriginal })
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
          v-memo="[ch.loading, ch.titleOriginal, ch.saved, ch.waiting, ch.total, ch.cover, !!ch.ids.length, locked && !!ch.saved,
            preparingId === ch.ids[0], isTorrent, archive, illustrated && showPreviews, readerPath, nearby(ch.sourceChapterId, i)]" class="manga-row flex items-center gap-1 pl-3 pr-1 py-1">
          <a :href="readerPath + '?chapter=' + encodeURIComponent(ch.sourceChapterId)" @click="openReader" class="flex min-w-0 flex-1 items-center gap-2 py-2 text-gold">
            <BookCover v-if="ch.cover && showPreviews" :src="ch.cover" :title="ch.titleOriginal" class="h-16 w-12 shrink-0 rounded-md" />
            <span>{{ ch.titleOriginal }}
              <span class="mt-1 block text-xs" :class="ch.complete ? 'text-[#9fd6b0]' : 'text-muted'">
                {{ ch.waiting ? 'Queued · ' : '' }}{{ ch.total ? ch.saved + '/' + ch.total + ' pages downloaded' : 'Read online' }}
              </span>
            </span>
          </a>
          <span v-if="ch.loading && !nearby(ch.sourceChapterId, i) && !isTorrent && !archive" aria-hidden="true" class="h-11 shrink-0" :class="ch.saved && !ch.complete ? 'w-[88px]' : 'w-11'" />
          <DownloadActions v-else-if="!isTorrent && !archive" :defer-icon="!nearby(ch.sourceChapterId, i)" :preparing="!!preparingId && preparingId === ch.ids[0]" :remove-disabled="locked" :queued="ch.waiting"
            :download="!ch.complete && ch.ids.length ? 'Download ' + ch.titleOriginal : undefined"
            :remove="ch.saved ? 'Delete download for ' + ch.titleOriginal : undefined"
            @download="downloadChapter($event, ch.sourceChapterId)" @remove="removeChapter(ch.sourceChapterId)" />
        </li>
      </ul>
    </fieldset>
  </section>
  <section v-else-if="book.pages.length">
    <div class="mt-8 flex items-end justify-between gap-1 border-b border-white/10 pb-4">
      <div><p class="text-xs font-semibold uppercase tracking-[.18em] text-gold">{{ archive ? 'Archive' : 'Source index' }}</p>
        <h2 class="mt-1 font-serif text-2xl font-semibold">{{ book.pages.length }} {{ archive ? 'file' : 'page' }}{{ book.pages.length === 1 ? '' : 's' }}</h2>
      </div>
      <div class="flex items-center gap-1">
        <p class="download-count text-sm tabular-nums text-muted">{{ downloaded }} downloaded</p>
        <DownloadActions v-if="!archive" v-bind="bulk" data-title-download />
      </div>
    </div>
    <fieldset :disabled="busy" id="gallery-page-previews" class="group/previews relative mt-5 grid grid-cols-3 gap-2 sm:grid-cols-4 sm:gap-3 md:grid-cols-6 lg:grid-cols-8">
      <article v-for="(p, i) in visible" :key="p.sourcePageId" v-directory-row="p.sourcePageId"
        v-memo="[p, locked, preparingId === p.sourcePageId, isTorrent, showPreviews, readerPath, nearby(p.sourcePageId, i)]" class="surface group overflow-hidden rounded-xl">
        <a :href="readerPath + '?page=' + p.position + '&pageId=' + encodeURIComponent(p.sourcePageId)" @click="openReader" :aria-label="'Read from page ' + p.position" class="relative block aspect-[3/4] overflow-hidden bg-white/5">
          <span v-if="archive && readerMedia(p.sourcePageId)?.mediaType === 'audio'" class="flex h-full items-center justify-center text-sm text-gold"><ActionIcon name="audio" class="mr-1" /> Audio</span>
          <BookCover v-else-if="showPreviews" :src="thumbnail(p)" :title="'Page ' + p.position" class="h-full w-full transition duration-500 group-hover:scale-105" />
          <div v-if="isTorrent || archive" class="absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/90 px-2 pb-2 pt-7 text-[10px]">
            <span><template v-if="archive && readerMedia(p.sourcePageId)?.mediaType === 'video'"><ActionIcon name="play" /> Video</template><template v-else>Page</template> {{ p.position }}</span>
            <span v-if="isSaved(p)" class="text-[#9fd6b0]">Saved</span>
          </div>
        </a>
        <div v-if="!isTorrent && !archive" class="page-footer">
          <span class="tabular-nums"><span class="page-word">Page </span>{{ p.position }}</span>
          <DownloadActions :defer-icon="!nearby(p.sourcePageId, i)" :preparing="preparingId === p.sourcePageId" :remove-disabled="locked" :queued="queued(p)"
            :download="isSaved(p) ? undefined : (pageStatus(p) === 'FAILED' ? 'Retry page ' : 'Download page ') + p.position"
            :remove="isSaved(p) ? 'Delete download for page ' + p.position : undefined"
            @download="emit('download', $event, [p.sourcePageId])" @remove="emit('remove', { ids: [p.sourcePageId], label: 'page ' + p.position })" />
        </div>
      </article>
      <div v-if="!expanded && canExpand" aria-hidden="true" class="pointer-events-none absolute inset-x-0 bottom-0 h-14 group-focus-within/previews:opacity-0" style="background-image:linear-gradient(to bottom, transparent, var(--bg))" />
    </fieldset>
    <button v-if="canExpand" type="button" class="btn btn-quiet mt-2 w-full justify-center gap-2 text-gold" aria-controls="gallery-page-previews" :aria-expanded="expanded" @click="expanded = !expanded">
      {{ expanded ? 'Show fewer ' + previewUnit : 'Show all ' + book.pages.length + ' ' + previewUnit }}
      <ActionIcon name="down" :class="{ 'rotate-180': expanded }" />
    </button>
  </section>
  <div v-else class="mt-5 flex items-center justify-between gap-2">
    <p class="text-sm text-muted">{{ book.deferredChapters ? 'No chapters available.' : 'No preview available. Download to index pages, or open the source to retry.' }}</p>
    <DownloadActions v-if="!archive && !book.deferredChapters" v-bind="bulk" data-title-download />
  </div>
</template>

<style scoped>
.manga-row { content-visibility:auto; contain-intrinsic-block-size:auto 60px; }
.page-footer { display:flex; justify-content:space-between; align-items:center; padding-left:.6rem; font-size:.75rem; color:var(--muted); }
@media(max-width:379px) {
  .download-count { font-size:.75rem; }
  .chapter-sort span, .page-word { display:none; }
  .chapter-sort { min-width:44px; padding-inline:0; }
}
</style>
