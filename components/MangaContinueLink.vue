<script setup lang="ts">
import { mangaPositionKey, type MangaPosition } from '~/shared/utils/manga-position'
import type { MangaChapterReference } from '~/shared/scraper/types'
const props = defineProps<{ source: string; book: string; path: string; chapters?: MangaChapterReference[]; label: string; threadPages?: { sourcePageId:string; position:number }[] }>()
const saved = ref<MangaPosition | null>(null)
onMounted(() => {
  watch(() => [props.source, props.book, props.threadPages], () => {
    try {
      const key = mangaPositionKey(props.source, props.book)
      saved.value = JSON.parse(localStorage.getItem(key) || 'null')
      if (props.threadPages && saved.value) {
        // Page numbers can change after a removal, including on another device.
        const page = props.threadPages.find(row => row.sourcePageId === saved.value?.sourcePageId)
        if (!page) {
          saved.value = null
          localStorage.removeItem(key)
        } else if (page.position !== saved.value.position) {
          saved.value.position = page.position
          localStorage.setItem(key, JSON.stringify(saved.value))
        }
      }
    }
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
