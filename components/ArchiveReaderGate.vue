<script setup lang="ts">
import { archiveWorkerReady } from '~/shared/utils/archive-worker'
const props = defineProps<{ pages: { imageUrl: string }[] }>()
const ready = ref(false)
const usesZip = computed(() => props.pages.some(page => page.imageUrl.includes('cloudZip=1')))
onMounted(async () => {
  await archiveWorkerReady()
  ready.value = true
})
</script>
<template><slot v-if="!usesZip || ready" /><LoadingSkeleton v-else variant="media" label="Opening archive" /></template>
