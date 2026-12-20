<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { archiveFilters, archiveGroup, archiveSize, archiveStatus, type ArchiveEntry, type ArchiveFilter } from '~/shared/utils/archive-collection'
import type { ArchiveSocialSignIn } from '~/shared/utils/archive-social-sign-in'

const props = defineProps<{
  jobs?: ArchiveEntry[], libraryId?: string | null, owner: boolean, pending: boolean, failed: boolean, truncated?: boolean, resuming: string
}>()
const emit = defineEmits<{ refresh: [], resume: [MouseEvent, string], settings: [ArchiveSocialSignIn] }>()
const filter = ref<ArchiveFilter>('all')
const query = ref('')
const searching = ref(false)
const input = ref<HTMLInputElement>()
const searchButton = ref<HTMLButtonElement>()
const tabs = ref<HTMLDivElement>()
const dates = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short' })
const hours = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' })
function dateOf(value: string) {
  const date = new Date(value)
  return date.toDateString() === new Date().toDateString() ? hours.format(date) : dates.format(date)
}
const matching = computed(() => {
  const q = query.value.trim().toLowerCase()
  const jobs = props.jobs || []
  return !q ? jobs : jobs.filter(item =>
    [item.title, item.source, item.kind, item.thread ? 'post #' + item.thread.number : ''].join(' ').toLowerCase().includes(q))
})
const counts = computed(() => {
  const n = { all: matching.value.length, active: 0, saved: 0, failed: 0, canceled: 0 }
  for (const item of matching.value) n[archiveGroup(item.status)]++
  return n
})
const results = computed(() => matching.value.filter(job => filter.value === 'all' || archiveGroup(job.status) === filter.value))
const resumeLabel = (item: ArchiveEntry) => {
  if (['FAILED', 'PARTIAL'].includes(item.status)) return 'Retry'
  return ['PAUSED', 'RATE_LIMITED', 'WAITING_FOR_ACCESS'].includes(item.status) ? 'Resume' : ''
}
const percent = (job: ArchiveEntry) => job.total > 0 ? Math.min(100, Math.floor(100 * job.progress / job.total)) : null
const libraryPath = (item: ArchiveEntry) => '/manga/' + encodeURIComponent(item.slug!)
const playable = (item: ArchiveEntry) => item.kind === 'video' || item.kind === 'audio'
function showAll() {
  filter.value = 'all'
  query.value = ''
  searching.value = false
  if (tabs.value) tabs.value.scrollLeft = 0
}
function toggleSearch() {
  query.value = ''
  searching.value = !searching.value
  nextTick(() => (searching.value ? input : searchButton).value?.focus())
}
defineExpose({ showAll })
</script>

<template>
  <section class="history" aria-label="Downloads">
    <header>
      <label v-if="searching" class="search-box">
        <ActionIcon name="search" />
        <input ref="input" v-model="query" type="search" class="field" maxlength="160" enterkeyhint="search" placeholder="Title, source or post"
          aria-label="Search downloads" @keydown.enter="input?.blur()" @keydown.esc.prevent="toggleSearch" />
      </label>
      <h2 v-else-if="!failed">Downloads</h2>
      <p v-if="failed" class="load-error" role="alert">
        <span :class="{ 'sr-only': searching }">{{ jobs ? 'Refresh failed' : 'Load failed' }}</span>
        <button :disabled="pending" @click="emit('refresh')">Retry</button>
      </p>
      <NuxtLink v-if="!searching && owner && libraryId" class="tool library" :to="{ path: '/library', query: { library: libraryId } }" :prefetch="false"
        title="Open ZIP Library" aria-label="Open ZIP Library"><ActionIcon name="library" /><span>ZIP Library</span></NuxtLink>
      <button v-if="jobs?.length || searching" ref="searchButton" class="tool" :aria-label="searching ? 'Close search' : 'Search downloads'"
        :title="searching ? 'Close search' : 'Search downloads'" @click="toggleSearch"><ActionIcon :name="searching ? 'clear' : 'search'" /></button>
      <button class="tool" aria-label="Refresh downloads" title="Refresh downloads" :disabled="pending" @click="emit('refresh')"><ActionIcon name="retry" /></button>
    </header>
    <LoadingSkeleton v-if="!jobs && !failed" variant="rows" label="Loading downloads" :count="3" />
    <template v-if="jobs?.length">
      <div ref="tabs" class="library-shelf-strip scrollbar-none" role="group" aria-label="Filter downloads">
        <button v-for="(label, group) in archiveFilters" :key="group" :aria-pressed="group === filter" @click="filter = group">
          {{ label }}<span>{{ counts[group] }}</span>
        </button>
      </div>
      <span class="sr-only" role="status">{{ results.length }} matching downloads</span>
      <article v-for="job in results" :key="job.id" :class="archiveGroup(job.status)">
        <ArchiveMark :site="job.site" :kind="job.kind" />
        <div class="copy">
          <NuxtLink v-if="job.thread" class="source post" :to="job.thread.path" :prefetch="false"
            :aria-label="'Open ' + job.source + ' post ' + job.thread.number">
            <span class="truncate">{{ job.source }} · Post #{{ job.thread.number }}</span><ActionIcon name="external" />
          </NuxtLink>
          <p v-else class="source truncate">{{ job.source }}</p>
          <h3 dir="auto" :title="job.title">{{ job.title }}</h3>
          <div class="meta">
            <span class="status">{{ archiveStatus(job) }}</span>
            <span v-if="job.offlineOnly">Offline only</span>
            <span v-if="job.progress || job.total">
              {{ archiveSize(job.progress) }}<template v-if="job.total && job.total !== job.progress"> / {{ archiveSize(job.total) }}</template>
            </span>
            <time v-if="job.status !== 'RUNNING' || !job.total" :datetime="job.createdAt" :title="new Date(job.createdAt).toLocaleString()">{{ dateOf(job.createdAt) }}</time>
          </div>
        </div>
        <div v-if="archiveGroup(job.status) === 'saved' && job.slug" class="actions">
          <NuxtLink v-if="!job.thread" :to="libraryPath(job) + '/read'" :prefetch="false" class="compact primary"
            :aria-label="playable(job) ? 'Play' : 'Read'" :title="playable(job) ? 'Play' : 'Read'">
            <ActionIcon :name="playable(job) ? 'play' : 'book'" /><span>{{ playable(job) ? 'Play' : 'Read' }}</span>
          </NuxtLink>
          <NuxtLink :to="libraryPath(job)" :prefetch="false" class="compact"
            :aria-label="job.thread ? 'View thread in library' : 'View in library'" :title="job.thread ? 'View thread in library' : 'View in library'">
            <ActionIcon name="library" /><span>Library</span>
          </NuxtLink>
        </div>
        <div v-else-if="owner && resumeLabel(job)" class="actions">
          <button v-if="job.site" class="compact" aria-label="Session cookies" title="Session cookies" aria-haspopup="dialog" @click="emit('settings', job.site)"><ActionIcon name="key" /></button>
          <button class="compact" :disabled="!!resuming" :aria-label="resumeLabel(job)" :title="resumeLabel(job)" @click="emit('resume', $event, job.id)">
            <ActionIcon :name="resuming === job.id ? 'clock' : 'retry'" /><span>{{ resumeLabel(job) }}</span>
          </button>
        </div>
        <div v-else-if="job.status === 'RUNNING' && percent(job) !== null" class="percent">{{ percent(job) }}%</div>
        <progress v-if="job.status === 'RUNNING' && job.total" :value="job.progress" :max="job.total" :aria-label="'Downloading ' + job.title" />
        <p v-if="job.error" class="problem">{{ job.error }}</p>
      </article>
      <div v-if="!results.length" class="empty">
        <ActionIcon name="search" />
        <h3>{{ query.trim() ? 'No matching downloads' : 'No ' + archiveFilters[filter].toLowerCase() + ' downloads' }}</h3>
        <button class="btn btn-quiet" @click="showAll">Show all downloads</button>
      </div>
      <p v-if="truncated" class="limited">Showing the latest 100 downloads.</p>
    </template>
    <div v-else-if="jobs && !failed" class="empty">
      <ActionIcon name="download" />
      <h3>No downloads yet</h3>
      <p>Imported links and files saved from forum posts will appear here.</p>
    </div>
  </section>
</template>

<style scoped>
.history { min-width:0; container-type:inline-size; }
header, .load-error, .actions, .meta, .compact { display:flex; align-items:center; }
header { gap:2px; min-height:44px; }
h2 { flex:1; font:500 1.7rem/1.15 var(--display); letter-spacing:-.025em; }
.tool { display:grid; place-items:center; flex:none; width:44px; height:44px; border-radius:50%; font-size:19px; color:var(--muted); }
.library { display:flex; gap:7px; width:auto; min-width:44px; justify-content:center; padding-inline:10px; color:var(--accent); border-radius:12px; }
.library span { font-size:.85rem; font-weight:550; }
.library-shelf-strip button { gap:5px; }
.library-shelf-strip button span { min-width:2ch; text-align:left; }
.limited { color:var(--muted); font-size:.79rem; margin-top:10px; }
article { position:relative; display:grid; grid-template-columns:auto minmax(0,1fr) auto; align-items:center; column-gap:14px; padding:15px 0; border-bottom:1px solid var(--line); }
.archive-mark { width:46px; height:46px; font-size:25px; }
.copy { grid-column:2; min-width:0; }
.source { color:var(--accent); font-size:.775rem; font-weight:560; line-height:1.35; }
.post { display:flex; align-items:center; gap:6px; width:fit-content; max-width:100%; position:relative; }
.post::after { position:absolute; content:""; inset:-13px -4px; }
h3 { font-size:1rem; font-weight:600; line-height:1.32; letter-spacing:-.012em; overflow-wrap:anywhere; }
.copy h3 { margin-block:3px 5px; display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; overflow:hidden; }
.meta, .percent { color:var(--muted); font-variant-numeric:tabular-nums; font-size:.79rem; line-height:1.45; }
.meta { flex-wrap:wrap; row-gap:2px; }
.meta > * { white-space:nowrap; }
.meta > * + *::before { content:"·"; margin-inline:6px; color:var(--muted); }
.saved .status { color:#99dfc7; }
.failed .status, .problem, .load-error { color:#ffaf9e; }
.active .status, .percent, .load-error button { color:var(--accent); }
.percent { min-width:5ch; text-align:right; font-size:.94rem; font-weight:600; }
.load-error { margin-right:auto; gap:6px; font-size:.81rem; }
.load-error button { min-height:44px; font-weight:600; }
.actions { gap:8px; }
.compact { position:relative; gap:6px; justify-content:center; min-height:32px; min-width:34px; border-radius:10px; padding:5px 11px; border:1px solid var(--line); background:var(--panel-soft); font-size:.825rem; font-weight:550; }
.compact svg { font-size:17px; }
.primary { color:var(--accent); border-color:#ffab8938; background:var(--accent-soft); }
.problem { grid-column:2/-1; margin-top:9px; }
progress { position:absolute; grid-column:2/-1; bottom:3px; width:100%; height:4px; appearance:none; border:0; accent-color:var(--accent); background:var(--panel-soft); border-radius:5px; overflow:hidden; }
progress::-webkit-progress-bar { background:var(--panel-soft); }
progress::-webkit-progress-value { background:var(--accent); border-radius:5px; }
.problem { font-size:.81rem; overflow-wrap:anywhere; }
.empty { text-align:center; border-top:1px solid var(--line); display:grid; justify-items:center; gap:8px; padding:clamp(30px,6vw,76px) 18px; }
.library-shelf-strip ~ .empty { border-top:none; }
.empty > svg { color:var(--accent); padding:12px; width:52px; height:52px; background:var(--accent-soft); border-radius:16px; margin-bottom:6px; }
.empty p { font-size:.88rem; color:var(--muted); text-wrap:balance; max-width:19rem; }
.empty button { margin-top:5px; }
@media (pointer:coarse) {
  .actions { padding-right:4px; }
  .compact::after { content:''; position:absolute; inset:-6px -4px; }
  .compact { min-width:36px; }
}
@media (max-width:639px), (min-width:960px) and (max-width:1259px) {
  .actions { gap:9px; }
  .compact { padding:0; width:36px; height:32px; }
  .compact span { display:none; }
  .compact svg { font-size:18px; }
  .library span { display:none; }
  article { column-gap:10px; padding:11px 0; }
  .archive-mark { width:39px; height:39px; font-size:21px; }
  h2 { font-size:1.38rem; }
  h3 { font-size:.94rem; }
  .source, .meta { font-size:.74rem; }
  .copy h3 { margin-block:2px 4px; }
  .meta > * + *::before { margin-inline:4px; }
  .problem { font-size:.775rem; }
}
@container (max-width:405px) {
  .library-shelf-strip { gap:12px; }
  .library-shelf-strip button { font-size:.81rem; }
  .library-shelf-strip button span { font-size:.7rem; }
}
@container (max-width:332px) {
  .library-shelf-strip { gap:6px; }
  .library-shelf-strip button { gap:3px; font-size:.765rem; }
  .load-error { gap:2px; font-size:.75rem; }
}
@media (max-width:359px) {
  article { column-gap:7px; }
  .archive-mark { width:32px; height:32px; font-size:18px; border-radius:10px; }
  h3 { font-size:.875rem; }
}
@media (hover:hover) and (pointer:fine) {
  .compact:hover { color:var(--accent); border-color:#ffab8977; }
  .post:hover { text-decoration:underline; }
  .tool:hover { color:var(--accent); background:var(--panel); }
}
@media (prefers-reduced-motion:no-preference) {
  .compact, .tool { transition:transform 140ms cubic-bezier(.23,1,.32,1),color 150ms,border-color 150ms; }
  .compact:active:not(:disabled), .tool:active:not(:disabled) { transform:scale(.97); }
}
</style>
