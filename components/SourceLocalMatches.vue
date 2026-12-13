<script setup lang="ts">
const props = defineProps<{ source: string, term: string }>()
const { visibility } = useLibraryVisibility()
const { data, pending, error, refresh } = await useLazyFetch<any>('/api/search', {
  query: computed(() => ({ q:props.term, source:props.source, scope:'local' })), watch: [visibility]
})
</script>

<template>
  <section class="mt-4">
    <h2 class="font-semibold">From this source in your library</h2>
    <LoadingSkeleton v-if="pending" variant="book-list" :count="2" label="Searching your library" />
    <p v-else-if="error" role="alert">Could not search your library. <button class="text-gold" @click="refresh()">Retry</button></p>
    <div v-else-if="data?.local?.length" class="divide-y divide-white/10">
      <NuxtLink v-for="item in data.local" :key="item.id" class="flex min-h-12 items-center justify-between gap-3 py-2 text-sm"
        :to="(item.mediaType === 'MANGA' ? '/manga/' : '/novels/') + item.slug">
        {{ item.titleTranslated || item.titleOriginal }} <ActionIcon name="next" />
      </NuxtLink>
    </div>
    <p v-else class="text-sm text-muted">No matching titles in your library.</p>
    <NuxtLink class="mt-3 inline-flex min-h-11 items-center gap-2 text-sm text-gold"
      :to="{ path:'/search', query:{ q:term } }"><ActionIcon name="search" /> Search everywhere</NuxtLink>
  </section>
</template>
