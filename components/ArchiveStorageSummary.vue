<script setup lang="ts">
const props = defineProps<{ novelId: string }>()
type Row = { local?: boolean; cloud?: 'present' | 'missing' | 'different' | 'unknown' | 'not-configured'; offlineOnly: boolean }
const { data, status } = useLazyFetch<{ downloads: Row[] }>('/api/archives/download-file', {
  key: 'archive-storage-status-' + props.novelId,
  query: { novelId: props.novelId, storage: 1 },
  server: false
})
</script>

<template>
  <ArchiveStorageBadges v-if="data?.downloads?.length" :files="data.downloads" />
  <span v-else-if="status === 'error'" class="text-xs text-muted">Storage unverified</span>
  <span v-else-if="status === 'idle' || status === 'pending'" role="status" class="text-xs text-muted">Checking storage…</span>
</template>
