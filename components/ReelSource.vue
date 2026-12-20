<script setup lang="ts">
const route = useRoute()
const site = String(route.params.source)
const { save } = useBrowsePreferences()
const adult = useAdultVisibility()
const ready = ref(false)
const { data: sources, pending, refresh } = await useLazyFetch<any[]>('/api/sources')
const manifest = computed(() => sources.value?.find(item => item.id === site && item.mediaType === 'REELS'))
const hidden = computed(() => manifest.value?.contentRating === 'ADULT' && !adult.value)
onMounted(() => { ready.value = true })
watch([ready, manifest, hidden], () => {
  if (ready.value && manifest.value && !hidden.value) save({ last: site })
})
</script>
<template>
  <ReelViewer v-if="ready && manifest && !hidden" :key="site" :site="site" :name="manifest.name" />
  <main v-else class="grid min-h-[100dvh] place-content-center gap-4 bg-black p-5 text-center">
    <p v-if="!ready || pending" role="status" class="text-sm text-muted">Loading source…</p>
    <template v-else-if="hidden">
      <p>Adult sources are hidden.</p>
      <NuxtLink class="btn btn-primary" to="/settings">Display settings</NuxtLink>
    </template>
    <template v-else>
      <p>This source is unavailable.</p>
      <button class="btn btn-quiet" @click="refresh()">Retry</button>
    </template>
    <NuxtLink class="btn btn-quiet" to="/sources">All sources</NuxtLink>
  </main>
</template>
