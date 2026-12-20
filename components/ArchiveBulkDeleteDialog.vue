<script setup lang="ts">
const props = defineProps<{ novelId: string }>()
const emit = defineEmits<{ close: []; removed: [remaining: number, message: string] }>()
type Plan = { title: string; revision: string; items: number; files: number }
const { data: plan, error } = useFetch<Plan>('/api/archives/download-file', { query: { novelId: props.novelId, bulk: 1 } })
const busy = ref(false), issue = ref('')
async function remove() {
  const revision = plan.value?.revision
  if (!revision || busy.value) return
  busy.value = true
  issue.value = ''
  try {
    const result: { remaining: number; cleanupFailed: number } = await $fetch('/api/archives/download-file', {
      method: 'DELETE', retry: 0, body: { novelId: props.novelId, revision }
    })
    emit('removed', result.remaining, result.cleanupFailed ? 'Removed from the library; some files could not be cleared from this PC.' : 'Downloads deleted from this PC.')
  } catch (e: any) { issue.value = e.data?.statusMessage || 'Could not delete this collection’s downloads.' }
  finally { busy.value = false }
}
</script>

<template>
  <AppDialog title="Delete all downloads?" @close="!busy && emit('close')">
    <p v-if="error || issue" role="alert" class="mb-3 text-sm text-red-300">{{ issue || error?.statusMessage || 'Could not check the downloads.' }}</p>
    <template v-if="plan">
      <p class="mb-2 break-words text-sm font-medium">{{ plan.title }}</p>
      <p class="mb-3 text-sm">Remove {{ plan.items }} {{ plan.items === 1 ? 'item' : 'items' }} ({{ plan.files }} {{ plan.files === 1 ? 'download' : 'downloads' }}) from this PC? This removes the empty title from your Library. Matching R2 backups go to Cloud Bin for three days.</p>
    </template>
    <p v-else-if="!error" role="status" class="mb-3 text-sm text-muted">Checking downloads…</p>
    <div class="flex flex-wrap justify-end gap-2">
      <button type="button" class="btn btn-quiet" :disabled="busy" @click="emit('close')">Cancel</button>
      <button type="button" class="btn btn-danger" :disabled="busy || !plan" @click="remove">{{ busy ? 'Deleting…' : 'Delete all downloads' }}</button>
    </div>
  </AppDialog>
</template>
