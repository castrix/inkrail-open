<script setup lang="ts">
const expanded = ref(false)
const { data, error, refresh } = useLazyFetch<any>('/api/jobs/active', { server: false, key: 'active-work', query:{ estimates:computed(() => expanded.value ? '1' : '0') } })
provideQueueClock(() => data.value?.estimate)
useVisiblePolling(() => refresh(), 10000)

const jobs = computed<any[]>(() => data.value?.items || [])
const counts = computed(() => data.value?.counts || { translation: 0, novel: 0, manga: 0, torrent: 0, image: 0 })
const downloads = computed(() => counts.value.novel + counts.value.manga + counts.value.torrent)

function typeLabel(job: any) {
  if (job.type === 'DOWNLOAD_ARCHIVE') return 'Archive download'
  if (job.type === 'TRANSLATE_METADATA') return 'Title translation'
  if (job.type === 'TRANSLATE_CHAPTER') return 'Translating'
  if (job.type === 'EXTRACT_ENTITIES') return 'Dictionary scan'
  if (job.novel?.mediaType === 'REELS') return 'Clip download'
  if (job.type === 'DOWNLOAD_MANGA') return 'Manga download'
  if (job.type === 'DOWNLOAD_TORRENT') return 'Torrent download'
  if (job.type === 'GENERATE_CHARACTER_IMAGE') return 'Character art'
  if (job.type === 'DETECT_CHARACTER_SKINS') return 'Skin detection'
  return 'Novel download'
}

function title(job: any) {
  if (job.chapter) return job.chapter.titleTranslated || job.chapter.titleOriginal
  return job.novel?.titleOriginal || 'Unknown title'
}

function percent(job: any) {
  return job.total ? Math.min(100, Math.round(job.progress / job.total * 100)) : 0
}
</script>

<template>
  <div class="shrink-0">
    <Transition enter-active-class="transition duration-150" enter-from-class="translate-y-2 opacity-0" leave-active-class="transition duration-100" leave-to-class="translate-y-2 opacity-0">
      <section v-if="expanded" id="reader-active-jobs" class="absolute bottom-full right-0 mb-2 w-full max-w-[360px] text-[#f4efe3] overflow-hidden rounded-2xl border border-white/10 bg-[#151713]/95 shadow-2xl backdrop-blur-xl">
        <div class="flex items-center justify-between border-b border-white/10 px-4 py-3">
          <div><div class="text-sm font-semibold">Active work</div><div class="mt-0.5 text-[10px] text-muted">Active, queued and paused work</div></div>
          <button class="rounded-lg px-2 py-1 text-xs text-muted hover:bg-white/5 hover:text-white" aria-label="Close active jobs" @click="expanded = false"><ActionIcon name="clear" /></button>
        </div>
        <div class="flex flex-wrap gap-2 border-b border-white/8 px-4 py-2 text-[10px]">
          <span class="rounded-full bg-gold/10 px-2 py-1 text-gold">{{ counts.translation }} translating</span>
          <span class="rounded-full bg-white/5 px-2 py-1 text-muted">{{ counts.novel }} novel</span>
          <span class="rounded-full bg-white/5 px-2 py-1 text-muted">{{ counts.manga }} manga</span>
          <span v-if="counts.torrent" class="rounded-full bg-white/5 px-2 py-1 text-muted">{{ counts.torrent }} torrent</span>
          <span v-if="counts.image" class="rounded-full bg-white/5 px-2 py-1 text-muted">{{ counts.image }} art</span>
        </div>
        <div v-if="data?.estimate" class="px-4 pt-2"><QueueTime :summary="data.estimate" /></div>
        <div class="max-h-[55vh] overflow-y-auto p-2">
          <p v-if="error && !data" role="alert" class="p-3">Could not load active work.</p>
          <LoadingSkeleton v-else-if="!data" variant="jobs" :count="2" label="Loading jobs" />
          <div v-else-if="!jobs.length" class="px-4 py-8 text-center text-xs text-muted">No active or queued work.</div>
          <div v-for="job in jobs" :key="job.id" class="mb-1 rounded-xl border p-3 last:mb-0" :class="job.status === 'WAITING_FOR_ACCESS' ? 'border-amber-400/25 bg-amber-400/[.06]' : 'border-gold/20 bg-gold/[.055]'">
            <div class="flex items-start gap-2">
              <span class="mt-1 h-2 w-2 shrink-0 rounded-full" :class="job.status === 'WAITING_FOR_ACCESS' ? 'bg-amber-400' : 'animate-pulse bg-gold'" />
              <div class="min-w-0 flex-1">
                <div class="flex items-center justify-between gap-2"><span class="text-[10px] font-semibold uppercase tracking-[.12em] text-muted">{{ typeLabel(job) }}</span><span class="text-[10px]" :class="job.status === 'WAITING_FOR_ACCESS' ? 'text-amber-300' : 'text-gold'">{{ job.status.replaceAll('_', ' ') }}</span></div>
                <div class="mt-1 truncate text-xs font-medium">{{ title(job) }}</div>
                <div class="mt-0.5 truncate text-[10px] text-muted">{{ job.novel?.titleOriginal }}</div><p v-if="!data?.translationEnabled && ['TRANSLATE_CHAPTER', 'TRANSLATE_METADATA', 'EXTRACT_ENTITIES', 'REPAIR_TRANSLATION'].includes(job.type)" class="mt-2 text-xs text-gold">Translation is disabled. Set INKRAIL_ENABLE_TRANSLATION=true in tray Settings → Edit configuration, then apply configuration and restart.</p>
              </div>
            </div>
            <div class="mt-2 flex items-center gap-2">
              <div class="h-1 flex-1 overflow-hidden rounded-full bg-white/8"><div class="h-full rounded-full bg-gold transition-all" :class="job.status !== 'WAITING_FOR_ACCESS' && !job.progress ? 'w-1/3 animate-pulse' : ''" :style="job.progress ? { width: `${percent(job)}%` } : undefined" /></div>
              <span class="w-14 text-right text-[10px] text-muted">{{ job.progress }}/{{ job.total }}</span>
            </div>
            <QueueTime v-if="job.estimate" :job="job.estimate" :type="job.type" />
          </div>
        </div>
        <NuxtLink to="/admin" class="block border-t border-white/8 px-4 py-3 text-center text-xs font-semibold text-gold hover:bg-white/[.03]" @click="expanded = false">Open Workspace<span v-if="data?.total > jobs.length"> · all {{ data.total }} jobs</span></NuxtLink>
      </section>
    </Transition>
    <button class="worker-summary" :aria-expanded="expanded" :aria-controls="expanded ? 'reader-active-jobs' : undefined"
      :aria-label="`Active jobs: ${data?.total ?? 0} total, ${data?.queued ?? 0} queued, ${data?.blocked ?? 0} paused, ${counts.translation} translating, ${downloads} downloading`"
      @click="expanded = !expanded">
      <span class="worker-total" aria-hidden="true"><ActionIcon name="sort" class="text-sm" /><b>{{ data?.total ?? 0 }}</b></span>
      <span class="worker-counters" aria-hidden="true">
        <span>Q <b>{{ data?.queued ?? 0 }}</b></span><span>P <b>{{ data?.blocked ?? 0 }}</b></span>
        <span>T <b>{{ counts.translation }}</b></span><span>D <b>{{ downloads }}</b></span>
      </span>
    </button>
  </div>
</template>

<style scoped>
.worker-summary { display:flex; align-items:center; gap:6px; height:44px; border-radius:.55rem; padding:0 6px; background:var(--panel-soft); color:var(--accent); font:600 11px/1.2 system-ui; font-variant-numeric:tabular-nums; }
.worker-total { display:grid; justify-items:center; align-content:center; padding-right:5px; border-right:1px solid #575163; }
.worker-counters { display:grid; grid-template-columns:auto auto; gap:2px 6px; text-align:left; white-space:nowrap; }
.worker-counters b { color:var(--text); }
@media(max-width:379px) { .worker-counters { display:none; } .worker-total { padding:0; border:0; } .worker-summary { justify-content:center; } }
</style>
