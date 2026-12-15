<script setup lang="ts">
// The reader restores the requested page after its placeholders mount.
definePageMeta({ scrollToTop: false })
const route = useRoute()
const sourceSite = String(route.params.source), sourceNovelId = String(route.params.id)
const query = computed(() => ({ sourceSite, sourceNovelId, chapter: typeof route.query.chapter === 'string' ? route.query.chapter : undefined }))
const { data: stream, error, refresh } = await useLazyFetch<any>('/api/manga/stream', { query, deep: false })
const backTo = `/sources/${sourceSite}/books/${encodeURIComponent(sourceNovelId)}`
</script>
<template>
  <PageError v-if="error" :error="error" :back-to="backTo" @retry="refresh()" />
  <ChapteredMangaReader v-else-if="stream && (!stream.deferredChapters || !query.chapter || query.chapter === 'all' || query.chapter === stream.activeChapter)" :stream="stream" :back-to="backTo" />
  <LoadingSkeleton v-else variant="media" label="Opening manga" />
</template>
