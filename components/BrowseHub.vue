<script setup lang="ts">
import { computed, ref } from 'vue'
import { type BrowseItem, type BrowseSummary, type BrowseTab, type BrowseCatalog, filterLanguage, itemKey, matchesBrowseQuery, matchesLanguage } from '~/shared/utils/browse'
import { sourceOrder } from '~/shared/utils/tachiyomi'

const invalidateCatalogs = useInvalidateCatalogs()
const props = defineProps<{ tab: BrowseTab }>()
const tabs = [
  { key: 'sources', name: 'Sources', to: '/sources' },
  { key: 'extensions', name: 'Extensions', to: '/extensions' },
  { key: 'migrate', name: 'Migrate', to: '/migrate' }
]
useHead({ title: () => 'Browse · ' + tabs.find(t => t.key === props.tab)?.name + ' — Inkrail' })
const { options, ready, save, togglePin } = useBrowsePreferences()
const adult = useAdultVisibility()
const route = useRoute()
const { data, error, refresh } = await useLazyFetch<BrowseSummary>('/api/browse', { key: 'browse-summary', deep: false })
const summary = computed<BrowseSummary | undefined>(() => data.value || undefined)
const query = ref(typeof route.query.q === 'string' ? route.query.q : '')
const searching = ref(!!query.value)
const repoId = computed<string>(() => props.tab === 'extensions' && typeof route.query.repo === 'string' ? route.query.repo : '')
const repoName = computed(() => summary.value?.repositories.find(r => (r.id || r.fingerprint) === repoId.value)?.name)
function clearRepository() {
  if (!repoId.value) return
  const { repo, ...rest } = route.query
  void navigateTo({ path: '/extensions', query: rest }, { replace: true })
}
const searchField = ref<HTMLInputElement>()
const filters = ref(false), languages = ref(false)
const format = useState('browse-format', () => 'all')
const formats = computed(() => ['all', 'NOVEL', 'MANGA', ...['FORUM', 'REELS'].filter(type =>
  format.value === type || summary.value?.sources.some(item => item.mediaType === type && allowed(item)))])
const catalog = shallowRef<BrowseCatalog>()
const availableRows = shallowRef<BrowseItem[]>([])
const loading = ref(props.tab === 'extensions'), catalogError = ref('')
const selected = ref<{ item: BrowseItem, source?: BrowseItem, installed: boolean, intent?: string }>()
const showUpdates = ref(false), updating = ref(false), message = ref(''), failed = ref(false)
const activeFilter = computed(() => format.value !== 'all' || adult.value)
let generation = 0
let controller: AbortController | undefined
let timer: ReturnType<typeof setTimeout> | undefined
function clearSearch() {
  query.value = ''
  searching.value = false
}
function startSearch() {
  if (searching.value) return clearSearch()
  searching.value = true
  nextTick(() => searchField.value?.focus())
}
function reset() {
  clearSearch()
  clearRepository()
  save({ languages: [] })
  format.value = 'all'
}
function applyLanguages(ids: string[]) {
  save({ languages: ids })
  languages.value = false
}

const choices = computed(() => [
  ...(summary.value?.sources || []).map(s => s.language),
  ...(summary.value?.available || []).map(s => s.language),
  ...(catalog.value?.languages || [])
])
function allowed(item: BrowseItem) {
  return (!repoId.value || repoId.value === (item.repoId || item.publisher)) &&
    (adult.value || (item.contentWarning || item.contentRating) !== 'ADULT') &&
    (props.tab === 'migrate' || matchesBrowseQuery(item, query.value))
}
function filterItem(item: BrowseItem) {
  return allowed(item) && matchesLanguage(item, options.value.languages)
}
const matchesFormat = (item: BrowseItem) => format.value === 'all' || item.mediaType === format.value
const sources = computed(() => (summary.value?.sources || []).filter(item => filterItem(item) && matchesFormat(item)))
// Installed providers can disappear behind language and format selections.
// Offer to widen just the relevant filter, never the adult or repository scope.
const reviewing = ref(false)
const filteredOut = computed(() => {
  if (!summary.value || props.tab === 'migrate') return []
  const rows = props.tab === 'sources' ? summary.value.sources : summary.value.installed
  return rows.filter(item => allowed(item) && (!matchesLanguage(item, options.value.languages) ||
    (props.tab === 'sources' && !matchesFormat(item)))).sort(sourceOrder)
})
function reveal(item: BrowseItem) {
  if (!matchesLanguage(item, options.value.languages)) {
    save({ languages: [...options.value.languages, filterLanguage(item.language)] })
  }
  if (props.tab === 'sources' && !matchesFormat(item)) format.value = 'all'
  reviewing.value = false
}
watch(adult, (enabled: boolean) => {
  if (!enabled && selected.value && !allowed(selected.value.item)) selected.value = undefined
})
const installed = computed(() => (summary.value?.installed || []).filter(filterItem).sort(sourceOrder))
const updates = computed(() => installed.value.filter(item => item.update))
const updateCount = computed(() => (summary.value?.installed || []).filter(item => item.update && (adult.value || item.contentRating !== 'ADULT')).length)
const available = computed(() => [
  ...(summary.value?.available || []).filter(filterItem),
  ...availableRows.value
].sort(sourceOrder))
const groups = computed(() => [
  { title: 'Updates pending', intent: 'update', rows: updates.value },
  { title: 'Installed', intent: 'settings', rows: installed.value.filter(item => !item.update) },
  { title: 'Available', intent: 'install', rows: available.value }
])
const resultTotal = computed(() => (catalog.value?.total || 0) + (summary.value?.available || []).filter(filterItem).length)
function openSource(source: BrowseItem) {
  const item = summary.value?.installed.find(p => p.id === source.extensionId && p.repoId === source.repoId) || source
  selected.value = { item, source, installed: true }
}
function details(item: BrowseItem, intent: string) {
  selected.value = { item, installed: intent !== 'install', intent }
}

async function fetchPage(more = false) {
  const run = ++generation
  controller?.abort()
  controller = new AbortController()
  loading.value = true
  catalogError.value = ''
  const page = more ? (catalog.value?.page || 1) + 1 : 1
  try {
    const result: BrowseCatalog = await $fetch('/api/browse/catalog', {
      query: { page, repo: repoId.value || undefined, q: props.tab === 'extensions' ? query.value.trim() : '', languages: options.value.languages.join(','), adult: adult.value ? '1' : '0' },
      signal: controller.signal, retry: 0
    })
    if (run !== generation) return
    catalog.value = result
    availableRows.value = more ? availableRows.value.concat(result.entries) : result.entries
    if (summary.value?.installed.some(item => item.bridge) && result.updated !== summary.value?.catalogUpdated) await refresh()
  } catch (e: any) {
    if (run === generation) catalogError.value = e.data?.statusMessage || 'Could not reach the repositories. Try again.'
  } finally { if (run === generation) loading.value = false }
}
function reload(delay = 0) {
  clearTimeout(timer)
  generation++
  controller?.abort()
  loading.value = true
  availableRows.value = []
  timer = setTimeout(() => void fetchPage(), delay)
}
watch(languages, (open: boolean) => {
  if (open && !catalog.value && !loading.value) void fetchPage()
})
onMounted(() => {
  if (props.tab === 'extensions') reload()
})
watch([query, adult, repoId, () => options.value.languages], () => {
  if (props.tab === 'extensions') reload(185)
})
onBeforeUnmount(() => { clearTimeout(timer); generation++; controller?.abort() })

async function changed(text: string) {
  invalidateCatalogs()
  selected.value = undefined
  failed.value = false
  message.value = text
  await refresh()
  if (props.tab === 'extensions') await fetchPage()
}
async function updateAll() {
  if (updating.value || !summary.value?.owner) return
  updating.value = true
  const list = [...updates.value]
  const failures: string[] = []
  try {
    for (const item of list) {
      try {
        if (item.bridge) await $fetch('/api/extensions/tachiyomi', { method: 'POST', body: { action: 'install', repoId: item.repoId, version: item.update, packageName: item.packageName, selected: item.selected } })
        else await $fetch('/api/extensions', { method: 'POST', body: { action: 'install', source: item.id, fingerprint: item.publisher } })
      } catch { failures.push(item.name + ' · ' + item.repoBadge) }
    }
    showUpdates.value = false
    await changed(failures.length ? 'Update failed for ' + failures.join(', ') : 'Updated ' + list.length + ' extensions.')
    failed.value = !!failures.length
  } finally { updating.value = false }
}
</script>

<template>
  <div class="browse-page">
    <header class="browse-toolbar">
      <div class="browse-top">
        <h1 v-if="!searching">Browse</h1>
        <label v-else class="search-box">
          <ActionIcon name="search" />
          <input ref="searchField" v-model="query" class="field" type="search" maxlength="100" :aria-label="'Search ' + tab"
            :placeholder="tab === 'extensions' ? 'Find extensions' : tab === 'migrate' ? 'Find a book' : 'Find sources'" @keydown.esc="clearSearch" @keydown.enter="searchField?.blur()" />
        </label>
        <label v-if="tab === 'extensions'" class="browse-adult" title="Show adult sources">
          <span aria-hidden="true">18+<span class="adult-long"> sources</span></span>
          <input v-model="adult" type="checkbox" role="switch" aria-label="Show adult sources" />
        </label>
        <div class="browse-tools">
          <button :aria-label="searching ? 'Close search' : 'Search ' + tab" @click="startSearch"><ActionIcon :name="searching ? 'clear' : 'search'" /></button>
          <template v-if="!searching">
            <NuxtLink v-if="tab === 'extensions'" to="/repositories" aria-label="Manage repositories" title="Manage repositories"><ActionIcon name="plus" hint /></NuxtLink>
            <button v-else aria-label="Source filters" title="Source filters" aria-haspopup="dialog" :class="{ highlighted: activeFilter }" @click="filters = true"><ActionIcon name="filter" hint /></button>
            <button aria-label="Languages" title="Languages" aria-haspopup="dialog" :class="{ highlighted: options.languages.length }" @click="languages = true"><ActionIcon name="language" hint /></button>
          </template>
        </div>
      </div>
      <nav class="browse-tabs" aria-label="Browse">
        <NuxtLink v-for="t in tabs" :key="t.key" :to="t.to" :aria-current="tab === t.key ? 'page' : undefined">
          {{ t.name }}<span v-if="t.key === 'extensions' && updateCount" class="update-count">{{ updateCount }}</span>
        </NuxtLink>
      </nav>
    </header>
    <div v-if="repoId" class="browse-repository">
      <ActionIcon name="extension" /><strong dir="auto">{{ repoName || (summary ? 'Disconnected repository' : 'Repository') }}</strong>
      <button class="browse-link" aria-label="Clear repository filter" @click="clearRepository">Show all <ActionIcon name="clear" /></button>
    </div>
    <p v-if="message" class="browse-notice" :role="failed ? 'alert' : 'status'">{{ message }}<button class="row-tool" aria-label="Dismiss" @click="message = ''"><ActionIcon name="clear" /></button></p>
    <p v-if="error && !summary" role="alert" class="browse-note">Could not load Browse. <button class="browse-link" @click="refresh()">Retry</button></p>
    <div v-else-if="!ready || !summary" class="browse-group">
      <LoadingSkeleton variant="line" label="Opening Browse" class="browse-heading" />
      <LoadingSkeleton variant="rows" :count="8" label="Loading sources" class="browse-skeleton" />
    </div>
    <template v-else>
      <div v-if="filteredOut.length" class="browse-hidden">
        <ActionIcon name="filter" />
        <template v-if="filteredOut.length === 1">
          <span>Filters hide <strong dir="auto">{{ filteredOut[0]!.name }}</strong></span>
          <button class="browse-link" :aria-label="'Show ' + filteredOut[0]!.name" @click="reveal(filteredOut[0]!)">Show</button>
        </template>
        <template v-else>
          <span>Filters hide {{ filteredOut.length }} installed {{ tab === 'sources' ? 'sources' : 'extensions' }}</span>
          <button class="browse-link" aria-haspopup="dialog" @click="reviewing = true">Review</button>
        </template>
      </div>
      <BrowseSources v-if="tab === 'sources'" :items="sources" :pinned="options.pinned" :last="options.last" :searching="!!query.trim()"
        @settings="openSource" @pin="togglePin" @reset="reset" />
      <template v-else-if="tab === 'extensions'">
        <section v-for="group in groups" v-show="group.rows.length || group.intent === 'install'" :key="group.intent" class="browse-group" :aria-label="group.title">
          <div class="browse-heading">
            <h2>{{ group.title }}</h2>
            <span v-if="group.rows.length" class="browse-count">{{ group.intent === 'install' ? resultTotal : group.rows.length }}</span>
            <button v-if="group.intent === 'update' && summary.owner" class="browse-link ml-auto" @click="showUpdates = true">Update all</button>
            <NuxtLink v-if="group.intent === 'install'" class="browse-link ml-auto" to="/repositories">Repositories</NuxtLink>
          </div>
          <div class="browse-rows">
            <div v-for="item in group.rows" :key="itemKey(item)" class="browse-row">
              <button class="browse-main" @click="details(item, group.intent === 'install' ? 'install' : 'settings')"><BrowseSymbol :item="item" /><BrowseLabel :item="item" extension /></button>
              <NuxtLink v-if="group.intent === 'settings' && item.configurable && !item.bridge" class="browse-link"
                :to="{path:'/extension-settings', query:{source:item.id}}" :aria-label="'settings ' + item.name + ' · ' + item.repoBadge">Settings</NuxtLink>
              <button v-else class="browse-link" :aria-label="group.intent + ' ' + item.name + ' · ' + item.repoBadge" @click="details(item, group.intent)">
                {{ group.intent === 'install' ? 'Install' : group.intent === 'update' ? 'Update' : 'Settings' }}
              </button>
            </div>
          </div>
          <template v-if="group.intent === 'install'">
            <LoadingSkeleton v-if="loading" variant="rows" :count="6" class="browse-skeleton" label="Loading extensions" />
            <p v-else-if="catalogError" role="alert" class="browse-note">{{ catalogError }} <button class="browse-link" @click="fetchPage()">Retry</button></p>
            <p v-else-if="!summary.repositories.length && !group.rows.length" class="browse-note">Add a <NuxtLink to="/repositories" class="text-gold">repository</NuxtLink> to discover extensions.</p>
            <p v-else-if="!group.rows.length" class="browse-note">No matching extensions. <button class="browse-link" @click="reset()">Clear filters</button></p>
            <button v-else-if="catalog?.more" class="browse-footer" @click="fetchPage(true)">Show more <ActionIcon name="down" /></button>
            <p v-if="catalog?.stale" class="browse-note">Some catalogs could not refresh. <NuxtLink class="text-gold" to="/repositories">Check repositories</NuxtLink>.</p>
          </template>
        </section>
      </template>
      <BrowseMigrate v-else :query="query" :sources="sources" />
    </template>

    <AppDialog v-if="reviewing && filteredOut.length" class="browse-dialog" title="Hidden by filters" @close="reviewing = false">
      <p class="browse-note">Show a source by including its language or format.</p>
      <div class="variant-scroll">
        <div v-for="item in filteredOut" :key="itemKey(item)" class="browse-row">
          <div class="browse-main"><BrowseSymbol :item="item" /><BrowseLabel :item="item" :extension="tab === 'extensions'" /></div>
          <button class="browse-link" :aria-label="'Show ' + item.name" @click="reveal(item)">Show</button>
        </div>
      </div>
    </AppDialog>

    <BrowseLanguages v-if="languages" :languages="choices" :selected="options.languages" :pending="loading && !catalog" @apply="applyLanguages" @close="languages = false" />
    <AppDialog v-if="filters" class="browse-dialog" title="Source filters" @close="filters = false">
      <div class="browse-types">
        <button v-for="type in formats" :key="type" :aria-pressed="format === type" @click="format = type">{{ type === 'all' ? 'All' : type === 'NOVEL' ? 'Novels' : type === 'FORUM' ? 'Forums' : type === 'REELS' ? 'Reels' : 'Manga' }}</button>
      </div>
      <label class="language-row"><span>Show adult sources</span><input v-model="adult" type="checkbox" role="switch" /></label>
      <div class="dialog-actions"><button class="browse-link" @click="filters = false">Done</button></div>
    </AppDialog>
    <AppDialog v-if="showUpdates" class="browse-dialog" title="Update extensions?" @close="!updating && (showUpdates = false)">
      <p v-for="item in updates" :key="itemKey(item)" class="browse-note">{{ item.name }} · {{ item.repoBadge }} · {{ item.version }} → {{ item.update }}</p>
      <div class="dialog-actions">
        <button class="browse-link" :disabled="updating" @click="showUpdates = false">Cancel</button>
        <button class="btn btn-primary" :disabled="updating" @click="updateAll">{{ updating ? 'Updating…' : 'Update all' }}</button>
      </div>
    </AppDialog>
    <BrowsePackage v-if="selected && summary" v-bind="selected" :summary="summary" :languages="options.languages" @close="selected = undefined" @changed="changed" />
  </div>
</template>

<style src="~/assets/css/browse.css"></style>
