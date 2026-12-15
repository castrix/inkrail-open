<script setup lang="ts">
import { finishTime, remainingTime, type JobEstimate, type QueueEstimate } from '~/shared/utils/job-eta'
const props = defineProps<{ summary?:QueueEstimate, job?:JobEstimate, type?:string }>()
const now = inject<Ref<number>>('queue-clock')!
const finish = computed(() => props.summary?.finishAt || props.job?.finishAt)
const active = computed(() => !!finish.value && finish.value > now.value)
const speed = computed(() => {
  const unit = props.type === 'SCRAPE_CHAPTERS' ? 'ch' : props.type === 'DOWNLOAD_MANGA' ? 'page' : ''
  return unit && props.job?.basis === 'live' && props.job.unitMs
    ? (props.job.unitMs/1000).toFixed(1) + 's/' + unit : ''
})
const unknown = computed(() => {
  if (finish.value) return 'Updating…'
  switch (props.job?.basis) {
    case 'paused': return 'No worker allocated'
    case 'finishing': return 'Finishing…'
    case 'stalled': return 'Waiting for progress'
    default: return 'Estimating…'
  }
})
</script>

<template>
  <div v-if="summary && (summary.timed || summary.measuring || summary.blocked)" class="queue-time">
    <div class="headline">
      <strong><ActionIcon name="clock" />{{ summary.timed && (summary.measuring || summary.blocked) ? summary.timed + (summary.timed === 1 ? ' timed job' : ' timed jobs') : 'All queues' }}</strong>
      <span v-if="finish && active" class="timing">~{{ remainingTime(finish, now) }} left <span>· {{ finishTime(finish, now) }}</span></span>
      <span v-else>{{ summary.measuring || summary.timed ? unknown : 'Waiting for action' }}</span>
    </div>
    <div v-if="(summary.measuring || summary.blocked) && (summary.timed || (summary.blocked && summary.measuring))" class="excluded">
      <span v-if="summary.measuring">{{ summary.measuring }} estimating</span>
      <span v-if="summary.blocked">{{ summary.blocked }} on hold</span>
    </div>
  </div>
  <div v-else-if="job" class="job-time">
    <ActionIcon name="clock" />
    <template v-if="finish && active">
      <span class="timing">~{{ remainingTime(finish, now) }} left</span>
      <span>· {{ finishTime(finish, now) }}</span><span v-if="speed" class="speed">· {{ speed }}</span>
    </template>
    <span v-else>{{ unknown }}</span>
  </div>
</template>

<style scoped>
.queue-time,.job-time { font-variant-numeric:tabular-nums; color:var(--muted); line-height:1.4; font-size:.76rem; }
.queue-time { margin:-.35rem 0 .75rem; }
.headline,.headline strong,.excluded,.job-time { display:flex; flex-wrap:wrap; align-items:center; gap:3px 6px; }
.headline { justify-content:space-between; }
.headline strong { font-weight:550; color:var(--text); }
svg { width:15px; height:15px; color:var(--accent); flex-shrink:0; }
.timing { color:#92e0c6; white-space:nowrap; font-weight:600; }
.timing span { color:var(--muted); font-weight:400; }
.job-time { min-width:0; gap:2px 4px; font-size:.73rem; padding-block:4px; }
.job-time svg { width:13px; height:13px; color:currentColor; }
.excluded { justify-content:flex-end; gap:2px 10px; font-size:.72rem; margin-top:3px; }
@media (max-width:379px) { .speed { display:none; } }
</style>
