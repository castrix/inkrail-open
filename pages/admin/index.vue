<script setup lang="ts">
import type { InternalApi } from 'nitropack/types'
import { finishedJobStates, torrentFallbackReason } from '~/shared/utils/job-payload'
const { data: features } = await useLazyFetch('/api/features')
const message = ref('')
const error = ref('')
const pending = ref('')
type QueueResult = InternalApi['/api/jobs']['get']
type QueueJob = QueueResult['items'][number]
type QueueTab = QueueResult['category']
const defaultTabs = [
  { id: 'translation', label: 'Translating' },
  { id: 'novel', label: 'Novel downloads' },
  { id: 'manga', label: 'Manga downloads' },
  { id: 'torrent', label: 'Torrent downloads' },
  { id: 'image', label: 'Character art' }
] as const
const { data: activeJobData, refresh: refreshActive } = await useLazyFetch('/api/jobs/active', { key: 'workspace-activity' })
const working = (id: QueueTab) => (activeJobData.value?.counts?.[id] ?? 0) > 0
// Stable partition by live jobs. A long retry list should never jump a queue
// ahead of work in progress or change the priority between two busy queues.
const jobTabs = computed(() => [
  ...defaultTabs.filter(tab => working(tab.id)),
  ...defaultTabs.filter(tab => !working(tab.id))
])
const lastQueue = useState<QueueTab | null>('workspace-queue-tab', () => null)
const firstQueue = () => defaultTabs.find(tab => working(tab.id))?.id ?? (features.value?.translation ? 'translation' : 'novel')
const jobCategory = ref<QueueTab>(lastQueue.value ?? firstQueue())
// On client navigation the initial responses may arrive in either order.
// Subsequent polling reorders the buttons without switching the open queue.
watch(() => !!features.value && !!activeJobData.value, (ready: boolean) => {
  if (ready && !lastQueue.value) jobCategory.value = firstQueue()
}, { once: true })
const jobLimit = ref(25)
const historyPage = ref(1)
const historyBody = ref<HTMLElement | null>(null)
const historyHeight = ref(0)
function changeHistoryPage(page: number) {
  // Keep the pager under the reader's finger when the last page is short.
  historyHeight.value = historyBody.value?.offsetHeight || 0
  historyPage.value = page
}
const { data: response, error: jobsError, refresh: refreshJobs } = await useLazyFetch<QueueResult>('/api/jobs', {
  key: 'workspace-jobs',
  query: { category: jobCategory, limit: jobLimit, historyPage }
})
// A history page turn should only replace History, including during a slow
// request or a failed refresh. Never render another tab's rows here.
const lastResponse = shallowRef<QueueResult>()
watch(response, (data: QueueResult | undefined | null) => {
  if (!data || data.category !== jobCategory.value) return
  lastResponse.value = data
  historyPage.value = data.history.page
}, { immediate: true })
const queueCounts = computed(() => lastResponse.value?.counts)
const jobData = computed(() => lastResponse.value?.category === jobCategory.value ? lastResponse.value : undefined)
const jobs = computed<QueueJob[]>(() => jobData.value?.items || [])
const historyJobs = computed(() => jobs.value.filter((job: QueueJob) => finishedJobStates.includes(job.status)))
const history = computed(() => jobData.value?.history)
const paging = computed(() => !!history.value && historyPage.value !== history.value.page && !jobsError.value)
const historyRange = computed(() => {
  if (!history.value) return ''
  const { page, pageSize, total } = history.value
  const first = (page - 1) * pageSize + 1
  const last = first + historyJobs.value.length - 1
  const range = first === last ? [first] : [first, last]
  return range.map(n => n.toLocaleString('en-US')).join('–') + ' of ' + total.toLocaleString('en-US')
})
async function refreshQueue() { await Promise.all([refreshJobs(), refreshActive()]) }
useVisiblePolling(refreshQueue, 10000)
const blockedJobs = computed(() => (activeJobData.value?.items || []).filter((job: any) => job.status === 'WAITING_FOR_ACCESS'))
const sessionLink = computed(() => {
  const sources = [...new Set<string>(blockedJobs.value.map((job: any) => job.novel?.sourceSite).filter(Boolean))]
  return { path: '/settings', query: sources.length === 1 ? { source: sources[0] } : undefined }
})
const jobSections = computed(() => [
  { id: 'working', label: 'Working now', jobs: jobs.value.filter((job: QueueJob) => job.isWorking) },
  { id: 'queued', label: 'Queued · oldest first', jobs: jobs.value.filter((job: QueueJob) => job.status === 'PENDING') },
  { id: 'attention', label: 'Needs attention', jobs: jobs.value.filter((job: QueueJob) => !job.isWorking && ['RUNNING', 'CANCEL_REQUESTED', 'WAITING_FOR_ACCESS', 'FAILED', 'PARTIAL', 'RATE_LIMITED', 'PAUSED'].includes(job.status)) }
].filter(section => section.jobs.length || (section.id === 'attention' && jobData.value?.attention)))

function selectJobCategory(category: QueueTab) {
  if (pending.value) return
  lastQueue.value = category
  if (category === jobCategory.value) return
  historyPage.value = 1
  historyHeight.value = 0
  jobCategory.value = category
  jobLimit.value = 25
  message.value = error.value = ''
}

function jobPath(novel: NonNullable<QueueJob['novel']>) {
  return novel.mediaType === 'MANGA' ? `/manga/${novel.slug}` : `/novels/${novel.slug}`
}

function jobSubtitle(job: QueueJob) {
  if (job.chapter) return `${job.type === 'EXTRACT_ENTITIES' ? 'Dictionary · ' : job.type === 'REPAIR_TRANSLATION' ? 'Name repair · ' : ''}Chapter ${job.chapter.position} · ${job.chapter.titleTranslated || job.chapter.titleOriginal}`
  if (job.type === 'TRANSLATE_METADATA') return 'Translating title and details into Indonesian'
  if (job.type === 'RECONCILE_DICTIONARY') return 'Canonicalizing names and translating dictionary descriptions'
  if (job.type === 'DOWNLOAD_MANGA' && torrentFallbackReason(job.payload)) return 'Direct images · Torrent unavailable'
  if (job.type === 'DOWNLOAD_MANGA') return 'Manga page download'
  if (job.type === 'DOWNLOAD_TORRENT') return 'Torrent manga download'
  if (job.type === 'DOWNLOAD_ARCHIVE') return 'Archive download (progress in KB)'
  if (job.type === 'SCRAPE_CHAPTERS') return 'Novel chapter download'
  if (job.type === 'GENERATE_CHARACTER_IMAGE') return 'Codex image generation'
  if (job.type === 'DETECT_CHARACTER_SKINS') return 'Codex skin detection'
  return 'Codex translation'
}

function jobDate(value: string) {
  return new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Jakarta' }).format(new Date(value))
}

function jobStatus(job: QueueJob) {
  if (job.status === 'COMPLETED_WITH_SKIPS') return 'With skips'
  return !job.isWorking && ['RUNNING', 'CANCEL_REQUESTED'].includes(job.status) ? 'INTERRUPTED' : job.status.replaceAll('_', ' ')
}

async function act(event: MouseEvent, action: 'resume' | 'all' | 'cancel', id = '') {
  if (pending.value || !jobData.value) return
  const category = jobCategory.value
  const launch = prepareFlight('workspace', event)
  pending.value = id || 'all'
  error.value = message.value = ''
  try {
    if (action === 'cancel') {
      await $fetch('/api/translations/cancel', { method: 'POST', body: { jobIds: [id] } })
      message.value = 'Cancellation requested.'
    } else {
      const result = action === 'all'
        ? await $fetch('/api/jobs/resume-all', { method: 'POST', body: { category } })
        : await $fetch(`/api/jobs/${id}/resume`, { method: 'POST' })
      const n = result.resumed
      if (n > 0) launch()
      message.value = (n ? `Resumed ${n} job${n === 1 ? '' : 's'}.` : 'No jobs to resume.') +
        (result.skipped ? ` ${result.skipped} skipped.` : '')
    }
  } catch (e: any) {
    error.value = e.data?.statusMessage || 'Could not update the queue. Try again.'
  } finally {
    await refreshQueue()
    pending.value = ''
  }
}

function badge(status: string) {
  if (status === 'COMPLETED') return 'badge-good'
  if (['FAILED', 'PARTIAL', 'INTERRUPTED'].includes(status)) return 'badge-bad'
  if (['WAITING_FOR_ACCESS', 'RATE_LIMITED'].includes(status)) return 'badge-warn'
  if (['RUNNING', 'CANCEL_REQUESTED'].includes(status)) return 'badge-good'
  return 'badge-muted'
}
</script>

<template>
  <div class="mx-auto max-w-6xl px-5 py-10 md:py-14">
    <header class="shelf-title">
      <h1>Workspace</h1>
      <nav class="flex items-center gap-3 text-sm text-gold" aria-label="Workspace">
        <NuxtLink to="/settings" class="inline-flex min-h-11 min-w-11 items-center justify-center" aria-label="Settings" title="Settings"><NavPortrait name="settings" /></NuxtLink>
        <NuxtLink to="/admin/glossary" class="inline-flex min-h-11 items-center">Glossary</NuxtLink>
      </nav>
    </header>
    <div v-if="blockedJobs.length" class="access-note">
      <div><strong>Downloads waiting for access</strong><p>Already verified on the host PC? Resume the waiting jobs. The browser window can stay closed.</p></div>
      <NuxtLink :to="sessionLink"><ActionIcon name="browser" /> Browser sessions</NuxtLink>
    </div>

    <p v-if="features && !features.translation" class="mt-5 rounded-xl border border-gold/30 p-4 text-sm">Translation is disabled. Downloads still work. Existing translation jobs wait until you set INKRAIL_ENABLE_TRANSLATION=true in tray Settings → Edit configuration, then apply configuration and restart.</p>
    <WorkerSettings @activity="refreshQueue" />
    <section class="workspace-queue mt-5">
      <div class="mb-4 flex items-end justify-between gap-4"><h2 class="font-serif text-3xl font-semibold">Queue</h2><button class="text-sm text-gold" @click="refreshQueue" :disabled="!!pending"><ActionIcon name="retry" /> Refresh</button></div>
      <OverflowTabs label="Worker queues" class="queue-tabs mb-4" strip-class="job-tabs flex gap-1 rounded-xl border border-white/10 bg-white/[.025] p-1">
        <button v-for="tab in jobTabs" :key="tab.id" :data-working="working(tab.id) || undefined" :aria-pressed="jobCategory === tab.id" :disabled="!!pending" class="flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold transition" :class="jobCategory === tab.id ? 'bg-white/10 text-white' : 'text-muted hover:text-white/70'" @click="selectJobCategory(tab.id)">
          {{ tab.label }} <span class="min-w-6 rounded-full bg-black/20 px-1.5 py-0.5 text-[9px] tabular-nums">{{ queueCounts?.[tab.id] ?? '…' }}</span>
        </button>
      </OverflowTabs>
      <p v-if="error" role="alert" class="queue-notice text-[#ffafa6]">{{ error }}</p>
      <p v-else-if="message" role="status" class="queue-notice text-[#80ebc6]">{{ message }}</p>
      <div class="space-y-5 queue-results">
        <p v-if="jobsError" role="alert">{{ jobData ? 'Could not refresh the queue.' : 'Could not load the queue.' }} <button class="text-gold" @click="refreshJobs()">Retry</button></p>
        <LoadingSkeleton v-else-if="!jobData" variant="jobs" :count="2" label="Loading queue" />
        <div v-else-if="!jobs.length" class="surface grid min-h-[186px] place-content-center rounded-2xl px-6 py-12 text-center text-sm text-muted">No jobs in this category yet.</div>
        <section v-for="section in jobSections" :key="section.id">
          <div class="queue-heading">
            <span v-if="section.id === 'working'" class="h-2 w-2 animate-pulse rounded-full bg-gold" />
            <h3 :class="section.id === 'working' ? 'text-gold' : 'text-muted'">{{ section.label }}</h3>
            <span class="count">{{ section.id === 'attention' ? jobData?.attention : section.jobs.length }}</span>
            <button v-if="section.id === 'attention' && jobData?.resumable" type="button" class="resume-all"
              :disabled="!!pending" @click="act($event, 'all')" aria-label="Resume all">
              <ActionIcon name="play" /> {{ pending === 'all' ? 'Resuming…' : 'Resume all' }}
              <span v-if="jobData.resumable !== jobData.attention && !pending">({{ jobData.resumable }})</span>
            </button>
          </div>
          <p v-if="section.id === 'attention' && !section.jobs.length" class="queue-notice text-muted">Load more to see individual jobs.</p>
          <div v-else class="surface overflow-hidden rounded-2xl">
            <div v-for="job in section.jobs" :key="job.id" class="queue-row grid gap-3 border-b px-4 py-4 last:border-0 sm:px-5 md:grid-cols-[minmax(0,1fr)_auto_190px] md:items-center" :class="section.id === 'working' ? 'border-gold/15 bg-gold/[.055] ring-1 ring-inset ring-gold/20' : 'border-white/10'">
              <div class="min-w-0">
                <div class="flex items-center gap-2"><span v-if="section.id === 'working'" class="h-2 w-2 shrink-0 animate-pulse rounded-full bg-gold" /><NuxtLink v-if="job.novel?.slug" :to="jobPath(job.novel)" class="truncate font-medium hover:text-gold">{{ job.novel.titleOriginal }}</NuxtLink><span v-else class="truncate font-medium">Pending title</span></div>
                <div class="mt-1 truncate text-xs text-muted">{{ jobSubtitle(job) }}</div>
                <div class="mt-1 flex items-center gap-2 text-[10px] text-muted"><span>Queued {{ jobDate(job.createdAt) }}</span><span v-if="job.status === 'PENDING' && job.priority" class="rounded-full bg-gold/10 px-1.5 py-0.5 font-semibold text-gold">Priority</span></div>
              </div>
              <div class="flex items-center gap-2">
                <span class="badge" :class="badge(job.isWorking ? job.status : jobStatus(job))">{{ jobStatus(job) }}</span>
                <button v-if="job.canResume" class="job-action text-gold" :disabled="!!pending" @click="act($event, 'resume', job.id)">
                  {{ pending === job.id ? 'Resuming…' : 'Resume' }}
                </button>
                <NuxtLink v-else-if="section.id === 'attention' && ['SCRAPE_CHAPTERS','DOWNLOAD_MANGA','DOWNLOAD_TORRENT'].includes(job.type) && !['RUNNING','CANCEL_REQUESTED'].includes(job.status)" class="job-action text-gold" to="/extensions">Check source</NuxtLink>
                <button v-if="job.type === 'TRANSLATE_CHAPTER' && ['PENDING','RUNNING','CANCEL_REQUESTED'].includes(job.status)" class="job-action text-[#efa58b]" :disabled="!!pending" @click="act($event, 'cancel', job.id)">Cancel</button>
              </div>
              <div>
                <div class="mb-1 flex justify-between text-[11px] text-muted"><span>{{ job.progress }}/{{ job.total }}</span><span>{{ job.total ? Math.round(job.progress / job.total * 100) : 0 }}%</span></div>
                <div class="h-1.5 overflow-hidden rounded-full bg-white/10"><div class="h-full bg-gold transition-all" :class="section.id === 'working' && !job.progress ? 'w-1/3 animate-pulse' : ''" :style="section.id === 'working' && !job.progress ? undefined : { width: (job.total ? Math.min(100, job.progress / job.total * 100) : 0) + '%' }" /></div>
                <div v-if="job.error" class="mt-2 line-clamp-2 text-xs text-[#efa58b]">{{ job.error }}</div>
              </div>
            </div>
          </div>
        </section>
      </div>
      <div v-if="jobData?.hasMore" class="mt-4 flex flex-wrap justify-center gap-3">
        <button class="btn btn-quiet" @click="jobLimit = Math.min(jobLimit + 25, 100000)">Load more · {{ jobLimit }} of {{ jobData.queueTotal }}</button>
        <button v-if="jobData.queueTotal <= 100000" class="btn btn-quiet" @click="jobLimit = jobData.queueTotal">Show all {{ jobData.queueTotal }} unfinished</button>
      </div>
      <section v-if="history?.total" class="job-history" aria-labelledby="history-heading">
        <div class="history-header">
          <div class="queue-heading">
            <h3 id="history-heading" class="text-muted">History</h3>
            <span class="count" role="status">{{ historyRange }}</span>
          </div>
          <JobHistoryPager v-if="history.pageCount > 1" :page="history.page" :page-count="history.pageCount"
            :busy="paging" @change="changeHistoryPage" />
        </div>
        <div ref="historyBody" :aria-busy="paging" :style="{ minHeight: historyHeight + 'px' }">
          <LoadingSkeleton v-if="paging" variant="chapters" :count="Math.min(history.pageSize, history.total - (historyPage - 1) * history.pageSize)" label="Loading history" />
          <ol v-else class="surface overflow-hidden rounded-2xl">
            <li v-for="job in historyJobs" :key="job.id" class="history-row">
              <NuxtLink v-if="job.novel?.slug" :to="jobPath(job.novel)" :title="job.novel.titleOriginal" class="truncate font-medium hover:text-gold">{{ job.novel.titleOriginal }}</NuxtLink>
              <span v-else class="truncate font-medium">{{ job.novel?.titleOriginal || jobSubtitle(job) }}</span>
              <span class="badge" :class="badge(job.status)">{{ jobStatus(job) }}</span>
              <span class="truncate text-xs text-muted" :title="jobSubtitle(job)">{{ job.novel?.titleOriginal ? jobSubtitle(job) : '' }}</span>
              <time :datetime="job.completedAt || job.updatedAt || job.createdAt">{{ jobDate(job.completedAt || job.updatedAt || job.createdAt) }}</time>
              <p v-if="['UNAVAILABLE','COMPLETED_WITH_SKIPS'].includes(job.status)" class="text-xs text-muted">
                {{ job.progress }} downloaded · {{ job.total - job.progress }} unavailable at the source
              </p>
              <p v-else-if="job.error" class="line-clamp-2 text-xs text-muted">{{ job.error }}</p>
            </li>
          </ol>
        </div>
      </section>
    </section>
  </div>
</template>

<style scoped>
.queue-heading { display:flex; align-items:center; gap:7px; min-height:34px; padding:0 2px; }
.queue-heading h3 { font-size:.74rem; font-weight:650; text-transform:uppercase; letter-spacing:.1em; }
.count { font-size:.76rem; font-variant-numeric:tabular-nums; color:var(--muted); }
.job-history { margin-top:16px; }
.queue-results:empty + .job-history { margin-top:0; }
.history-header { display:flex; align-items:center; justify-content:space-between; gap:0 12px; flex-wrap:wrap; margin-bottom:4px; }
.history-header .queue-heading { flex:1 0 auto; gap:12px; }
.history-row { display:grid; align-items:center; grid-template-columns:minmax(0,1fr) auto; gap:3px 10px; padding:10px 14px; min-height:64px; }
.history-row + .history-row { border-top:1px solid var(--line); }
.history-row .badge, .history-row time { justify-self:end; }
.history-row time { font-size:.7rem; color:var(--muted); font-variant-numeric:tabular-nums; }
.history-row p { grid-column:1/-1; }
.job-history :deep(.sk-row) { min-height:64px; }
@media(max-width:550px) {
  .history-header .queue-heading { flex-basis:100%; justify-content:space-between; min-height:24px; }
  .history-header nav { width:100%; }
  .history-row { padding:9px 11px; }
}
.queue-notice { margin:6px 0 12px; font-size:.84rem; }
.resume-all, .job-action, .access-note a { display:inline-flex; justify-content:center; align-items:center; min-height:44px; gap:5px; font-size:.82rem; font-weight:600; }
.resume-all { margin-left:auto; color:var(--accent); }
.resume-all svg { fill:currentColor; stroke:none; width:16px; height:16px; }
.access-note { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:0 12px; padding:12px 14px; margin-bottom:12px; border-radius:14px; background:var(--accent-soft); font-size:.85rem; }
.access-note p { margin-top:3px; color:var(--muted); }
.access-note a { color:var(--accent); }
@media(max-width:359px){ .queue-heading h3 { letter-spacing:.02em; font-size:.7rem; } .resume-all { gap:2px; font-size:.78rem; } }
</style>
