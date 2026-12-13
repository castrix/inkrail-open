<script setup lang="ts">
import { mangaPositionKey, type MangaPosition } from '~/shared/utils/manga-position'
import type { MangaChapterReference } from '~/shared/scraper/types'
const props = defineProps<{ source: string; book: string; path: string; chapters?: MangaChapterReference[]; label: string }>()
const saved = ref<MangaPosition | null>(null)
onMounted(() => {
  watch(() => [props.source, props.book], () => {
    try { saved.value = JSON.parse(localStorage.getItem(mangaPositionKey(props.source, props.book)) || 'null') }
    catch { saved.value = null }
  }, { immediate: true })
})
const chapter = computed(() => props.chapters?.find(ch => ch.sourceChapterId === saved.value?.chapterId || ch.sourcePageIds.includes(saved.value?.sourcePageId || '')))
const destination = computed(() => ({ path: props.path, query: saved.value
  ? { chapter: chapter.value?.sourceChapterId, page: saved.value.position, pageId: saved.value.sourcePageId }
  : { chapter: props.chapters?.[0]?.sourceChapterId } }))
const position = computed(() => chapter.value && saved.value
  ? chapter.value.titleOriginal + ' · Page ' + (chapter.value.sourcePageIds.indexOf(saved.value.sourcePageId) + 1 || saved.value.position)
  : 'Page ' + saved.value?.position)
</script>
<template><NuxtLink :to="destination" class="btn btn-primary"><ActionIcon name="book" /> {{ saved ? 'Continue · ' + position : label }}</NuxtLink></template>
