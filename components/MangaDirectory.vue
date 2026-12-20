<script setup lang="ts">
import { computed, shallowRef, triggerRef, watch } from 'vue'
import { readerMedia, savedPageUrl } from '~/shared/utils/reader-media'
import { threadPath, type SavedThreadPage } from '~/shared/utils/thread-archive'
import { cloudCount, cloudFileUrl, cloudReadPath, type CloudScope } from '~/shared/utils/cloud-bin'
import { galleryPreviewSize } from '~/shared/utils/gallery-window'
import { deliverySuffix } from '~/shared/utils/delivery'

const props = defineProps<{
  archiveVideoId?: string
  archiveBulk?: boolean
  book: any; readerPath: string; cloud?: { titleId: string }; showPreviews: boolean; downloaded: number; busy: boolean; locked: boolean; isTorrent: boolean; complete: boolean; preparing: boolean; preparingId: string
}>()
const emit = defineEmits<{
  download: [event: MouseEvent, ids?: string[]]
  remove: [scope: { ids?: string[]; label: string }]
  removeThread: [page: SavedThreadPage]
  removeArchiveVideo: []
  removeArchiveAll: []
  cloudAction: [scope: CloudScope]
}>()
const { vDirectoryRow, nearby, openReader } = useDirectoryViewport()
const archive = computed(() => props.book.sourceSite === 'archive')
const postCount=computed(()=>props.book.forum?new Set(props.book.pages.map((page:any)=>page.post?.post)).size:0)
const { data: cloudSettings } = useNuxtData<{ cdn: boolean, provider: 'baidu' | 'r2' }>('cloud-settings')
const thumbnailDelivery = computed(() => {
  const settings = props.book.cdn === undefined ? cloudSettings.value : props.book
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
  if (props.cloud) return cloudFileUrl(page.sourcePageId)
  const local = page.local
  if (local && isSaved(page)) return savedPageUrl(local) + thumbnailDelivery.value
  return '/api/manga/stream/' + props.book.sourceSite + '/' + encodeURIComponent(props.book.sourceNovelId) + '/' + page.position + '?thumbnail=1'
}

function chapterHref(id: string) {
  if (!props.cloud) return props.readerPath + '?chapter=' + encodeURIComponent(id)
  return cloudReadPath(props.cloud.titleId, id)
}
function pageHref(page: any) {
  if (!props.cloud) return props.readerPath + '?page=' + page.position + '&pageId=' + encodeURIComponent(page.sourcePageId)
  return cloudReadPath(props.cloud.titleId, undefined, page.sourcePageId)
}
const illustrated = computed(() => ['nhentai', 'hentainexus', 'hitomi', 'ehentai'].includes(props.book.sourceSite))

type Chapter = {
  sourceChapterId: string; titleOriginal: string; total: number; saved: number; jobLabel: string; removeLocked: boolean
  complete: boolean; cover: string; ids: string[]; pageIds: string[]; cloudKeep?: boolean; cloudPurge?: boolean
}

const chapters = computed<Chapter[]>(() => {
  const list = props.book.mangaChapters
  if (!list?.length) return []
  const byId = new Map<string, any>()
  for (const page of props.book.pages) byId.set(page.sourcePageId, page)
  const activity = props.book.activity
  const byChapter = props.book.deferredChapters
  const scoped = byChapter && activity?.chapterStates && !activity.unscoped
  const rows = list.map((ch: { sourceChapterId: string; titleOriginal: string; sourcePageIds: string[]; saved?: number; cloudCount?: number; cloudCover?: string; cloudKeep?: boolean; cloudPurge?: boolean }) => {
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
      sourceChapterId: ch.sourceChapterId, titleOriginal: ch.titleOriginal, total: ch.cloudCount ?? ids.length,
      cloudKeep: ch.cloudKeep, cloudPurge: ch.cloudPurge,
      saved, jobLabel, removeLocked: props.locked && (!scoped || !!status), complete: (ch.cloudCount ?? ids.length) > 0 && (ch.cloudCount ?? ids.length) === saved,
      cover: ch.cloudCover || (illustrated.value && cover ? thumbnail(cover) : ''),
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
  <section v-if="chapters.length" class="mt-6" :aria-label="cloud && book.mediaType === 'NOVEL' ? 'Novel chapters' : 'Manga chapters'">
    <div class="mb-3 flex items-center justify-between gap-1">
      <h2 class="font-serif text-xl font-semibold">{{ chapters.length }} {{ chapters.length === 1 ? 'chapter' : 'chapters' }}</h2>
      <div class="flex items-center gap-1">
        <button class="btn btn-quiet chapter-sort" :aria-label="newestFirst ? 'Newest first' : 'Oldest first'" @click="newestFirst = !newestFirst">
          <ActionIcon name="sort" /><span>{{ newestFirst ? 'Newest first' : 'Oldest first' }}</span>
        </button>
        <DownloadActions v-if="!archive && !cloud" v-bind="bulk" data-title-download />
      </div>
    </div>
    <fieldset :disabled="busy">
      <ul class="surface divide-y divide-white/10 overflow-hidden rounded-xl">
        <li v-for="(ch, i) in rows" :key="ch.sourceChapterId" v-directory-row="ch.sourceChapterId"
          v-memo="[ch.loading, ch.titleOriginal, ch.saved, ch.jobLabel, ch.total, ch.cover, !!ch.ids.length, ch.removeLocked && !!ch.saved,
            preparingId === ch.ids[0], isTorrent, archive, illustrated && showPreviews, readerPath, cloud?.titleId, ch.cloudKeep, ch.cloudPurge, busy, nearby(ch.sourceChapterId, i)]" class="manga-row flex items-center gap-1 pl-3 pr-1 py-1">
          <a :href="chapterHref(ch.sourceChapterId)" @click="openReader" class="flex min-w-0 flex-1 items-center gap-2 py-2 text-gold">
            <BookCover v-if="ch.cover && showPreviews" :src="ch.cover" :title="ch.titleOriginal" class="h-16 w-12 shrink-0 rounded-md" />
            <span class="min-w-0">{{ ch.titleOriginal }}
              <span v-if="cloud" class="mt-1 block text-xs text-muted">{{ cloudCount(ch.total, 'file') }} in R2</span>
              <span v-else class="mt-1 block text-xs" :class="ch.complete ? 'text-[#9fd6b0]' : 'text-muted'">
                {{ ch.jobLabel ? ch.jobLabel + ' · ' : '' }}{{ ch.total ? ch.saved + '/' + ch.total + ' pages downloaded' : 'Read online' }}
              </span>
            </span>
          </a>
          <DownloadActions v-if="cloud" :disabled="busy" :defer-icon="!nearby(ch.sourceChapterId, i)"
            :keep="ch.cloudKeep ? 'Keep R2 copy for ' + ch.titleOriginal : undefined"
            :remove="ch.cloudPurge ? 'Delete R2 copy for ' + ch.titleOriginal : undefined"
            @keep="emit('cloudAction', { id: ch.sourceChapterId, label: ch.titleOriginal, action: 'keep', chapter: true })"
            @remove="emit('cloudAction', { id: ch.sourceChapterId, label: ch.titleOriginal, action: 'purge', chapter: true })" />
          <span v-else-if="ch.loading && !nearby(ch.sourceChapterId, i) && !isTorrent && !archive" aria-hidden="true" class="h-11 shrink-0" :class="ch.saved && !ch.complete ? 'w-[88px]' : 'w-11'" />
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
      <div><p class="text-xs font-semibold uppercase tracking-[.18em] text-gold">{{ book.forum ? 'Thread media' : archive ? 'Archive' : cloud ? 'Cloud Bin' : 'Source index' }}</p>
        <h2 class="mt-1 font-serif text-2xl font-semibold">{{ book.pages.length }} {{ archive || cloud ? 'file' : 'page' }}{{ book.pages.length === 1 ? '' : 's' }}</h2>
      </div>
      <div class="flex items-center gap-1">
        <p v-if="book.forum" class="download-count text-sm tabular-nums text-muted">{{ postCount }} {{ postCount===1?'post':'posts' }}</p>
        <p v-else-if="!cloud" class="download-count text-sm tabular-nums text-muted">{{ downloaded }} downloaded</p>
        <DownloadActions v-if="archiveVideoId && downloaded" remove="Delete this video download" :disabled="busy || locked" data-title-download
          @remove="emit('removeArchiveVideo')" />
        <DownloadActions v-if="archiveBulk && downloaded" remove="Delete all archive downloads" :disabled="busy || locked" data-title-download
          @remove="emit('removeArchiveAll')" />
        <DownloadActions v-if="!archive && !cloud" v-bind="bulk" data-title-download />
      </div>
    </div>
    <GalleryViewport :key="readerPath" :pages="book.pages" :archive="archive || !!cloud" :busy="busy" v-slot="{ page: p, inView }">
      <a :href="pageHref(p)" @click="openReader" :aria-label="cloud && !p.cloudImage ? 'Open ' + p.cloudLabel : 'Read from page ' + p.position" class="relative block aspect-[3/4] overflow-hidden bg-white/5">
        <span v-if="archive && readerMedia(p.sourcePageId)?.mediaType === 'audio'" class="flex h-full items-center justify-center text-sm text-gold"><ActionIcon name="audio" class="mr-1" /> Audio</span>
        <span v-else-if="cloud && !p.cloudImage" class="cloud-file">
          <ActionIcon :name="p.cloudMedia === 'video' ? 'play' : p.cloudMedia === 'audio' ? 'audio' : p.cloudMedia === 'text' ? 'book' : 'folder'" />
          <span class="line-clamp-2">{{ p.cloudLabel }}</span>
        </span>
        <BookCover v-else-if="showPreviews && inView" :src="thumbnail(p)" :title="'Page ' + p.position" class="h-full w-full transition duration-500 group-hover:scale-105" />
        <div v-else aria-hidden="true" class="h-full w-full loading-art" />
        <span v-if="cloud && p.cloudImage" class="cloud-page">{{ p.position }}</span>
        <div v-if="isTorrent || archive" class="absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/90 px-2 pb-2 pt-7 text-[10px]">
          <span><template v-if="archive && readerMedia(p.sourcePageId)?.mediaType === 'video'"><ActionIcon name="play" /> Video</template><template v-else-if="p.post">{{ readerMedia(p.sourcePageId)?.mediaType==='audio'?'Audio':'Photo' }}</template><template v-else>Page</template> {{ p.position }}</span>
          <span v-if="p.post?.packed" class="pack-tag"><ActionIcon name="folder" /></span>
          <span v-else-if="!p.post && isSaved(p)" class="text-[#9fd6b0]">Saved</span>
        </div>
      </a>
      <button v-if="archiveVideoId && p.id === archiveVideoId" type="button" class="delete-file" :disabled="busy || locked"
        aria-haspopup="dialog" aria-label="Delete video download" title="Delete video download" @click.stop="emit('removeArchiveVideo')">
        <span><ActionIcon name="remove" /></span>
      </button>
      <div v-if="book.forum && p.post" class="post-tools">
        <NuxtLink :to="threadPath(book.forum,p.post)" :prefetch="false" :aria-label="'Open post '+(p.post.number||p.post.post)">#{{ p.post.number || p.post.post }}</NuxtLink>
        <a :href="'/api/archives/page/'+p.id+'/original'" :aria-label="p.post.packed?'Download original archive':'Download original file'"><ActionIcon name="download" /></a>
        <button type="button" class="delete-file" :disabled="busy" aria-haspopup="dialog"
          :aria-label="(p.post.packed ? 'Delete archive containing item ' : 'Delete file ') + p.position + ' from post ' + (p.post.number || p.post.post)"
          @click.stop="emit('removeThread', p)">
          <span><ActionIcon name="trash" hint /></span>
        </button>
      </div>
      <div v-else-if="!isTorrent && !archive" class="page-footer" :class="{ 'cloud-footer': cloud }">
        <span v-if="!cloud" class="tabular-nums"><span class="page-word">Page </span>{{ p.position }}</span>
        <span v-if="cloud && !p.cloudKeep && !p.cloudPurge" class="text-gold">Queued</span>
        <DownloadActions v-else-if="cloud" :disabled="busy"
          :keep="p.cloudKeep ? 'Keep R2 copy for ' + (p.cloudImage ? 'page ' + p.position : p.cloudLabel) : undefined"
          :remove="p.cloudPurge ? 'Delete R2 copy for ' + (p.cloudImage ? 'page ' + p.position : p.cloudLabel) : undefined"
          @keep="emit('cloudAction', { id: p.sourcePageId, label: p.cloudLabel, action: 'keep' })"
          @remove="emit('cloudAction', { id: p.sourcePageId, label: p.cloudLabel, action: 'purge' })" />
        <DownloadActions v-else :preparing="preparingId === p.sourcePageId" :remove-disabled="locked" :queued="queued(p)"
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
.post-tools { display:flex; height:44px; align-items:center; font-size:.78rem; color:var(--accent); font-weight:620; }
.post-tools a { flex:1; min-width:0; padding:0 .52rem; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; line-height:44px; touch-action:manipulation; user-select:none; }
.post-tools a + a { color:var(--muted); flex:0 0 44px; text-align:center; }
.post-tools svg { width:16px; height:16px; }
.post-tools a:active { background:var(--accent-soft); }
.delete-file { position:absolute; top:0; right:0; display:grid; place-items:center; width:44px; height:44px; touch-action:manipulation; }
.delete-file span { display:grid; place-items:center; width:30px; height:30px; border-radius:50%; color:#ffb5aa; background:rgb(20 16 26 / .86); box-shadow:inset 0 0 0 1px rgb(255 235 230 / .2), 0 1px 4px #0003; }
.delete-file:is(:active,:focus-visible) span { color:white; background:#ac383f; }
.pack-tag svg { width:14px; height:14px; }
.page-footer { height:44px; display:flex; justify-content:space-between; align-items:center; padding-left:.6rem; font-size:.75rem; color:var(--muted); }
.cloud-page { position:absolute; left:5px; bottom:5px; background:#14131cda; color:white; border-radius:6px; padding:2px 6px; font-size:.73rem; font-variant-numeric:tabular-nums; }
.cloud-file { display:flex; flex-direction:column; align-items:center; justify-content:center; gap:10px; height:100%; padding:6px; font-size:.75rem; overflow-wrap:anywhere; text-align:center; }
.cloud-file svg { color:var(--accent); font-size:26px; }
.cloud-footer { padding:0; justify-content:center; }
.cloud-footer :deep(.download-actions) { justify-content:space-evenly; width:100%; }
.cloud-footer :deep(button) { min-width:0; flex-shrink:1; }
@media(max-width:379px) {
  .download-count { font-size:.75rem; }
  .chapter-sort span, .page-word { display:none; }
  .chapter-sort { min-width:44px; padding-inline:0; }
}
</style>
