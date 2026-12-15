<script setup lang="ts">
const props = defineProps<{ stream: any; backTo: string }>()
const route = useRoute()
const chapterId = computed(() => typeof route.query.chapter === 'string' && route.query.chapter !== 'all' ? route.query.chapter : undefined)
const chapters = computed(() => props.stream?.mangaChapters || [])
const chapter = computed(() => chapters.value.find((item: any) => item.sourceChapterId === chapterId.value))
</script>

<template>
  <p v-if="chapterId && !chapter" role="alert" class="p-6">Chapter unavailable. <NuxtLink :to="backTo">Back to title</NuxtLink></p>
  <ArchiveReaderGate v-else :pages="stream.pages">
    <MangaReader :key="stream.sourceSite + ':' + stream.sourceNovelId + ':' + (stream.activeChapter || '')" :title="stream.titleOriginal" :pages="stream.pages"
      :chapters="chapters" :deferred-chapters="stream.deferredChapters" :initial-chapter="stream.activeChapter || chapterId" :back-to="backTo" :default-mode="stream.defaultReaderMode || 'manga'"
      :source-site="stream.sourceSite" :book-id="stream.sourceNovelId" />
  </ArchiveReaderGate>
</template>
