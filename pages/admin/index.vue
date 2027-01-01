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
const requestedQueue = useRoute().query.queue
const linkedQueue = defaultTabs.find(tab=>tab.id===requestedQueue)?.id
const jobCategory = ref<QueueTab>(linkedQueue ?? lastQueue.value ?? firstQueue())
const route = useRoute()
const historyNovel = computed(()=>jobCategory.value==='image' && typeof route.query.historyNovel==='string'
  && /^[\w-]{1,128}$/.test(route.query.historyNovel) ? route.query.historyNovel : undefined)
// On client navigation the initial responses may arrive in either order.
// Subsequent polling reorders the buttons without switching the open queue.
watch(() => !!features.value && !!activeJobData.value, (ready: boolean) => {
  if (ready && !lastQueue.value && !linkedQueue) jobCategory.value = firstQueue()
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
  query: { category: jobCategory, limit: jobLimit, historyPage, historyNovel }
})
// A history page turn should only replace History, including during a slow
// request or a failed refresh. Never render another tab's rows here.
const lastResponse = shallowRef<QueueResult>()
watch(response, (data: QueueResult | undefined | null) => {
  if (!data || data.category !== jobCategory.value) return
  lastResponse.value = data
  historyPage.value = data.history.page
}, { immediate: true })
provideQueueClock(() => lastResponse.value?.estimate)
const queueCounts = computed(() => lastResponse.value?.counts)
const jobData = computed(() => lastResponse.value?.category === jobCategory.value ? lastResponse.value : undefined)
const jobs = computed<QueueJob[]>(() => jobData.value?.items || [])
const historyJobs = computed(() => jobs.value.filter((job: QueueJob) => finishedJobStates.includes(job.status)))
const history = computed(() => jobData.value?.history)
const paging = computed(() => !!history.value && historyPage.value !== history.value.page && !jobsError.value)
const historyRange = computed(() => {
  if (!history.value || !history.value.total) return ''
  const { page, pageSize, total } = history.value
  const first = (page - 1) * pageSize + 1
  const last = first + historyJobs.value.length - 1
  const range = first === last ? [first] : [first, last]
  return range.map(n => n.toLocaleString('en-US')).join('–') + ' of ' + total.toLocaleString('en-US')
})
async function refreshQueue() { await Promise.all([refreshJobs(), refreshActive()]) }
useVisiblePolling(refreshQueue, 5000)
// A stop is cooperative. Refresh promptly while a worker is winding down.
useVisiblePolling(() => {
  if (jobData.value?.stopping && !pending.value && !jobsError.value) {
    return Promise.all([refreshJobs({dedupe:'defer'}), refreshActive({dedupe:'defer'})])
  }
}, 1500)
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
  if (novel.mediaType === 'REELS') return '/reels/' + novel.slug
  return novel.mediaType === 'MANGA' ? `/manga/${novel.slug}` : `/novels/${novel.slug}`
}

function jobTitle(job: QueueJob) {
  return (job.type==='GENERATE_CHARACTER_IMAGE' && job.novel?.titleTranslated) || job.novel?.titleOriginal
}

function jobSubtitle(job: QueueJob) {
  if (job.art) return `${job.art.name} · Ch. ${job.art.position} · ${job.art.action}`
  if (job.chapter) return `${job.type === 'EXTRACT_ENTITIES' ? 'Dictionary · ' : job.type === 'REPAIR_TRANSLATION' ? 'Name repair · ' : ''}Chapter ${job.chapter.position} · ${job.chapter.titleTranslated || job.chapter.titleOriginal}`
  if (job.type === 'TRANSLATE_METADATA') return 'Translating title and details into Indonesian'
  if (job.type === 'RECONCILE_DICTIONARY') return 'Canonicalizing names and translating dictionary descriptions'
  if (job.novel?.mediaType === 'REELS') return 'Clip download'
  if (job.type === 'DOWNLOAD_MANGA' && torrentFallbackReason(job.payload)) return 'Direct images · Torrent unavailable'
  if (job.type === 'DOWNLOAD_MANGA') return 'Manga page download'
  if (job.type === 'DOWNLOAD_TORRENT') return 'Torrent manga download'
  if (job.type === 'DOWNLOAD_ARCHIVE') return 'Archive download (progress in KB)'
  if (job.type === 'SCRAPE_CHAPTERS') return 'Novel chapter download'
  if (job.type === 'GENERATE_CHARACTER_IMAGE') return 'Character image generation'
  if (job.type === 'DETECT_CHARACTER_SKINS') return 'Character skin detection'
  return 'Chapter translation'
}

function jobDate(value: string) {
  return new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Jakarta' }).format(new Date(value))
}

function showProgress(job: QueueJob) {
  return job.isWorking || job.total > 1 || job.progress > 0
}

function jobStatus(job: QueueJob) {
  if (job.status === 'COMPLETED_WITH_SKIPS') return 'With skips'
  if (job.status === 'CANCEL_REQUESTED' && !job.cancelKey) return 'Stopping…'
  return !job.isWorking && ['RUNNING', 'CANCEL_REQUESTED'].includes(job.status) ? 'INTERRUPTED' : job.status.replaceAll('_', ' ')
}

type CancelGroup = keyof QueueResult['cancelGroups']
type CancelSelection = {
  category: QueueTab
  tab: string
  count: number
  key: string
  job?: QueueJob
  group?: CancelGroup
  hasScan: boolean
  external: boolean
}
const cancelTarget = shallowRef<CancelSelection>()
const logTarget = shallowRef<QueueJob>()
const sectionGroups: Record<string, CancelGroup> = { attention:'failed', queued:'queued', working:'running' }
const groupLabels: Record<CancelGroup, string> = { failed:'Cancel failed', queued:'Cancel queued', running:'Cancel running' }
const groupDescriptions: Record<CancelGroup, string> = { failed:'failed', queued:'queued', running:'running' }
const tabLabel = computed(() => defaultTabs.find(tab => tab.id === jobCategory.value)!.label)
function sectionAction(section: string) {
  const group = sectionGroups[section]
  const data = jobData.value?.cancelGroups?.[group]
  return data && data.count > (group === 'failed' ? 0 : 1) ? { group, ...data } : null
}
function chooseCancel(selection: QueueJob | string) {
  if (pending.value || !jobData.value) return
  const category = jobCategory.value
  const tab = tabLabel.value
  if (typeof selection === 'string') {
    const action = sectionAction(selection)
    if (action) cancelTarget.value = { category, tab, ...action }
  } else if (selection.cancelKey) {
    cancelTarget.value = { category, tab, count:1, key:selection.cancelKey, job:selection,
      hasScan:selection.type === 'EXTRACT_ENTITIES', external:['DOWNLOAD_TORRENT','DOWNLOAD_ARCHIVE'].includes(selection.type) }
  }
}
const targetLabel = computed(() => {
  const target: CancelSelection | undefined = cancelTarget.value
  if (!target) return ''
  if (target.job) return jobTitle(target.job) || jobSubtitle(target.job)
  if (!target.group) return ''
  return target.count.toLocaleString('en-US') + ' ' + groupDescriptions[target.group] + (target.count === 1 ? ' job' : ' jobs')
})
const targetRunning = computed(() => cancelTarget.value?.group === 'running' || cancelTarget.value?.job?.status === 'RUNNING')
async function confirmCancel() {
  const target: CancelSelection | undefined = cancelTarget.value
  if (!target || pending.value) return
  pending.value = 'cancel'
  message.value = error.value = ''
  try {
    const result = await $fetch('/api/jobs/cancel', { method:'POST', body:{
      category:target.category, key:target.key, ...(target.job ? { id:target.job.id } : { group:target.group })
    } })
    const count = (n: number) => n.toLocaleString('en-US') + (n === 1 ? ' job' : ' jobs')
    message.value = [
      result.canceled && 'Canceled ' + count(result.canceled) + '.',
      result.cancellationRequested && 'Requested cancellation for ' + count(result.cancellationRequested) + '.',
      result.paused && 'Paused ' + count(result.paused) + ' waiting for a dictionary scan.'
    ].filter(Boolean).join(' ')
    historyPage.value = 1
  } catch (e: any) {
    error.value = e.data?.statusMessage || 'Could not cancel the selection. Check the queue and try again.'
  } finally {
    cancelTarget.value = undefined
    await refreshQueue()
    pending.value = ''
  }
}

async function act(event: MouseEvent, action: 'resume' | 'all', id = '') {
  if (pending.value || !jobData.value) return
  const category = jobCategory.value
  const launch = prepareFlight('workspace', event)
  pending.value = id || 'all'
  error.value = message.value = ''
  try {
    const result = action === 'all'
      ? await $fetch('/api/jobs/resume-all', { method: 'POST', body: { category } })
      : await $fetch(`/api/jobs/${id}/resume`, { method: 'POST' })
    const n = result.resumed
    if (n > 0) launch()
    message.value = (n ? `Resumed ${n} job${n === 1 ? '' : 's'}.` : 'No jobs to resume.') +
      (result.skipped ? ` ${result.skipped} skipped.` : '')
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
      <div><strong>Downloads waiting for access</strong><p>Finish verification in Browser sessions, then resume the waiting jobs. The browser window can stay closed.</p></div>
      <NuxtLink :to="sessionLink"><ActionIcon name="browser" /> Browser sessions</NuxtLink>
    </div>

    <p v-if="features && !features.translation" class="mt-5 rounded-xl border border-gold/30 p-4 text-sm">Translation is disabled. Downloads still work. Existing translation jobs wait until you set INKRAIL_ENABLE_TRANSLATION=true in tray Settings → Edit configuration, then apply configuration and restart.</p>
    <WorkerSettings @activity="refreshQueue" />
    <section class="workspace-queue mt-5">
      <div class="mb-4 flex items-end justify-between gap-4"><h2 class="font-serif text-3xl font-semibold">Queue</h2><button class="text-sm text-gold" @click="refreshQueue" :disabled="!!pending"><ActionIcon name="retry" /> Refresh</button></div>
      <QueueTime :summary="lastResponse?.estimate" />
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
            <div v-if="(section.id === 'attention' && jobData?.resumable) || sectionAction(section.id)" class="queue-bulk">
              <button v-if="section.id === 'attention' && jobData?.resumable" type="button" class="resume-all"
                :disabled="!!pending" @click="act($event, 'all')" aria-label="Resume all">
                <ActionIcon name="play" /> {{ pending === 'all' ? 'Resuming…' : 'Resume all' }}
                <span v-if="jobData.resumable !== jobData.attention && !pending">({{ jobData.resumable }})</span>
              </button>
              <button v-if="sectionAction(section.id)" type="button" class="job-action cancel-action"
                :disabled="!!pending" @click="chooseCancel(section.id)">
                <ActionIcon name="stop" /> {{ groupLabels[sectionGroups[section.id]] }}
              </button>
            </div>
          </div>
          <p v-if="section.id === 'attention' && !section.jobs.length" class="queue-notice text-muted">Load more to see individual jobs.</p>
          <div v-else class="surface overflow-hidden rounded-2xl">
            <div v-for="job in section.jobs" :key="job.id" class="queue-row grid gap-3 border-b px-4 py-4 last:border-0 sm:px-5 md:grid-cols-[minmax(0,1fr)_auto_190px] md:items-center" :class="section.id === 'working' ? 'border-gold/15 bg-gold/[.055] ring-1 ring-inset ring-gold/20' : 'border-white/10'">
              <div class="min-w-0">
                <div class="flex items-center gap-2"><span v-if="section.id === 'working'" class="h-2 w-2 shrink-0 animate-pulse rounded-full bg-gold" /><NuxtLink v-if="job.novel?.slug" :to="jobPath(job.novel)" class="truncate font-medium hover:text-gold">{{ jobTitle(job) }}</NuxtLink><span v-else class="truncate font-medium">Pending title</span></div>
                <div class="mt-1 truncate text-xs text-muted">{{ jobSubtitle(job) }}</div>
                <div class="mt-1 flex items-center gap-2 text-[10px] text-muted"><span>Queued {{ jobDate(job.createdAt) }}</span><span v-if="job.status === 'PENDING' && job.priority" class="rounded-full bg-gold/10 px-1.5 py-0.5 font-semibold text-gold">Priority</span></div>
              </div>
              <div class="queue-controls">
                <span class="badge" :class="badge(jobStatus(job) === 'INTERRUPTED' ? 'INTERRUPTED' : job.status)">{{ jobStatus(job) }}</span>
                <div class="row-buttons">
                  <button v-if="job.canResume" type="button" class="job-action text-gold" :disabled="!!pending" @click="act($event, 'resume', job.id)">
                    <ActionIcon name="play" class="play-icon" /> {{ pending === job.id ? 'Resuming…' : 'Resume' }}
                  </button>
                  <NuxtLink v-else-if="section.id === 'attention' && ['SCRAPE_CHAPTERS','DOWNLOAD_MANGA','DOWNLOAD_TORRENT'].includes(job.type) && !['RUNNING','CANCEL_REQUESTED'].includes(job.status)" class="job-action text-gold" to="/extensions">Check source</NuxtLink>
                  <button v-if="job.cancelKey" type="button" class="job-action cancel-action" :disabled="!!pending"
                    :title="'Cancel ' + jobSubtitle(job)" @click="chooseCancel(job)">
                    <ActionIcon name="stop" /> Cancel
                  </button>
                </div>
              </div>
              <div v-show="showProgress(job) || job.estimate || job.error || section.id === 'attention' || job.attempts > 1" class="min-w-0">
                <template v-if="showProgress(job)">
                  <div class="mb-1 flex justify-between text-[11px] text-muted"><span>{{ job.progress }}/{{ job.total }}</span><span>{{ job.total ? Math.round(job.progress / job.total * 100) : 0 }}%</span></div>
                  <div class="h-1.5 overflow-hidden rounded-full bg-white/10"><div class="h-full bg-gold transition-all" :class="section.id === 'working' && !job.progress ? 'w-1/3 animate-pulse' : ''" :style="section.id === 'working' && !job.progress ? undefined : { width: (job.total ? Math.min(100, job.progress / job.total * 100) : 0) + '%' }" /></div>
                </template>
                <div v-if="job.estimate || section.id === 'attention' || job.error || job.attempts > 1" class="queue-log">
                  <p v-if="job.error" class="line-clamp-2 text-xs text-[#efa58b]">{{ job.error }}</p>
                  <QueueTime v-else-if="job.estimate" :job="job.estimate" :type="job.type" />
                  <span v-else-if="job.attempts > 1" class="text-xs text-muted">Attempt {{ job.attempts }}</span>
                  <button v-if="section.id === 'attention' || job.error || job.attempts > 1" type="button" aria-haspopup="dialog" class="job-action" @click="logTarget = job"><ActionIcon name="list" /> Logs</button>
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>
      <div v-if="jobData?.hasMore" class="mt-4 flex flex-wrap justify-center gap-3">
        <button class="btn btn-quiet" @click="jobLimit = Math.min(jobLimit + 25, 100000)">Load more · {{ jobLimit }} of {{ jobData.queueTotal }}</button>
        <button v-if="jobData.queueTotal <= 100000" class="btn btn-quiet" @click="jobLimit = jobData.queueTotal">Show all {{ jobData.queueTotal }} unfinished</button>
      </div>
      <section v-if="history && (history.total || historyNovel)" class="job-history" aria-labelledby="history-heading">
        <div v-if="historyNovel" class="mb-2 flex items-center justify-between gap-2 text-xs">
          <span class="truncate text-muted">{{ historyJobs[0] ? jobTitle(historyJobs[0]) : 'No art history for this novel' }}</span>
          <NuxtLink class="shrink-0 text-gold" to="/admin?queue=image" @click="historyPage = 1">All novels</NuxtLink>
        </div>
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
              <NuxtLink v-if="job.novel?.slug" :to="jobPath(job.novel)" :title="jobTitle(job)" class="truncate font-medium hover:text-gold">{{ jobTitle(job) }}</NuxtLink>
              <span v-else class="truncate font-medium">{{ jobTitle(job) || jobSubtitle(job) }}</span>
              <span class="badge" :class="badge(job.status)">{{ jobStatus(job) }}</span>
              <span class="truncate text-xs text-muted" :title="jobSubtitle(job)">{{ jobTitle(job) ? jobSubtitle(job) : '' }}</span>
              <time :datetime="job.completedAt || job.updatedAt || job.createdAt">{{ jobDate(job.completedAt || job.updatedAt || job.createdAt) }}</time>
              <div v-if="job.error || job.attempts > 1 || ['UNAVAILABLE','COMPLETED_WITH_SKIPS'].includes(job.status)" class="queue-log">
                <p v-if="['UNAVAILABLE','COMPLETED_WITH_SKIPS'].includes(job.status)" class="text-xs text-muted">
                  {{ job.progress }} downloaded · {{ job.total - job.progress }} unavailable at the source
                </p>
                <p v-else-if="job.error" class="line-clamp-2 text-xs text-muted">{{ job.error }}</p>
                <span v-else class="text-xs text-muted">{{ job.attempts }} attempts</span>
                <button type="button" aria-haspopup="dialog" class="job-action" @click="logTarget = job"><ActionIcon name="list" /> Logs</button>
              </div>
            </li>
          </ol>
        </div>
      </section>
    </section>
    <JobLogDialog v-if="logTarget" :key="logTarget.id" :id="logTarget.id" :title="jobTitle(logTarget) || jobSubtitle(logTarget)"
      :subtitle="jobTitle(logTarget) ? jobSubtitle(logTarget) : ''" @close="logTarget = undefined" />
    <AppDialog v-if="cancelTarget" :title="cancelTarget.count === 1 ? 'Cancel job?' : 'Cancel jobs?'" @close="!pending && (cancelTarget = undefined)">
      <div class="cancel-preview">
        <svg aria-hidden="true" viewBox="0 0 64 60" fill="none" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round">
          <g class="cancel-pages">
            <rect x="5" y="14" width="34" height="37" rx="6" transform="rotate(-12 5 14)" fill="#594c68" stroke="#b59ecb" />
            <rect x="17" y="6" width="34" height="41" rx="6" fill="#ffe0c3" stroke="#332337" />
            <path d="M24 16h17m-17 7h12m-12 7h6" stroke="#85615c" />
            <path d="m25 4 4 4 4-4v14l-4-3-4 3Z" fill="#ee9574" stroke="none" transform="translate(11 -1)" />
          </g>
          <g class="cancel-mark">
            <circle cx="45" cy="40" r="15" fill="#ffaaa2" stroke="#322133" />
            <path d="m40 35 10 10m0-10L40 45" stroke="#512b37" stroke-width="3.5" />
          </g>
        </svg>
        <div class="min-w-0">
          <span>{{ cancelTarget.tab }}</span>
          <strong>{{ targetLabel }}</strong>
          <small v-if="cancelTarget.job?.novel">{{ jobSubtitle(cancelTarget.job) }}</small>
        </div>
      </div>
      <div class="cancel-explanation">
        <p v-if="cancelTarget.group === 'failed'">Only failed jobs in this tab will move to History. Other jobs will stay in the queue.</p>
        <p v-else-if="targetRunning">Inkrail will stop at the next safe point. Work already in progress may finish first.</p>
        <p v-else-if="cancelTarget.group === 'queued'">Only queued jobs in this tab will move to History. Running jobs will continue.</p>
        <p v-else>This job will move to History.</p>
        <p>Saved downloads and translations will stay in your library.</p>
        <p v-if="cancelTarget.hasScan">Translations waiting for a canceled scan will pause until you resume them.</p>
        <p v-if="cancelTarget.external && targetRunning">Transfers in other apps can continue independently.</p>
      </div>
      <div class="cancel-choices">
        <button class="btn btn-quiet" :disabled="!!pending" @click="cancelTarget = undefined">Go back</button>
        <button class="btn confirm-cancel" :disabled="!!pending" @click="confirmCancel">
          <ActionIcon name="stop" /> {{ pending === 'cancel' ? 'Canceling…' : cancelTarget.count === 1 ? 'Cancel job' : 'Cancel ' + cancelTarget.count.toLocaleString('en-US') + ' jobs' }}
        </button>
      </div>
    </AppDialog>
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
.queue-log { grid-column:1/-1; display:flex; align-items:center; gap:4px 8px; margin:1px -6px -6px 0; }
.queue-log p { margin-top:0; overflow-wrap:anywhere; }
.queue-log button { margin-left:auto; flex-shrink:0; color:var(--accent); }
.history-row .queue-log { margin-block:-4px; }
.job-history :deep(.sk-row) { min-height:64px; }
@media(max-width:550px) {
  .history-header .queue-heading { flex-basis:100%; justify-content:space-between; min-height:24px; }
  .history-header nav { width:100%; }
  .history-row { padding:9px 11px; }
}
.queue-notice { margin:6px 0 12px; font-size:.84rem; }
.resume-all, .job-action, .access-note a { display:inline-flex; justify-content:center; align-items:center; min-height:44px; gap:5px; font-size:.82rem; font-weight:600; }
.resume-all svg { fill:currentColor; stroke:none; width:16px; height:16px; }
.access-note { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:0 12px; padding:12px 14px; margin-bottom:12px; border-radius:14px; background:var(--accent-soft); font-size:.85rem; }
.access-note p { margin-top:3px; color:var(--muted); }
.access-note a { color:var(--accent); }
.queue-heading { flex-wrap:wrap; row-gap:0; }
.queue-heading h3 { flex-shrink:0; }
.queue-bulk, .row-buttons { display:flex; align-items:center; gap:6px; }
.queue-bulk { margin-left:auto; }
.job-action, .resume-all { min-width:44px; padding:0 8px; border-radius:12px; touch-action:manipulation; }
.job-action svg { width:17px; height:17px; }
.job-action .play-icon { fill:currentColor; stroke:none; }
.job-action:active, .resume-all:active, .cancel-choices button:active { transform:scale(.96); }
.resume-all, button.job-action.text-gold { color:#92dbc8; }
.cancel-action { color:#ffaba9; }
.queue-controls { display:flex; gap:10px; align-items:center; justify-content:flex-end; }
.row-buttons .job-action { position:relative; isolation:isolate; font-size:.8rem; }
.row-buttons .job-action::before { content:''; position:absolute; inset:5px 0; background:currentColor; opacity:.08; border-radius:10px; z-index:-1; }
.row-buttons .cancel-action svg { width:18px; height:18px; }
.queue-notice { overflow-wrap:anywhere; }
.cancel-preview { display:flex; align-items:center; gap:12px; padding:12px; border-radius:16px; border:1px solid var(--line); background:var(--panel-soft); }
.cancel-preview svg { width:54px; flex:none; }
.cancel-preview span, .cancel-preview small { display:block; font-size:.8rem; color:var(--muted); overflow-wrap:anywhere; }
.cancel-preview strong { display:-webkit-box; -webkit-line-clamp:3; -webkit-box-orient:vertical; overflow:hidden; overflow-wrap:anywhere; margin:2px 0; font-size:1rem; font-weight:650; line-height:1.35; }
.cancel-explanation { margin:16px 0 18px; font-size:.92rem; line-height:1.5; }
.cancel-explanation p + p { margin-top:6px; color:var(--muted); }
.cancel-choices { display:grid; grid-template-columns:minmax(5rem,1fr) minmax(0,1.55fr); gap:9px; }
.cancel-choices button { padding-inline:6px; min-height:46px; overflow-wrap:anywhere; }
.confirm-cancel { color:#301723; background:#ffaba9; border-color:transparent; }
@media (hover:hover) {
  .job-action:hover, .resume-all:hover { background:rgb(255 255 255/.055); }
}
@media (prefers-reduced-motion:no-preference) {
  .job-action, .resume-all, .cancel-choices button { transition:transform .14s ease-out, background-color .14s ease; }
  .cancel-mark { transform-origin:45px 40px; animation:cancel-mark-in .32s cubic-bezier(.2,.78,.27,1.25) both; }
  .cancel-pages { transform-origin:30px 26px; animation:cancel-pages-in .26s ease-out both; }
}
@keyframes cancel-mark-in { from { transform:translate(0,-4px) scale(.55) rotate(-25deg); opacity:0; } }
@keyframes cancel-pages-in { from { transform:translate(-5px,0) rotate(-9deg); opacity:.4; } }
@media (max-width:767px) {
  .queue-row > .queue-controls { flex-direction:column; align-items:flex-end; gap:0; }
  .queue-bulk { gap:4px; }
  .queue-bulk button { padding:0 7px; font-size:.81rem; }
  .row-buttons { gap:4px; }
  .row-buttons .job-action { padding:0 6px; font-size:.76rem; gap:3px; }
  .row-buttons .job-action svg { width:15px; height:15px; }
}
@media (max-width:480px) {
  .queue-bulk:has(button + button) { width:100%; display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-bottom:5px; }
  .queue-bulk:has(button + button) button { background:color-mix(in srgb, currentColor 9%, var(--panel)); margin:0; }
}
@media (max-width:379px) {
  .row-buttons .job-action:has(svg) { padding:0 5px; }
  .row-buttons .job-action svg { display:none; }
  .queue-heading h3 { letter-spacing:.02em; font-size:.7rem; }
  .queue-bulk button { gap:4px; font-size:.76rem; }
}
@media (prefers-reduced-motion:reduce) {
  .job-action:active, .resume-all:active, .cancel-choices button:active { transform:none; }
}
</style>
