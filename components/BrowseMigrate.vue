<script setup lang="ts">
import type { BrowseItem } from '~/shared/utils/browse'
import { sourceOrder } from '~/shared/utils/tachiyomi'

const props = defineProps<{ query: string; sources: BrowseItem[] }>()
const { visibility } = useLibraryVisibility()
const cache = useState('library-pages-v2', () => ({}))
const library = ref('')
const search = ref(props.query)
const book = ref<any>()
const destination = ref<BrowseItem>()
const results = ref<any[]>([])
const target = ref<any>()
const pending = ref(false), saving = ref(false), problem = ref(''), saved = ref('')
let delay: ReturnType<typeof setTimeout> | undefined
let request: AbortController | undefined
const { data: shelves, error: shelfError, refresh: retryShelves } = useLazyFetch<any[]>('/api/libraries')
const { data, pending: listing, error, refresh } = useLazyFetch<any>('/api/library', {
  watch: [visibility],
  query: computed(() => ({ view: 'public', libraryId: library.value || undefined, q: search.value, stats: '0', summary: '0' }))
})
const books = computed<any[]>(() => (data.value?.items || []).filter((item: any) => item.sourceSite !== 'archive' && item.mediaType !== 'REELS'))
const alternatives = computed(() => props.sources.filter(s => !s.builtIn && s.id !== book.value?.sourceSite && s.mediaType === book.value?.mediaType).sort(sourceOrder))
const from = computed(() => book.value?.libraries?.find((l: any) => l.id === library.value) || book.value?.libraries?.[0])
function clear() {
  request?.abort()
  book.value = destination.value = target.value = undefined
  problem.value = saved.value = ''
  pending.value = false
}
watch(() => props.query, (q: string) => {
  clear()
  clearTimeout(delay)
  delay = setTimeout(() => { search.value = q }, 230)
})
watch([visibility, () => props.sources, library], clear)
onBeforeUnmount(() => { clearTimeout(delay); request?.abort() })
function back() {
  if (!destination.value) return clear()
  request?.abort()
  destination.value = undefined
  problem.value = ''
  pending.value = false
}
async function find(item: BrowseItem) {
  request?.abort()
  const active = request = new AbortController()
  pending.value = true
  results.value = []
  destination.value = item
  problem.value = ''
  try {
    const response: any = await $fetch('/api/sources/' + item.id + '/browse', {
      query: { query: book.value.titleOriginal, page: 1 }, signal: active.signal, retry: 0
    })
    if (!active.signal.aborted) results.value = response.results || []
  } catch { if (!active.signal.aborted) problem.value = 'This source did not respond.' }
  finally { if (!active.signal.aborted) pending.value = false }
}
async function copy() {
  if (!destination.value || !target.value || !from.value || saving.value) return
  saving.value = true
  problem.value = ''
  try {
    const outcome: any = await $fetch('/api/browse/migrate', { method: 'POST', body: {
      novelId: book.value.id, libraryId: from.value.id, sourceSite: destination.value.id, sourceNovelId: target.value.sourceNovelId
    } })
    saved.value = (book.value.mediaType === 'MANGA' ? '/manga/' : '/novels/') + outcome.slug
    target.value = undefined
    cache.value = {}
  } catch (e: any) { problem.value = e.data?.statusMessage || 'Could not copy this bookmark.' }
  finally { saving.value = false }
}
</script>
<template>
  <section class="browse-group">
    <div v-if="saved" class="browse-empty">
      <h2>Bookmark copied to {{ from?.name }}</h2>
      <p class="browse-note">The original title, progress and downloads are still available.</p>
      <NuxtLink class="browse-link" :to="saved">Open new title</NuxtLink>
      <button class="browse-link" @click="clear">Choose another</button>
    </div>
    <template v-else-if="!book">
      <h2 class="browse-heading">Copy a bookmark to another source</h2>
      <LoadingSkeleton v-if="!shelves && !shelfError" variant="strip" label="Loading libraries" class="browse-library" />
      <select v-else-if="shelves" v-model="library" aria-label="Original library" class="field browse-library">
        <option value="">All public libraries</option>
        <option v-for="s in shelves" :key="s.id" :value="s.id">{{ s.name }}{{ s.isPrivate ? ' · Private' : '' }}</option>
      </select>
      <button v-else class="browse-link" @click="retryShelves()">Reload libraries</button>
      <p class="browse-note">Choose a title, then a new source. Reading progress and downloaded files stay with the original.</p>
      <LoadingSkeleton v-if="listing" variant="rows" label="Loading bookmarks" :count="6" class="browse-skeleton browse-bookmarks" />
      <button v-else-if="error" class="browse-link" @click="refresh()">Retry bookmarks</button>
      <div v-else class="browse-rows">
        <button v-for="item in books" :key="item.id" class="browse-main w-full" @click="book = item">
          <BookCover class="h-[54px] w-10 shrink-0 rounded-md" :src="item.coverUrl" :title="item.titleOriginal" />
          <span class="browse-label"><strong>{{ item.titleTranslated || item.titleOriginal }}</strong>
            <span class="browse-detail">{{ sources.find(s => s.id === item.sourceSite)?.name || item.sourceSite }} · {{ item.libraries[0]?.name }}</span>
          </span>
        </button>
        <p v-if="!books.length" class="browse-note">No matching bookmarks in this library.</p>
      </div>
      <p v-if="data?.hasMore" class="browse-note">Showing recent matches. Use search above to find a specific title.</p>
    </template>
    <template v-else>
      <button class="browse-link" @click="back"><ActionIcon name="back" /> {{ destination ? 'Choose another source' : 'Choose another title' }}</button>
      <h2 class="browse-heading">{{ book.titleOriginal }}</h2>
      <template v-if="!destination">
        <p class="browse-note">Select a source to search for this title.</p>
        <button v-for="item in alternatives" :key="item.id" class="browse-main w-full" @click="find(item)">
          <BrowseSymbol :item="item" /><BrowseLabel :item="item" />
        </button>
        <p v-if="!alternatives.length" class="browse-note">No other sources match this format and your filters. <NuxtLink class="browse-link" to="/extensions">Find extensions</NuxtLink></p>
      </template>
      <LoadingSkeleton v-else-if="pending" variant="rows" :count="5" label="Searching new source" class="browse-skeleton" />
      <p v-else-if="problem && !target" class="browse-note">{{ problem }} <button class="browse-link" @click="find(destination)">Retry</button></p>
      <template v-else>
        <p class="browse-note">{{ destination.name }} · {{ destination.repoBadge }} · {{ results.length }} matches</p>
        <button v-for="row in results" :key="row.sourceNovelId" class="browse-main w-full" @click="target = row">
          <BookCover class="h-[54px] w-10 shrink-0 rounded-md" :src="row.coverUrl && '/api/sources/' + destination.id + '/cover/' + encodeURIComponent(row.sourceNovelId)" :title="row.titleOriginal" />
          <span class="browse-label"><strong>{{ row.titleOriginal }}</strong><span class="browse-detail">{{ row.author }}</span></span>
        </button>
      </template>
      <AppDialog v-if="target && destination" class="browse-dialog" title="Copy bookmark?" @close="!saving && (target = undefined)">
        <strong>{{ target.titleOriginal }}</strong>
        <p class="browse-note">Add this version from {{ destination.name }} · {{ destination.repository }} to {{ from?.name }} and keep the original.</p>
        <div class="dialog-actions"><button class="browse-link" :disabled="saving" @click="target = undefined">Cancel</button>
          <button class="btn btn-primary" :disabled="saving || !from" @click="copy">{{ saving ? 'Copying…' : 'Copy bookmark' }}</button>
        </div>
        <p v-if="problem" class="browse-note" role="alert">{{ problem }}</p>
      </AppDialog>
    </template>
  </section>
</template>
