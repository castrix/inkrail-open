<script setup lang="ts">
import { reelLink, reelTarget } from '~/shared/utils/reels'
import { sourceLanguage, sourceOrder } from '~/shared/utils/tachiyomi'
const sourceLabel = (s: any) => [s.name, s.repoBadge, s.bridge && sourceLanguage(s.language)].filter(Boolean).join(' · ')
const route = useRoute()
type GlobalState = { query: string, source: string }
const { data: installedSources, error: sourcesError, refresh: retrySources } = await useLazyFetch<any[]>('/api/sources')
const initialSource = typeof route.query.source === 'string' ? route.query.source : 'all'
const { state, clear: clearStored } = usePersistedSearchState<GlobalState>('global', { query: '', source: 'all' }, {
  ...(route.query.q ? { query: String(route.query.q) } : {}),
  ...(route.query.source || route.query.q ? { source: initialSource } : {})
})
const { query, source: sourceFilter } = toRefs(state)
watch(installedSources, (list: any[] | null | undefined) => {
  if (list && sourceFilter.value !== 'all' && !list.some(item => item.id === sourceFilter.value)) sourceFilter.value = 'all'
}, { immediate: true })
const submitted = ref(String(route.query.q || ''))
const includeAdult = useAdultVisibility()
const includePrivate = ref(false)
const { visibility } = useLibraryVisibility()

onMounted(() => { submitted.value = query.value.trim() })

// Following a link from a saved title must not enable adult online sources.
const requestQuery = computed(() => ({
  q: submitted.value, scope: 'local',
  includePrivate: includePrivate.value ? '1' : '0', source: sourceFilter.value
}))
const { data: localData, pending: localPending, error: localError, refresh: retryLocal } = await useLazyFetch<any>('/api/search', { query: requestQuery, watch: [visibility] })
const { groups: sourceGroups, pending: sourcePending, count: sourceResultCount, retry: retrySearch } =
  useSourceResults(installedSources, submitted, sourceFilter, includeAdult)

const queryInput = ref<HTMLInputElement>()
const available = computed(() => installedSources.value?.filter(source => source.capabilities?.includes('search') && (includeAdult.value || source.contentRating !== 'ADULT')).sort(sourceOrder) || [])
function chooseSource(id: string) {
  sourceFilter.value = id
  queryInput.value?.focus()
}
function search() {
  queryInput.value?.blur()
  if (!includeAdult.value && installedSources.value?.some((source: any) => source.id === sourceFilter.value && source.contentRating === 'ADULT')) sourceFilter.value = 'all'
  submitted.value = query.value.trim()
  navigateTo({ path: '/search', query: { q: submitted.value || undefined, ...(sourceFilter.value !== 'all' ? { source: sourceFilter.value } : {}) } }, { replace: true })
}
async function clearFilters() {
  clearStored()
  submitted.value = ''
  await navigateTo('/search', { replace: true })
}
function sourcePath(item: any) { return item.reel ? reelLink(item.sourceSite, reelTarget('clip', item.sourceNovelId)) : `/sources/${item.sourceSite}/books/${encodeURIComponent(item.sourceNovelId)}` }
function sourceCoverPath(item: any) { return item.reel && item.hasPoster ? '/api/sources/' + item.sourceSite + '/reels/media/' + encodeURIComponent(item.sourceNovelId) + '?quality=poster' : item.coverUrl ? `/api/sources/${item.sourceSite}/cover/${encodeURIComponent(item.sourceNovelId)}` : null }
function sourceBrowsePath(group: any) { return group.mediaType === 'REELS' ? { path: '/sources/' + group.id + '/explore', query: { q: submitted.value } } : { path: `/sources/${group.id}`, query: submitted.value ? { q: submitted.value } : {} } }

</script>

<template>
  <div class="global-search mx-auto max-w-7xl px-4 pb-28 pt-6 sm:px-5 md:pt-10">
    <header class="shelf-title"><h1>Search</h1></header>
    <form class="search-form" @submit.prevent="search">
      <div class="flex gap-2"><label class="search-box"><ActionIcon name="search" /><input ref="queryInput" v-model="query" enterkeyhint="search" aria-label="Titles, authors or tags" class="field" type="search" placeholder="Titles, authors or tags" /></label><button class="btn btn-primary">Search</button></div>
      <details class="mt-2"><summary class="flex w-fit cursor-pointer items-center text-sm font-medium text-gold"><ActionIcon name="filter" class="mr-2" />Search options <ActionIcon name="down" class="ml-2" /></summary>
        <div class="mt-2 grid gap-2 sm:grid-cols-2"><label class="text-sm">Source<select v-model="sourceFilter" class="field mt-1"><option value="all">All sources</option><option v-for="source in available" :key="source.id" :value="source.id">{{ sourceLabel(source) }}</option></select></label>
        <div><label class="flex items-center gap-3"><input v-model="includePrivate" type="checkbox" role="switch" />Include private libraries</label>
        <label class="flex items-center gap-3"><input v-model="includeAdult" type="checkbox" role="switch" @change="search" />Include adult sources</label></div></div>
      </details>
      <button v-if="submitted || query || sourceFilter !== 'all'" type="button" class="mt-2 text-sm text-gold" @click="clearFilters">Clear search</button>
    </form>
    <section v-if="!submitted" class="source-group">
      <h2>Search in</h2>
      <div class="source-list">
        <button type="button" class="source-item" :aria-pressed="sourceFilter === 'all'" @click="chooseSource('all')">
          <span class="source-symbol"><ActionIcon name="browse" /></span>
          <span class="flex-1 text-left">All sources</span><ActionIcon v-if="sourceFilter === 'all'" name="check" />
        </button>
        <p v-if="sourcesError && !installedSources" role="alert" class="p-3">Could not load sources. <button class="text-gold" @click="retrySources()">Retry</button></p>
        <LoadingSkeleton v-else-if="!installedSources" class="search-loading" label="Loading sources" />
        <button v-for="source in available" :key="source.id" type="button" class="source-item" :aria-pressed="sourceFilter === source.id" @click="chooseSource(source.id)">
          <span class="source-symbol" :class="{ restricted: source.contentRating === 'ADULT' }">{{ source.icon }}</span>
          <span class="flex-1 truncate text-left">{{ sourceLabel(source) }}</span>
          <span v-if="source.contentRating === 'ADULT'" class="badge badge-bad">18+</span>
          <ActionIcon v-if="sourceFilter === source.id" name="check" />
        </button>
      </div>
    </section>
    <template v-if="submitted">
      <section class="mt-8">
        <div class="mb-3 flex items-center justify-between gap-3"><div><p class="text-[10px] font-semibold uppercase tracking-[.16em] text-muted">On this device</p><h2 class="mt-1 font-serif text-2xl font-semibold">Your library</h2></div><span class="text-xs text-muted">{{ localPending ? '…' : localData?.local?.length || 0 }} found</span></div>
        <p v-if="localError" role="alert">Could not search your library. <button class="text-gold" @click="retryLocal()">Retry</button></p>
        <LoadingSkeleton v-else-if="localPending || !localData" :count="1" variant="book-list" label="Searching your library" class="local-rail" />
        <div v-else-if="localData?.local?.length" class="local-rail flex snap-x gap-3 overflow-x-auto pb-2">
          <NuxtLink v-for="item in localData.local" :key="item.id" :to="item.mediaType === 'REELS' ? '/reels/' + item.slug : item.mediaType === 'MANGA' ? `/manga/${item.slug}` : `/novels/${item.slug}`" class="surface flex w-[17rem] shrink-0 snap-start gap-3 rounded-xl p-2.5 sm:w-[20rem]"><BookCover :src="item.coverUrl" :title="item.titleOriginal" class="h-20 w-14 shrink-0 rounded-lg object-cover" /><div class="min-w-0 py-1"><span class="text-[9px] font-bold uppercase tracking-wide text-gold">{{ item.mediaType }}</span><h3 class="mt-1 line-clamp-2 font-serif text-sm font-semibold">{{ item.titleTranslated || item.titleOriginal }}</h3><p class="mt-1 truncate text-[11px] text-muted">{{ item.author || item.sourceSite }}</p></div></NuxtLink>
        </div>
        <p v-else class="local-rail surface flex items-center rounded-xl p-4 text-sm text-muted">No matching bookmark.</p>
      </section>

      <section class="mt-9">
        <div class="mb-4 flex items-end justify-between gap-3"><div><p class="text-[10px] font-semibold uppercase tracking-[.16em] text-muted">Live catalogs</p><h2 class="mt-1 font-serif text-2xl font-semibold">Sources</h2></div><span class="min-w-20 text-right text-xs text-muted">{{ sourceResultCount }} found</span></div>
        <p v-if="sourcesError" role="alert">Could not search sources. <button class="text-gold" @click="retrySources()">Retry</button></p>
        <div v-else-if="sourceGroups.length" class="space-y-6">
          <section v-for="group in sourceGroups" :key="group.id" class="overflow-hidden rounded-2xl border border-white/10 bg-white/[.02]">
            <header class="flex min-h-14 items-center gap-3 border-b border-white/[.08] px-3 py-2.5 sm:px-4">
              <span class="grid h-9 w-9 shrink-0 place-items-center rounded-lg font-serif font-bold" :class="group.contentRating === 'ADULT' ? 'bg-[#8f4349] text-white' : 'bg-gold text-ink'">{{ group.icon }}</span>
              <div class="min-w-0 flex-1"><div class="flex items-center gap-2"><h3 class="truncate font-semibold">{{ sourceLabel(group) }}</h3><span v-if="group.contentRating === 'ADULT'" class="rounded-full bg-[#8f4349]/25 px-1.5 py-0.5 text-[8px] font-bold text-[#ef9b9b]">18+</span></div><p class="text-[11px] text-muted">{{ group.items.length }} result{{ group.items.length === 1 ? '' : 's' }}</p></div>
              <NuxtLink :to="sourceBrowsePath(group)" class="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-lg border border-gold/25 px-3 text-xs font-semibold text-gold transition hover:bg-gold/10">Go to source <ActionIcon name="next" /></NuxtLink>
            </header>
            <p v-if="group.error" class="px-4 py-3 text-xs text-[#efa58b]">{{ group.error.message }} <button class="text-gold" @click="retrySearch">Retry</button></p>
            <div v-if="group.items.length" class="source-result-rail grid snap-x grid-flow-col grid-rows-3 gap-2 overflow-x-auto p-3 sm:p-4">
              <NuxtLink v-for="item in group.items" :key="`${item.sourceSite}-${item.sourceNovelId}`" :to="sourcePath(item)" class="surface flex min-h-[76px] snap-start gap-3 rounded-xl p-2.5 transition hover:border-gold/35">
                <BookCover :src="sourceCoverPath(item)" :title="item.titleOriginal" class="h-[60px] w-11 shrink-0 rounded-md object-cover" />
                <div class="min-w-0 py-0.5"><h4 class="line-clamp-2 font-serif text-sm font-semibold leading-snug">{{ item.titleOriginal }}</h4><p class="mt-1 truncate text-[10px] text-muted">{{ item.author || item.category || 'Unknown creator' }}</p></div>
              </NuxtLink>
            </div>
          </section>
        </div>
        <LoadingSkeleton v-if="!sourcesError && (sourcePending || !installedSources)" :key="sourceGroups.length" class="source-group-loading" variant="source-results" label="Searching live sources" />
        <p v-else-if="!sourcesError && !sourceGroups.length" class="surface rounded-xl p-4 text-sm text-muted">No sources found. Check your search options.</p>
      </section>
    </template>
  </div>
</template>

<style scoped>
.source-group-loading { margin-top:16px; }
.local-rail { min-height:124px; }
.local-rail > a { align-items:center; }
.search-loading { display:contents; }
.search-loading :deep(.sk-row) { height:62px; }
@media(min-width:640px) { .local-rail { min-height:114px; } }
.source-result-rail { grid-auto-columns: minmax(17rem, 21rem); scrollbar-width: thin; scrollbar-color: rgba(201,169,110,.5) transparent; }
@media (min-width: 640px) { .source-result-rail { grid-auto-columns: minmax(20rem, 24rem); } }
</style>
