<script setup lang="ts">
const props = defineProps<{ novelId: string; removeVideo?: { id: string; sourcePageId: string } }>()
const emit = defineEmits<{ close: []; removed: [remaining: number, message: string]; policyChanged: [] }>()
type File = { pageId: string; sourcePageId: string; count: number; packed: boolean; kind?: string; label: string; offlineOnly: boolean; canKeepOffline: boolean;
  local?: boolean; cloud?: 'present' | 'missing' | 'different' | 'unknown' | 'not-configured'; manageable?: boolean }
type DownloadList = { downloads: File[]; total: number }
const { data, error, refresh } = useFetch<DownloadList>('/api/archives/download-file', {
  query: { novelId: props.novelId, ...(props.removeVideo ? {} : { storage: 1 }) }
})
const selected = shallowRef<{ file: File; total: number; method: 'DELETE' | 'PATCH' }>()
const issue = ref(''), busy = ref(false)
watch(data, (value: DownloadList | null | undefined) => {
  if (!props.removeVideo || !value) return
  const [file] = value.downloads
  if (value.total === 1 && value.downloads.length === 1 && file?.count === 1
    && file.pageId === props.removeVideo.id && file.sourcePageId === props.removeVideo.sourcePageId
    && (file.kind === 'video' || file.packed)) choose(file, 'DELETE')
}, { immediate: true })
function choose(file: File, method: 'DELETE' | 'PATCH') {
  if (!data.value || file.manageable === false) return
  issue.value = ''
  selected.value = { file: {...file}, total: data.value.total, method }
}
async function apply() {
  if (busy.value || !selected.value) return
  busy.value = true; issue.value = ''
  const { file, total, method } = selected.value
  try {
    const result: any = await $fetch('/api/archives/download-file', { method, retry: 0, body: {
      novelId: props.novelId, pageId: file.pageId, sourcePageId: file.sourcePageId, expectedItems: file.count, expectedTotal: total,
      ...(method === 'PATCH' ? { offlineOnly: !file.offlineOnly } : {})
    } })
    selected.value = undefined
    if (method === 'DELETE') emit('removed', result.remaining, result.cleanupFailed ? 'Removed from the library; some files could not be cleared from this PC.' : 'Download deleted from this PC.')
    else {
      emit('policyChanged')
      await refresh()
    }
  } catch (e: any) { issue.value = e.data?.statusMessage || 'Could not update this download.' }
  finally { busy.value = false }
}
</script>
<template>
  <AppDialog :title="removeVideo ? 'Delete video download?' : selected ? (selected.method === 'DELETE' ? 'Delete download?' : selected.file.offlineOnly ? 'Include in backup?' : 'Keep offline only?') : 'Storage'" @close="!busy && emit('close')">
    <p v-if="issue" class="mb-3 text-sm text-red-300" role="alert">{{ issue }}</p>
    <template v-if="selected">
      <p class="mb-3 break-words">{{ selected.file.label }}<span v-if="selected.file.packed"> ({{ selected.file.count }} items)</span></p>
      <p v-if="selected.method === 'DELETE'" class="text-sm text-muted">Delete this {{ selected.file.packed ? 'entire package, including all its items,' : 'download' }} from this PC? {{ selected.file.count === selected.total ? 'The empty title will be removed from your Library.' : 'Other files stay in your Library.' }} Any matching Cloudflare R2 backup will be deleted after three days unless you download it again.</p>
      <p v-else-if="selected.file.offlineOnly" class="text-sm text-muted">Future backups may upload this {{ selected.file.packed ? 'entire package' : 'video' }} again.</p>
      <p v-else class="text-sm text-muted">Future backups will skip {{ selected.file.packed ? 'the entire package, including images and videos. Individual items in a package cannot be excluded separately.' : 'this video.' }} It stays on this PC. Existing cloud copies are not deleted. An upload already underway may finish.</p>
      <div class="mt-4 flex flex-wrap justify-end gap-2">
        <button type="button" class="btn btn-quiet" :disabled="busy" @click="removeVideo ? emit('close') : selected = undefined">Cancel</button>
        <button type="button" class="btn" :class="selected.method === 'DELETE' ? 'btn-danger' : 'btn-primary'" :disabled="busy" @click="apply">{{ busy ? 'Saving…' : selected.method === 'DELETE' ? 'Delete download' : selected.file.offlineOnly ? 'Include in backup' : 'Keep offline only' }}</button>
      </div>
    </template>
    <p v-else-if="error" class="text-sm text-muted" role="alert">{{ error.statusMessage || 'Could not load downloads.' }}</p>
    <p v-else-if="!data" role="status" class="text-sm text-muted">Loading downloads…</p>
    <p v-else-if="removeVideo" class="text-sm text-muted" role="alert">This video download changed. Refresh the index and try again.</p>
    <p v-else-if="!data.downloads.length" class="text-sm text-muted">No local downloads to manage.</p>
    <ul v-else class="space-y-3">
      <li v-for="file in data.downloads" :key="file.pageId" class="rounded-lg border border-white/10 p-3">
        <p class="break-words">{{ file.label }}<span v-if="file.packed"> ({{ file.count }} items)</span></p>
        <ArchiveStorageBadges :files="[file]" class="mt-1" />
        <div v-if="file.manageable" class="mt-2 flex flex-wrap gap-2">
          <button v-if="file.canKeepOffline" type="button" class="btn btn-quiet" @click="choose(file, 'PATCH')">{{ file.offlineOnly ? 'Include in backup' : 'Keep offline only' }}</button>
          <button type="button" class="btn btn-quiet text-[#ffafa7]" @click="choose(file, 'DELETE')"><ActionIcon name="trash" /> Delete download</button>
        </div>
      </li>
    </ul>
  </AppDialog>
</template>
