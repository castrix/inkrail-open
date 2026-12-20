<script setup lang="ts">
import { reelLink, reelTarget } from '~/shared/utils/reels'
import { isBridgeSource } from '~/shared/utils/tachiyomi'
import type { cloudReadAction } from '~/shared/utils/cloud-bin'

const props = defineProps<{ book: any; cloud?: { title: string; index: string; read: string; count: number; action: ReturnType<typeof cloudReadAction> } }>()
const emit = defineEmits<{
  close: []; move: []; unbookmark: []
  updated: [message: string, removed: boolean]
}>()
const cache = useState('library-pages-v2', () => ({}))
const view = ref<'menu' | 'download' | 'remove' | 'archive'>('menu')
const busy = ref(false), issue = ref('')
const title = computed(() => props.book.titleTranslated || props.book.titleOriginal)
const reels = computed(() => props.book.mediaType === 'REELS')
const manga = computed(() => props.book.mediaType === 'MANGA')
const archive = computed(() => props.book.sourceSite === 'archive')
const torrent = computed(() => props.book.sourceSite === 'ehentai')
const byChapter = computed(() => props.book.deferredChapters || isBridgeSource(props.book.sourceSite || ''))
const count = computed(() => (manga.value || reels.value ? props.book.downloadedPageCount : props.book.scrapedCount) || 0)
const unit = computed(() => reels.value ? 'clips' : manga.value ? 'pages' : 'chapters')
const index = computed(() => (reels.value ? '/reels/' : manga.value ? '/manga/' : '/novels/') + encodeURIComponent(props.book.slug))
const canDownload = computed(() => !reels.value && !archive.value && (!count.value || count.value < props.book.chapterCount || byChapter.value || !manga.value))
const action = computed(() => torrent.value ? 'Download gallery' : count.value ? 'Download missing' : byChapter.value ? 'Download all' : 'Download')

function archiveRemoved(remaining: number, message: string) {
  cache.value = {}
  emit('updated', message, !remaining)
}

async function queue(event: MouseEvent) {
  const launch = prepareFlight('workspace', event)
  if (busy.value || !canDownload.value || view.value !== 'download') return
  busy.value = true
  issue.value = ''
  try {
    const result: any = await $fetch('/api/downloads/' + encodeURIComponent(props.book.sourceSite), {
      method: 'POST', body: { sourceNovelId: props.book.sourceNovelId, ...(byChapter.value ? { allChapters: true } : {}) }
    })
    cache.value = {}
    if (result.queued > 0) launch()
    emit('updated', result.queued ? 'Download queued for ' + title.value + '.' : 'All available downloads are saved or queued.', false)
  } catch (error: any) {
    issue.value = error.data?.data?.message || error.data?.statusMessage || 'Could not queue the download.'
  } finally { busy.value = false }
}
</script>

<template>
  <AppDialog v-if="cloud" :title="cloud.title" @close="emit('close')">
    <div class="grid gap-2">
      <p class="mb-1 text-xs tabular-nums text-muted">{{ cloud.count }} {{ cloud.count === 1 ? 'file' : 'files' }} in R2</p>
      <NuxtLink :to="cloud.index" class="btn btn-primary" @click="emit('close')"><ActionIcon name="folder" /> View title</NuxtLink>
      <NuxtLink :to="cloud.read" class="btn btn-quiet" @click="emit('close')"><ActionIcon :name="cloud.action.icon" /> {{ cloud.action.label }}</NuxtLink>
    </div>
  </AppDialog>
  <ArchiveDownloadControls v-else-if="view === 'archive'" :novel-id="book.id" @close="emit('close')" @removed="(remaining, message) => { archiveRemoved(remaining, message) }" />
  <DownloadRemovalDialog v-else-if="view === 'remove'" :novel-id="book.id" :title="title" :site="book.sourceSite" :media="book.mediaType"
    :scope="{ label: 'all ' + count + ' downloaded ' + unit }" @close="emit('close')" @removed="emit('updated', $event, true)" />
  <AppDialog v-else-if="view === 'download'" :title="action + '?'" @close="!busy && emit('close')">
    <p class="mb-2 text-sm font-medium break-words">{{ title }}</p>
    <p class="mb-4 text-sm text-muted">{{ torrent ? 'Inkrail will try the best-seeded torrent, then download high-quality images if needed.' : 'Queue all missing ' + (byChapter ? 'chapters' : unit) + ' on this computer? Your existing downloads will stay.' }}</p>
    <p v-if="issue" class="mb-3 text-sm text-red-300" role="alert">{{ issue }}</p>
    <div class="flex flex-wrap justify-end gap-2">
      <button class="btn btn-quiet" :disabled="busy" @click="emit('close')">Cancel</button>
      <button class="btn btn-primary" :disabled="busy" @click="queue">{{ busy ? 'Preparing…' : action }}</button>
    </div>
  </AppDialog>
  <AppDialog v-else :title="title" @close="emit('close')">
    <div class="grid gap-2">
      <p v-if="!archive" class="mb-1 text-xs tabular-nums text-muted">{{ count }} {{ unit }} downloaded</p>
      <NuxtLink v-if="reels" :to="index + '?view=grid'" class="btn btn-primary" @click="emit('close')"><ActionIcon name="grid" /> View saved grid</NuxtLink>
      <NuxtLink :to="index" class="btn" :class="reels ? 'btn-quiet' : 'btn-primary'" @click="emit('close')"><ActionIcon :name="reels ? 'play' : 'book'" /> Open {{ reels ? 'saved clips' : manga ? 'manga' : 'novel' }}</NuxtLink>
      <button v-if="canDownload" class="btn btn-quiet" @click="view = 'download'"><ActionIcon name="download" hint /> {{ action }}</button>
      <button v-if="archive" class="btn btn-quiet" @click="view = 'archive'"><ActionIcon name="folder" /> Storage</button>
      <button v-if="count && !archive" class="btn btn-quiet text-[#ffafa7]" @click="view = 'remove'"><ActionIcon name="remove" /> Delete downloads</button>
      <NuxtLink v-if="reels" :to="reelLink(book.sourceSite, reelTarget('creator', book.sourceNovelId))" class="btn btn-quiet" @click="emit('close')"><ActionIcon name="search" /> View creator</NuxtLink>
      <NuxtLink v-else-if="!archive" :to="'/sources/' + book.sourceSite + '/books/' + encodeURIComponent(book.sourceNovelId)" class="btn btn-quiet" @click="emit('close')"><ActionIcon name="search" /> View source entry</NuxtLink>
      <div class="my-1 border-t border-white/10" />
      <button class="btn btn-quiet" @click="emit('move')"><ActionIcon name="library" /> Change library</button>
      <button class="btn btn-quiet text-[#efa58b]" @click="emit('unbookmark')"><ActionIcon name="remove" /> Remove from library</button>
    </div>
  </AppDialog>
</template>
