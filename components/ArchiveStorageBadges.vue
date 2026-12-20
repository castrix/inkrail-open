<script setup lang="ts">
type Cloud = 'present' | 'missing' | 'different' | 'unknown' | 'not-configured'
const props = defineProps<{ files: { local?: boolean; cloud?: Cloud; offlineOnly: boolean }[] }>()
const local = computed(() => props.files.filter(f => f.local).length)
const cloud = computed(() => props.files.filter(f => f.cloud === 'present').length)
const offline = computed(() => props.files.filter(f => f.offlineOnly).length)
const unknown = computed(() => props.files.some(f => f.cloud === 'unknown'))
const differs = computed(() => props.files.some(f => f.cloud === 'different'))
const missing = computed(() => props.files.some(f => f.cloud === 'missing'))
</script>

<template>
  <div v-if="files.length" class="flex flex-wrap items-center gap-1 text-xs" aria-label="Storage status">
    <span v-if="local && (offline !== files.length || local !== files.length)" class="badge badge-muted"><ActionIcon name="device" class="mr-1 h-3 w-3" />{{ local === files.length ? 'On device' : 'Some on device' }}</span>
    <span v-if="cloud" class="badge badge-good" title="Cloudflare R2"><ActionIcon name="cloudCheck" class="mr-1 h-3 w-3" />{{ cloud < files.length ? 'Some backed up' : local ? 'Backed up' : 'Cloud only' }}</span>
    <span v-if="unknown" class="badge badge-muted">Cloud unverified</span>
    <span v-if="differs" class="badge badge-muted">Backup differs</span>
    <span v-if="!cloud && !unknown && !differs && missing && !offline" class="badge badge-muted">{{ local ? 'Not backed up' : 'Not found' }}</span>
    <span v-if="!local && !cloud && !missing" class="badge badge-muted">Not on device</span>
    <span v-if="offline" class="badge badge-muted !border-amber-300/30 !text-amber-200" title="Future backups skip these files"><ActionIcon name="device" class="mr-1 h-3 w-3" />{{ offline === files.length ? 'Offline only' : 'Some offline only' }}</span>
  </div>
</template>
