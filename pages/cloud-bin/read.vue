<script setup lang="ts">
import { computed } from 'vue'
import { cloudFileKind, cloudFileUrl, cloudTitlePath } from '~/shared/utils/cloud-bin'
import { readerMedia } from '~/shared/utils/reader-media'

definePageMeta({ key: route => route.fullPath })
const route = useRoute()
const navigation = useCloudBinNavigation()
const str = (value: unknown) => typeof value === 'string' && value ? value : undefined
const titleId = str(route.query.titleId)
const requested = str(route.query.id) || str(route.query.pageId)
const query = { titleId, id: requested, chapter: str(route.query.chapter) }
const { data, error, refresh } = useFetch('/api/settings/cloud/r2-recently-deleted/manifest', {
  server: false, query, retry: 0
})
useHead(() => ({
  title: (data.value?.title || 'Reader') + ' — Cloud Bin — Inkrail',
  meta: [{ name: 'referrer', content: 'no-referrer' }]
}))

const back = computed(() => {
  if (route.query.from === 'backup') return '/cloud-backup?provider=r2'
  const key = data.value?.titleId || titleId
  if (!key) return navigation.value.catalog
  const path = cloudTitlePath(key)
  return navigation.value.title.split('?')[0] === path ? navigation.value.title : path
})
const selected = computed(() => {
  const items = data.value?.items || []
  return items.find(item => item.id === requested) || items.find(item => item.position === Number(route.query.page))
    || items[Number(route.query.offset)] || items[0]
})
const kind = computed(() => cloudFileKind(selected.value?.name || ''))
const pages = computed(() => (data.value?.items || []).flatMap(item => {
  const media = readerMedia(item.name)
  if (!media) return []
  return [{
    sourcePageId: item.id, position: item.position, imageUrl: cloudFileUrl(item.id),
    mediaType: media.mediaType, fileName: item.name
  }]
}))
const chapters = computed(() => (data.value?.chapters || []).map((ch, index) => ({
  sourceChapterId: ch.id, titleOriginal: ch.label, position: index + 1,
  sourcePageIds: ch.id === data.value?.activeChapter ? pages.value.map(page => page.sourcePageId) : []
})))
</script>

<template>
  <div v-if="error || !data || !selected" class="bin-opening">
    <NuxtLink v-if="error?.statusCode !== 410" :to="back" class="btn btn-quiet"><ActionIcon name="back" /> Back</NuxtLink>
    <CloudBinState v-if="error || data" :status="error?.statusCode || (data ? 404 : 500)" :back="navigation.catalog" @retry="refresh()" />
    <LoadingSkeleton v-else variant="media" label="Opening Cloud Bin reader" />
  </div>
  <CloudBinDocument v-else-if="kind === 'text' || kind === 'file'" :manifest="data" :file="selected" :back-to="back" />
  <div v-else>
    <h1 class="sr-only">{{ data.title }}</h1>
    <MangaReader :key="data.titleId + ':' + (data.activeChapter || '')" :title="data.title" :pages="pages" :back-to="back"
      :book-id="data.titleId" source-site="cloud-bin" :chapters="chapters" :initial-chapter="data.activeChapter" :initial-page-id="selected.id"
      :deferred-chapters="!!data.activeChapter" />
  </div>
</template>

<style scoped>
.bin-opening { min-height:100dvh; padding:max(12px, env(safe-area-inset-top)) 16px 20px; }
.bin-opening [data-skeleton] { margin:2rem auto; max-width:48rem; min-height:65dvh; }
</style>
