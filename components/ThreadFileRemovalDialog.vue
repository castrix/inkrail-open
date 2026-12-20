<script setup lang="ts">
import type { SavedThreadPage } from '~/shared/utils/thread-archive'
import { readerMedia } from '~/shared/utils/reader-media'

const props = defineProps<{
  page: SavedThreadPage; pages: SavedThreadPage[]; title: string; novelId: string; shelf?: string
}>()
const emit = defineEmits<{ close: []; removed: [remaining: number, text: string] }>()
// Snapshot the scope the owner confirms. A refresh must never enlarge it.
const { page, pages, novelId } = props
const packed = page.post.packed
const count = packed ? pages.filter(row => row.post?.file === page.post.file).length : 1
const kind = readerMedia(page.sourcePageId)?.mediaType
const label = kind === 'video' ? 'Video' : kind === 'audio' ? 'Audio' : 'Photo'
const target = packed ? 'archive' : label.toLowerCase()
const busy = ref(false), issue = ref(''), cleaned = ref<number>()
function close() {
  if (busy.value) return
  if (cleaned.value !== undefined) emit('removed', cleaned.value, 'Removed from the library.')
  else emit('close')
}
async function remove() {
  if (busy.value || cleaned.value !== undefined) return
  busy.value = true
  issue.value = ''
  try {
    const result = await $fetch('/api/archives/thread-file', {
      method: 'DELETE', retry: 0,
      body: { novelId, pageId: page.id, sourcePageId: page.sourcePageId, expectedItems: count, expectedTotal: pages.length }
    })
    if (result.cleanupFailed) {
      cleaned.value = result.remaining
      issue.value = 'Removed from the library. Some files could not be cleared from this PC.'
    } else emit('removed', result.remaining, packed ? 'Archive deleted.' : label + ' deleted.')
  } catch (error: any) {
    issue.value = error.data?.statusMessage || 'Couldn’t delete this file. Try again.'
  } finally { busy.value = false }
}
</script>

<template>
  <AppDialog :title="cleaned !== undefined ? 'Download removed' : 'Delete ' + target + '?'" @close="close">
    <div class="file-summary">
      <span class="file-symbol"><ActionIcon :name="packed ? 'folder' : kind === 'video' ? 'play' : kind === 'audio' ? 'audio' : 'book'" /></span>
      <div class="min-w-0">
        <p class="truncate text-sm font-semibold">{{ title }}</p>
        <p class="text-xs text-muted">Post #{{ page.post.number || page.post.post }} · {{ label }} {{ page.position }}</p>
      </div>
    </div>
    <div v-if="cleaned === undefined" class="space-y-2 text-sm">
      <p v-if="packed">This will permanently delete the <strong>entire archive</strong> from this PC, including {{ count === 1 ? 'this item' : 'all ' + count + ' items' }} in this thread.</p>
      <p v-else>This will permanently delete this {{ target }} from this PC.</p>
      <p v-if="count === pages.length">This is the last download. The thread will also leave {{ shelf || 'your library' }}.</p>
      <p class="text-muted">The original post will stay on the forum. Any matching Cloudflare R2 backup will be deleted after three days unless you download it again.</p>
    </div>
    <p v-if="issue" role="alert" class="mt-3 text-sm text-red-300">{{ issue }}</p>
    <div class="mt-5 flex flex-wrap justify-end gap-2">
      <button type="button" class="btn btn-quiet" :disabled="busy" @click="close">{{ cleaned === undefined ? 'Cancel' : 'Done' }}</button>
      <button v-if="cleaned === undefined" type="button" class="btn btn-danger" :disabled="busy" @click="remove">
        <ActionIcon name="trash" /> {{ busy ? 'Deleting…' : 'Delete ' + target }}
      </button>
    </div>
  </AppDialog>
</template>

<style scoped>
.file-summary { display:flex; gap:.7rem; align-items:center; padding:.65rem; margin-bottom:1rem; border-radius:14px; background:var(--accent-soft); }
.file-symbol { display:grid; place-items:center; flex:none; width:34px; height:34px; border-radius:10px; color:var(--accent); background:var(--panel); }
</style>
