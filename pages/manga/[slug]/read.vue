<script setup lang="ts">
const route = useRoute()
const query = computed(() => ({ chapter: typeof route.query.chapter === 'string' ? route.query.chapter : undefined }))
const { data: stream, error, refresh } = await useLazyFetch<any>(() => `/api/manga/reader/${route.params.slug}`, { query })
</script>

<template>
  <PageError v-if="error" :error="error" :back-to="`/manga/${route.params.slug}`" @retry="refresh()" />
  <ChapteredMangaReader v-else-if="stream && (!stream.deferredChapters || !query.chapter || query.chapter === 'all' || query.chapter === stream.activeChapter)" :stream="stream" :back-to="`/manga/${route.params.slug}`" />
  <LoadingSkeleton v-else variant="media" label="Opening manga" />
</template>
