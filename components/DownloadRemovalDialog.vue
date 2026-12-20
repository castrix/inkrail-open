<script setup lang="ts">
const props = defineProps<{
  novelId: string; media: 'MANGA' | 'NOVEL' | 'REELS'; site: string; title: string
  scope: { label: string; ids?: string[] }
}>()
const emit = defineEmits<{ close: []; removed: [message: string] }>()
const cache = useState('library-pages-v2', () => ({}))
const busy = ref(false), issue = ref('')
const manga = computed(() => props.media !== 'NOVEL')
async function remove() {
  if (busy.value) return
  busy.value = true
  issue.value = ''
  try {
    const ids = props.scope.ids
    const body = { novelId: props.novelId, ...(ids === undefined ? { all: true } : { [manga.value ? 'sourcePageIds' : 'sourceChapterIds']: ids }) }
    const result: any = await $fetch(manga.value ? '/api/manga/downloads' : '/api/novels/downloads', { method: 'DELETE', body })
    cache.value = {}
    const unit = props.media === 'REELS' ? 'clip' : manga.value ? 'page' : 'chapter'
    emit('removed', result.cleanupFailed ? 'Removed from this title. Some local files could not be cleared.'
      : result.removed + ' downloaded ' + unit + (result.removed === 1 ? '' : 's') + ' removed.')
  } catch (cause: any) {
    issue.value = cause.data?.statusMessage || 'Could not delete downloads.'
  } finally { busy.value = false }
}
</script>

<template>
  <AppDialog title="Delete downloads?" @close="!busy && emit('close')">
    <p class="mb-2 text-sm font-medium break-words">{{ title }}</p>
    <p class="text-sm">Remove {{ scope.label }} from this computer? If it has a Cloudflare R2 backup, Inkrail will delete that copy after three days unless you download it again.</p>
    <p v-if="media === 'REELS'" class="my-3 text-sm text-muted">Your creator bookmark, clip details and tags will stay. Streaming requires the source.</p>
    <p v-else class="my-3 text-sm text-muted">Your bookmark, reading progress and {{ manga ? 'source listing' : 'translations' }} will stay. You can download the {{ manga ? 'pages' : 'chapters' }} again while the source is available.</p>
    <p v-if="site === 'ehentai'" class="mb-3 text-sm text-muted">Any files managed by your torrent client will stay there.</p>
    <p v-if="!manga" class="mb-3 text-sm text-muted">Copies saved for offline reading on other devices stay there.</p>
    <p v-if="issue" role="alert" class="mb-3 text-sm text-red-300">{{ issue }}</p>
    <div class="flex flex-wrap justify-end gap-2">
      <button class="btn btn-quiet" :disabled="busy" @click="emit('close')">Cancel</button>
      <button class="btn btn-danger" :disabled="busy" @click="remove">{{ busy ? 'Deleting…' : 'Delete downloads' }}</button>
    </div>
  </AppDialog>
</template>
