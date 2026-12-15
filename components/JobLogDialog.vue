<script setup lang="ts">
import type { jobLog } from '~/server/services/job-log'

const props = defineProps<{ id:string, title:string, subtitle:string }>()
defineEmits<{ close:[] }>()
type Log = NonNullable<Awaited<ReturnType<typeof jobLog>>>
const { data:log, status, error, refresh } = useLazyFetch<Log>('/api/jobs/' + encodeURIComponent(props.id) + '/logs', {
  server:false, deep:false, retry:0, getCachedData:() => undefined
})
const clock = new Intl.DateTimeFormat('en-GB', {
  day:'numeric', month:'short', hour:'2-digit', minute:'2-digit', second:'2-digit', timeZone:'Asia/Jakarta'
})
const time = (iso:string) => clock.format(new Date(iso))
const label = (value:string) => value.charAt(0) + value.slice(1).toLowerCase().replaceAll('_', ' ')
const running = computed(() => ['RUNNING','PENDING','CANCEL_REQUESTED'].includes(log.value?.current.status || ''))
useVisiblePolling(() => {
  if (running.value && status.value !== 'pending') return refresh({ dedupe:'defer' })
}, 10000)
</script>

<template>
  <AppDialog title="Job logs" @close="$emit('close')">
    <div class="job-log">
      <header>
        <strong>{{ title }}</strong>
        <p>{{ subtitle }}</p>
      </header>
      <p v-if="error" role="alert">Couldn’t load the log. <button class="text-gold" @click="refresh()">Retry</button></p>
      <LoadingSkeleton v-else-if="!log" variant="jobs" :count="2" label="Loading job logs" />
      <template v-if="log">
        <div v-if="log.source" class="origin">
          <span>{{ log.source }}</span>
          <NuxtLink v-if="log.pacing !== null" to="/download-settings" aria-label="Open download settings">
            Pacing now <b>{{ log.pacing ? 'On' : 'Off' }}</b><ActionIcon name="next" />
          </NuxtLink>
        </div>
        <div class="timeline-head"><h3>Activity</h3><span>Jakarta · WIB</span></div>
        <ol class="timeline">
          <li v-for="(entry,index) in [log.current, ...log.previous]" :key="entry.updated + index" :class="{ latest:!index, ok:!entry.message }">
            <div class="event">
              <strong>{{ label(entry.status) }}</strong>
              <time :datetime="entry.updated">{{ time(entry.updated) }}</time>
            </div>
            <p class="numbers">
              <span v-if="entry.number">Attempt {{ entry.number }}</span>
              <span v-if="entry.total > 1">{{ entry.progress }} / {{ entry.total }}</span>
            </p>
            <p v-if="entry.message" class="reason">{{ entry.message }}</p>
            <p v-if="entry.status === 'RATE_LIMITED' && entry.message === 'Source rate limit reached. Resume after the cooldown.'" class="note">
              The earlier worker didn’t record the response code or cooldown time.
            </p>
            <ul v-if="!index && log.items.length" class="samples">
              <li v-for="item in log.items" :key="item.label"><strong>{{ item.label }}</strong> · {{ item.message }}</li>
            </ul>
            <div v-if="entry.started" class="event started"><span>Started</span><time :datetime="entry.started">{{ time(entry.started) }}</time></div>
          </li>
          <li class="event"><strong>Queued</strong><time :datetime="log.created">{{ time(log.created) }}</time></li>
        </ol>
      </template>
    </div>
  </AppDialog>
</template>

<style scoped>
.job-log { display:grid; gap:12px; min-width:0; color:var(--muted); font-size:.8rem; line-height:1.42; overflow-wrap:anywhere; }
header strong { font-size:.99rem; color:var(--text); }
header p { margin-top:3px; }
.origin,.event,.origin a,.timeline-head { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:3px 10px; }
.origin { border-block:1px solid var(--line); min-height:44px; }
.origin > span { color:var(--text); font-weight:600; }
.origin a { color:var(--accent); gap:5px; min-height:44px; }
.origin svg { width:14px; height:14px; }
.timeline-head { font-size:.73rem; margin-top:3px; }
h3 { font-size:.71rem; letter-spacing:.13em; text-transform:uppercase; }
.timeline { margin-left:4px; font-variant-numeric:tabular-nums; }
.timeline > li { position:relative; padding:0 0 18px 17px; }
.timeline > li:last-child { padding-bottom:2px; }
.timeline > li::before { content:""; position:absolute; left:-4px; top:5px; width:8px; height:8px; border-radius:50%; background:var(--muted); }
.timeline > li:not(:last-child)::after { content:""; position:absolute; left:-.5px; top:16px; bottom:-2px; width:1px; background:var(--line); }
.timeline > li.latest::before { background:var(--accent); box-shadow:0 0 0 4px var(--accent-soft); }
.timeline > li.latest.ok::before { background:#83dcc4; box-shadow:0 0 0 4px #83dcc418; }
.event strong { color:var(--text); font-size:.86rem; }
time,.numbers,.note,.started { font-size:.74rem; }
.numbers { display:flex; flex-wrap:wrap; gap:8px; margin-top:3px; }
.reason { color:#ffc1a6; margin-top:6px; }
.note,.started { margin-top:6px; }
.samples { display:grid; background:#09091240; padding:8px 10px; gap:7px; margin:8px 0; border-radius:10px; }
.samples strong { color:var(--text); font-weight:500; }
button { min-height:44px; padding:0 8px; }
</style>
