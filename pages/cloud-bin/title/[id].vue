<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'
import type { r2BinIndex } from '~/server/services/r2-bin-catalog'
import { cloudBinApi, cloudCount, cloudFileKind, cloudFileUrl, cloudFormat, cloudGallerySize, cloudReadAction, cloudReadPath, cloudUnavailable, type CloudScope } from '~/shared/utils/cloud-bin'
import { pageScroller, pageScrollTop } from '~/shared/utils/page-scroll'

definePageMeta({ key: route => route.path })
type Catalog = NonNullable<Awaited<ReturnType<typeof r2BinIndex>>>
type Selection = CloudScope & { count: number; revision?: string; deleteAt?: number }
const route = useRoute()
const router = useRouter()
const navigation = useCloudBinNavigation()
const positions = useCloudBinPositions()
const id = String(route.params.id)
const endpoint = cloudBinApi + '/catalog/' + encodeURIComponent(id)
const offset = ref(Math.min(60, Math.max(0, Math.floor(Number(route.query.part)) - 1 || 0)) * cloudGallerySize)
const { data, status, error, refresh } = useFetch<Catalog>(endpoint, {
  server: false, query: { offset, gallery: '1' }, dedupe: 'cancel', retry: 0
})
const selected = ref<Selection | null>(null)
const submitting = ref(false)
const message = ref('')
const busy = computed(() => submitting.value || status.value === 'pending')
const cover = computed(() => data.value?.coverId ? cloudFileUrl(data.value.coverId) : null)
const firstKind = computed(() => data.value?.chapters[0]?.kind || cloudFileKind(data.value?.items[0]?.name || ''))
useHead(() => ({
  title: (data.value?.title || 'Title') + ' — Cloud Bin — Inkrail',
  meta: [{ name: 'referrer', content: 'no-referrer' }]
}))

const book = computed(() => {
  const d = data.value
  if (!d) return null
  return {
    sourceSite: 'cloud-bin', sourceNovelId: id, mediaType: d.mediaType, cdn: false,
    deferredChapters: d.chapters.length > 0,
    mangaChapters: d.chapters.map(ch => ({
      sourceChapterId: ch.id, titleOriginal: ch.label, sourcePageIds: [], saved: ch.count,
      cloudCount: ch.count, cloudKeep: ch.canKeep, cloudPurge: ch.canPurge,
      cloudCover: ch.kind === 'image' ? cloudFileUrl(ch.firstPageId) : ''
    })),
    pages: d.chapters.length ? [] : d.items.map(item => {
      const kind = cloudFileKind(item.name)
      return {
        id: item.id, sourcePageId: item.id, position: item.position, cloudLabel: item.label,
        cloudImage: kind === 'image', cloudMedia: kind, cloudKeep: item.canKeep, cloudPurge: item.canPurge
      }
    })
  }
})
const reading = computed(() => {
  const current = data.value
  const saved = positions.value[id]
  const chapter = current?.chapters.find(ch => ch.id === saved?.chapter)
  if (saved && chapter) {
    return {
      href: cloudReadPath(id, chapter.id, saved.id), icon: cloudReadAction(chapter.kind).icon,
      label: 'Continue · ' + chapter.label + (chapter.count > 1 ? ' · Page ' + saved.page : '')
    }
  }
  const page = saved && !current?.chapters.length && current?.items.find(item => item.id === saved.id)
  if (page) return { href: cloudReadPath(id, undefined, page.id), label: 'Continue · ' + page.label, icon: cloudReadAction(cloudFileKind(page.name)).icon }
  const first = current?.chapters[0]
  return { href: cloudReadPath(id, first?.id), ...cloudReadAction(firstKind.value) }
})

let checked = Date.now()
let restore = 0
onMounted(() => {
  if (navigation.value.title === route.fullPath) restore = navigation.value.titleScroll
  navigation.value.titleScroll = 0
})
onBeforeRouteLeave(to => {
  if (to.path === '/cloud-bin/read') {
    navigation.value.title = route.fullPath
    navigation.value.titleScroll = pageScrollTop()
  }
})
function page(next: number) {
  offset.value = next
  void router.replace({ path: route.path, query: { part: next ? String(1 + next / cloudGallerySize) : undefined } })
  document.getElementById('cloud-index')?.scrollIntoView({ block: 'start' })
}
watch(data, async current => {
  if (!current || current.offset !== offset.value) return
  checked = Date.now()
  if (offset.value && !current.items.length) {
    return page(Math.floor(Math.max(0, current.total - 1) / cloudGallerySize) * cloudGallerySize)
  }
  if (restore) {
    const top = restore
    restore = 0
    await nextTick()
    requestAnimationFrame(() => pageScroller().scrollTo({ top, behavior: 'instant' }))
  }
})
async function updateIndex() {
  await refresh()
  if ([404,410].includes(error.value?.statusCode || 0) && route.path.startsWith('/cloud-bin/title/')) {
    navigation.value.notice = message.value || 'This title has left Cloud Bin.'
    delete positions.value[id]
    await navigateTo(navigation.value.catalog, { replace: true })
  }
}
useVisiblePolling(() => {
  if (busy.value || selected.value || error.value) return
  if (data.value?.deleting || Date.now() - checked >= 30000) return updateIndex()
}, 4000)

function choose(scope: CloudScope) {
  const current = data.value
  if (!current || busy.value) return
  message.value = ''
  if (scope.whole) {
    if (!current.canPurgeIndex || !current.indexRevision) return
    selected.value = { ...scope, label: current.title, count: current.count, revision: current.indexRevision }
  } else if (scope.chapter) {
    const chapter = current.chapters.find(ch => ch.id === scope.id)
    if (!chapter?.revision || !(scope.action === 'keep' ? chapter.canKeep : chapter.canPurge)) return
    selected.value = { ...scope, count: chapter.count, revision: chapter.revision }
  } else {
    const item = current.items.find(item => item.id === scope.id)
    if (!item || !(scope.action === 'keep' ? item.canKeep : item.canPurge)) return
    selected.value = { ...scope, count: 1, deleteAt: item.deleteAt }
  }
}
async function apply() {
  const scope = selected.value
  if (!scope || busy.value) return
  submitting.value = true
  const { action, revision } = scope
  const purge = action === 'purge'
  try {
    const url = scope.whole ? endpoint + '/index-action' : scope.chapter ? endpoint + '/chapter-action'
      : cloudBinApi + (purge ? '/purge' : '')
    const body = scope.whole ? { action, revision } : scope.chapter ? { action, revision, chapter: scope.id }
      : { id: scope.id, deleteAt: scope.deleteAt }
    const result = await $fetch(url, { method: 'POST', body, retry: 0 }) as { kept?: boolean; queued?: boolean }
    if (purge ? !result.queued : !result.kept) throw Error('Unconfirmed')
    message.value = purge ? 'Cloud deletion was queued.' : 'Cloud deletion was cancelled. Local files stay deleted.'
  } catch (cause) {
    const status = (cause as { statusCode?: number }).statusCode
    message.value = status === 409 ? 'This selection changed. Review the updated files before trying again.'
      : 'Could not confirm the change. Check Cloud Bin before retrying.'
  } finally {
    selected.value = null
    await updateIndex()
    submitting.value = false
  }
}
</script>

<template>
  <div class="title-index bin-title mx-auto max-w-7xl px-3 py-3 sm:px-5 md:py-8">
    <nav class="trail" aria-label="Breadcrumb">
      <NuxtLink :to="navigation.library">Library</NuxtLink>
      <span aria-hidden="true">/</span>
      <NuxtLink :to="navigation.catalog">Cloud Bin</NuxtLink>
      <span v-if="data" aria-hidden="true">/</span>
      <span v-if="data" class="truncate" aria-current="page">{{ data.title }}</span>
    </nav>
    <TitleNotice v-model="message" />
    <CloudBinState v-if="error" :status="error.statusCode" :back="navigation.catalog" @retry="refresh()" />
    <LoadingSkeleton v-else-if="!data || !book" variant="title" label="Opening Cloud Bin title" />
    <template v-else>
      <TitleOverview class="bin-overview" :title="data.title" :cover="cover">
        <template #metadata>
          <p class="text-gold">{{ cloudFormat(data.mediaType, firstKind) }}<span v-if="data.author" class="text-muted"> · {{ data.author }}</span></p>
          <p class="file-count"><ActionIcon name="cloud" /> {{ cloudCount(data.count, 'file') }} in R2</p>
          <p v-if="data.unavailable" class="text-xs text-muted">{{ cloudUnavailable(data.unavailable) }}</p>
          <CloudBinSchedule :entry="data" />
        </template>
        <template v-if="data.canPurgeIndex" #actions>
          <button class="btn btn-quiet keep" :disabled="busy" aria-haspopup="dialog" :aria-label="data.count === 1 ? 'Keep in R2' : 'Keep all in R2'" @click="choose({ id, label: data.title, action: 'keep', whole: true })">
            <ActionIcon name="restore" /> {{ data.count === 1 ? 'Keep in R2' : 'Keep all' }}
          </button>
          <button class="btn btn-quiet remove" :disabled="busy" aria-haspopup="dialog" :aria-label="data.count === 1 ? 'Delete now' : 'Delete all now'" @click="choose({ id, label: data.title, action: 'purge', whole: true })">
            <ActionIcon name="remove" /> {{ data.count === 1 ? 'Delete now' : 'Delete all' }}
          </button>
        </template>
        <template #primary>
          <NuxtLink :to="reading.href" class="btn btn-primary" no-prefetch>
            <ActionIcon :name="reading.icon" /><span class="truncate">{{ reading.label }}</span>
          </NuxtLink>
        </template>
      </TitleOverview>
      <div id="cloud-index">
        <MangaDirectory v-if="book.mangaChapters.length || book.pages.length" :key="data.offset" :book="book" :cloud="{ titleId: id }"
          reader-path="/cloud-bin/read" :show-previews="true" :downloaded="book.pages.length" :busy="busy" :complete="true"
          :preparing="false" preparing-id="" :locked="false" :is-torrent="false" @cloud-action="choose" />
        <nav v-if="!data.chapters.length && (offset || data.total > cloudGallerySize)" class="flex flex-wrap items-center justify-center gap-3 py-4" aria-label="Cloud Bin files">
          <button class="btn btn-quiet" :disabled="busy || !offset" @click="page(Math.max(0,offset-cloudGallerySize))"><ActionIcon name="back" /> Previous</button>
          <span class="text-xs text-muted">{{ data.offset + 1 }}–{{ data.offset + data.items.length }} of {{ data.total }}</span>
          <button class="btn btn-quiet" :disabled="busy || offset + cloudGallerySize >= data.total" @click="page(offset+cloudGallerySize)">Next <ActionIcon name="next" /></button>
        </nav>
      </div>
    </template>
    <CloudBinConfirm v-if="selected" :selection="selected" :busy="submitting" @close="selected = null" @confirm="apply" />
  </div>
</template>

<style scoped>
.trail { display:flex; align-items:center; gap:9px; font-size:.83rem; color:var(--muted); margin-bottom:8px; }
.trail a { display:flex; align-items:center; min-height:44px; flex:none; color:var(--accent); }
.file-count { display:flex; align-items:center; gap:6px; font-variant-numeric:tabular-nums; }
.file-count svg { color:#aedbfc; font-size:16px; }
.bin-title .keep { color:#9cddcc; }
.bin-title .remove { color:#ffaba8; }
.btn-primary { max-width:100%; }
@media(max-width:639px) {
  .trail { margin-top:-7px; margin-bottom:5px; font-size:.78rem; }
}
</style>
