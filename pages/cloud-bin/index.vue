<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'
import { cloudCount, cloudFileUrl, cloudFormat, cloudReadAction, cloudReadPath, cloudSorts, cloudTitlePath, cloudUnavailable, type CloudSort } from '~/shared/utils/cloud-bin'
import { pageScroller, pageScrollTop } from '~/shared/utils/page-scroll'

useHead({ title: 'Cloud Bin — Inkrail', meta: [{ name: 'referrer', content: 'no-referrer' }] })
const route = useRoute()
const router = useRouter()
const navigation = useCloudBinNavigation()
const limit = 24
const choices: Record<CloudSort, string> = {
  soonest: 'Earliest deletion', latest: 'Latest deletion', title: 'Title A–Z', files: 'Most files'
}
const layout = useCookie<'list' | 'grid'>('inkrail-cloud-bin-view', {
  default: () => 'list', maxAge: 365 * 24 * 3600, sameSite: 'lax'
})
const view = computed(() => layout.value === 'grid' ? 'grid' : 'list')
const query = ref(typeof route.query.q === 'string' ? route.query.q.slice(0,160) : '')
const search = ref(query.value.trim())
const sort = ref<CloudSort>(cloudSorts.find(s => s === route.query.sort) || 'soonest')
const page = ref(Math.min(5001, Math.max(1, Math.floor(Number(route.query.p)) || 1)))
const offset = computed(() => (page.value - 1) * limit)
const selected = ref('')
const info = ref(false)
const input = ref<HTMLInputElement>()
const { data, status, error, refresh } = useFetch('/api/settings/cloud/r2-recently-deleted/catalog', {
  server: false, retry: 0, dedupe: 'cancel',
  query: { offset, limit, q: search, sort }
})
const busy = computed(() => status.value === 'pending')
const item = computed(() => data.value?.items.find(entry => entry.id === selected.value))
const pageCount = computed(() => Math.max(1, Math.ceil((data.value?.total || 0) / limit)))
const browsing = computed(() => !!search.value || !!data.value?.total || !!query.value)
const notice = computed({ get: () => navigation.value.notice, set: (value: string) => { navigation.value.notice = value } })

watch(query, (value, _, cleanup) => {
  const timer = setTimeout(() => {
    if (search.value === value.trim()) return
    page.value = 1
    search.value = value.trim()
  }, value ? 240 : 0)
  cleanup(() => clearTimeout(timer))
})
watch(sort, () => { page.value = 1 })
watch([page, sort, search], () => {
  void router.replace({ path: '/cloud-bin', query: {
    q: search.value || undefined, sort: sort.value === 'soonest' ? undefined : sort.value,
    p: page.value > 1 ? String(page.value) : undefined
  } })
})
function go(next: number) {
  page.value = Math.max(1, Math.min(pageCount.value, next))
  pageScroller().scrollTo({ top: 0, behavior: 'instant' })
}
function clear() {
  query.value = ''
  input.value?.focus()
}

let checked = Date.now()
let restore = 0
onMounted(() => {
  if (navigation.value.catalog === route.fullPath) restore = navigation.value.catalogScroll
  navigation.value.catalogScroll = 0
})
onBeforeRouteLeave(to => {
  if (to.path.startsWith('/cloud-bin/')) {
    navigation.value.catalog = route.fullPath
    navigation.value.catalogScroll = pageScrollTop()
  }
})
watch(data, async value => {
  checked = Date.now()
  if (!value || value.offset !== offset.value) return
  if (page.value > pageCount.value) return go(pageCount.value)
  if (restore) {
    await nextTick()
    pageScroller().scrollTo({ top: restore, behavior: 'instant' })
    restore = 0
  }
})
useVisiblePolling(() => {
  if (busy.value || item.value || info.value || error.value) return
  if (data.value?.items.some(entry => entry.deleting) || Date.now() - checked >= 30000) return refresh()
}, 4000)
</script>

<template>
  <div class="collection-page bin-page mx-auto max-w-7xl px-5 pb-28 pt-5 md:pb-32 md:pt-8">
    <header class="shelf-title">
      <div class="bin-heading">
        <NuxtLink :to="navigation.library" class="back-link" aria-label="Back to Library" title="Back to Library"><ActionIcon name="back" /></NuxtLink>
        <h1>Cloud Bin</h1>
      </div>
      <div class="flex items-center gap-1">
        <div v-if="browsing" class="view-switch" role="group" aria-label="Cloud Bin layout">
          <button v-for="mode in (['list','grid'] as const)" :key="mode" type="button" :aria-pressed="view === mode"
            :aria-label="mode === 'list' ? 'List view' : 'Grid view'" @click="layout = mode"><ActionIcon :name="mode" /></button>
        </div>
        <button class="icon-button about" aria-haspopup="dialog" aria-label="About Cloud Bin" title="About Cloud Bin" @click="info = true"><ActionIcon name="info" /></button>
      </div>
    </header>
    <TitleNotice v-model="notice" />
    <template v-if="browsing && !error">
      <section class="bin-summary" aria-label="Cloud Bin summary">
        <ShelfIllustration scene="cloud" />
        <div>
          <strong v-if="data" role="status">{{ cloudCount(data.total, 'title') }} · {{ cloudCount(data.files, 'file') }}</strong>
          <p>{{ data?.unavailable ? cloudUnavailable(data.unavailable) : 'R2 copies stay here for 3 days after local deletion.' }}</p>
        </div>
      </section>
      <div class="collection-search">
        <label class="search-box">
          <ActionIcon name="search" />
          <input ref="input" v-model="query" class="field" type="search" aria-label="Search Cloud Bin" placeholder="Search titles or authors" maxlength="160"
            enterkeyhint="search" @keydown.enter="input?.blur()" />
        </label>
        <label class="sort" :class="{ applied: sort !== 'soonest' }" :title="choices[sort]">
          <ActionIcon name="sort" />
          <span>{{ choices[sort] }}</span>
          <select v-model="sort" aria-label="Sort Cloud Bin">
            <option v-for="key in cloudSorts" :key="key" :value="key">{{ choices[key] }}</option>
          </select>
        </label>
      </div>
    </template>
    <CloudBinState v-if="error" :status="error.statusCode" @retry="refresh()" />
    <LoadingSkeleton v-else-if="!data || data.offset !== offset" label="Opening Cloud Bin" :variant="view === 'list' ? 'book-list' : 'books'" :count="6" />
    <section v-else-if="data.items.length" class="shelf-books" :class="view" :aria-busy="busy" aria-label="Cloud Bin indexes">
      <ShelfBookCard v-for="entry in data.items" :key="entry.id" :id="entry.id"
        :to="cloudTitlePath(entry.id)" :cover="entry.coverId ? cloudFileUrl(entry.coverId) : null" :title="entry.title" @options="selected = entry.id">
        <template #kind>
          <span>{{ cloudFormat(entry.mediaType, entry.kind) }}</span>
          <span class="truncate">{{ cloudCount(entry.count, 'file') }}</span>
        </template>
        <p class="creator truncate" v-if="entry.author">{{ entry.author }}</p>
        <div v-if="view === 'grid'" class="download-info"><ActionIcon name="cloud" />{{ cloudCount(entry.count, 'file') }}</div>
        <CloudBinSchedule :entry="entry" :compact="view === 'grid'" />
      </ShelfBookCard>
    </section>
    <CloudBinState v-else-if="!busy" :empty="!search" :filtered="!!search" :unavailable="data.unavailable" :back="navigation.library" @clear="clear" />
    <nav v-if="data && !error && pageCount > 1" aria-label="Cloud Bin pages" class="bin-pager">
      <button type="button" class="btn btn-quiet" :disabled="page <= 1 || busy" @click="go(page - 1)"><ActionIcon name="back" /> Previous</button>
      <span>{{ page }} / {{ pageCount }}</span>
      <button type="button" class="btn btn-quiet" :disabled="page === pageCount || busy" @click="go(page + 1)">Next <ActionIcon name="next" /></button>
    </nav>
    <ShelfBookActions v-if="item" :cloud="{ title: item.title, index: cloudTitlePath(item.id), read: cloudReadPath(item.id), count: item.count,
      action: cloudReadAction(item.kind) }"
      :book="null" @close="selected = ''" />
    <AppDialog v-if="info" title="About Cloud Bin" @close="info = false">
      <div class="bin-help">
        <p><ActionIcon name="clock" />R2 copies are scheduled for deletion 3 days after you remove a download from this PC. Each file has its own deadline.</p>
        <p><ActionIcon name="book" />Only files found in R2 appear here. A download removed before its first backup has no cloud copy to read or keep.</p>
        <p><ActionIcon name="restore" />Keep in R2 cancels cloud deletion. Local files stay deleted.</p>
        <NuxtLink to="/cloud-backup?provider=r2" class="btn btn-quiet"><ActionIcon name="cloud" /> Manage backups</NuxtLink>
      </div>
    </AppDialog>
  </div>
</template>

<style scoped>
.bin-heading { display:flex; align-items:center; min-width:0; }
.back-link { display:grid; place-items:center; width:44px; height:44px; margin-left:-12px; color:var(--accent); font-size:24px; border-radius:12px; }
.about { color:var(--muted); border:0; }
.bin-summary { display:flex; align-items:center; gap:14px; padding-block:8px 12px; border-bottom:1px solid var(--line); }
.bin-summary .shelf-art { width:98px; height:auto; }
.bin-summary strong { font-size:.95rem; font-weight:600; font-variant-numeric:tabular-nums; }
.bin-summary p { font-size:.84rem; color:var(--muted); margin-top:2px; line-height:1.4; text-wrap:pretty; }
.sort { position:relative; display:flex; flex:none; align-items:center; justify-content:center; gap:9px; padding-inline:13px; height:44px; border:1px solid var(--line); border-radius:14px; font-size:.87rem; color:var(--accent); overflow:hidden; }
.sort.applied { background:var(--accent-soft); border-color:#ffab8955; }
.sort svg { font-size:18px; }
.sort select { position:absolute; inset:0; width:100%; height:100%; opacity:0; cursor:pointer; appearance:none; }
.sort:focus-within { outline:2px solid var(--accent); outline-offset:2px; }
.bin-time { font-size:.8rem; margin-top:5px; }
.grid .bin-time { font-size:.74rem; }
.bin-page .shelf-books.grid { gap:22px 16px; }
.bin-page .grid .book-kind .truncate { display:none; }
.grid .download-info { margin-top:5px; }
.bin-pager { display:flex; justify-content:center; align-items:center; flex-wrap:wrap; padding-block:20px; gap:14px; }
.bin-pager span { color:var(--muted); font-variant-numeric:tabular-nums; font-size:.83rem; }
.bin-help { display:grid; gap:18px; }
.bin-help p { display:flex; align-items:flex-start; gap:12px; font-size:.915rem; color:var(--muted); line-height:1.5; }
.bin-help p svg { color:var(--accent); font-size:19px; margin-top:2px; }
@media(max-width:639px) {
  .bin-summary { gap:9px; padding:3px 0 8px; }
  .bin-summary .shelf-art { width:80px; }
  .bin-summary p { font-size:.76rem; }
  .bin-summary strong { font-size:.84rem; }
  .sort { padding:0; width:44px; border-radius:10px; }
  .sort span { display:none; }
  .bin-page .shelf-books.grid { gap:17px 9px; }
  .bin-time { font-size:.73rem; }
  .grid .bin-time { font-size:.69rem; gap:3px; }
  .back-link { margin-right:-3px; }
  .about { margin-right:-7px; }
}
@media(max-width:359px) {
  .bin-heading h1 { font-size:1.42rem; }
  .bin-pager { gap:8px; }
}
</style>
