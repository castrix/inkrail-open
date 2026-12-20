<script setup lang="ts">
import { shallowRef, computed, ref, watch } from 'vue'
import { agentKinds, defaultDynamic, differentModes, downloadKinds, dynamicIdleSeconds, dynamicLimit, dynamicPercent,
  workerCounts, workerKinds, workerNames, workerTotal, type DownloadKind, type WorkerCounts, type WorkerKind, type WorkerSnapshot } from '~/shared/utils/worker-capacity'

const emit = defineEmits<{ activity: [] }>()
const { data, error, refresh } = await useLazyFetch<WorkerSnapshot>('/api/jobs/workers')
const snapshot = shallowRef<WorkerSnapshot>()
const draft = ref(workerCounts())
const previous = ref(workerCounts())
const dynamic = ref<DownloadKind[]>([])
const previousDynamic = ref<DownloadKind[]>([])
const saving = ref(false)
const notice = ref('')
const differs = (a: WorkerCounts, b: WorkerCounts) => workerKinds.some(kind => a[kind] !== b[kind])
const dirty = computed(() => differs(draft.value, previous.value) || differentModes(dynamic.value, previousDynamic.value))
const conflict = computed(() => !!snapshot.value && (differs(previous.value, snapshot.value.desired) || differentModes(previousDynamic.value, snapshot.value.dynamic)))
const budget = computed(() => snapshot.value?.budget)
const autoLimit = computed(() => dynamicLimit(budget.value?.limit ?? 1))
const isAuto = (kind: WorkerKind) => dynamic.value.some(key => key === kind)
const slots = (kind: WorkerKind) => isAuto(kind) ? autoLimit.value : draft.value[kind]
const manualTotal = computed(() => workerKinds.reduce((n, kind) => n + (isAuto(kind) ? 0 : draft.value[kind]), 0))
const groups = computed(() => [
  { label: 'Downloads', agents: false, kinds: downloadKinds.filter(kind => snapshot.value?.enabled.includes(kind)) },
  { label: 'AI agents', agents: true, kinds: agentKinds.filter(kind => snapshot.value?.enabled.includes(kind)) }
].filter(group => group.kinds.length))
const editable = computed(() => snapshot.value?.managed && !saving.value)
const gib = (mib: number) => (mib / 1024).toFixed(1)
function toggleAuto(kind: WorkerKind) {
  if (!editable.value) return
  dynamic.value = downloadKinds.filter(key => key === kind ? !isAuto(key) : isAuto(key))
  notice.value = ''
}
function changeCount(kind: WorkerKind, event: Event) {
  if (!editable.value || isAuto(kind)) return
  draft.value[kind] = (event.target as HTMLInputElement).valueAsNumber
  notice.value = ''
}
function defaultsOrUndo() {
  if (!snapshot.value || !editable.value) return
  if (dirty.value || conflict.value) return reset()
  draft.value = { ...snapshot.value.defaults }
  dynamic.value = defaultDynamic(snapshot.value.enabled, draft.value)
  notice.value = ''
}
function reset() {
  if (!snapshot.value) return
  previous.value = { ...snapshot.value.desired }
  draft.value = { ...previous.value }
  previousDynamic.value = [...snapshot.value.dynamic]
  dynamic.value = [...previousDynamic.value]
  notice.value = ''
}
watch(data, (value: WorkerSnapshot | null | undefined) => {
  if (!value) return
  const last = snapshot.value
  if (last && workerKinds.some(kind => !!last.busy[kind] !== !!value.busy[kind])) emit('activity')
  snapshot.value = value
  if (!dirty.value && !saving.value && conflict.value) reset()
}, { immediate: true })
useVisiblePolling(() => saving.value ? undefined : refresh({ dedupe: 'defer' }), 3000)

async function save() {
  if (!editable.value || !dirty.value || conflict.value) return
  saving.value = true
  notice.value = ''
  try {
    const next: WorkerSnapshot = await $fetch('/api/jobs/workers', {
      method: 'PATCH', body: { desired: draft.value, previous: previous.value, dynamic: dynamic.value, previousDynamic: previousDynamic.value }
    })
    data.value = next
    snapshot.value = next
    reset()
    notice.value = 'Saved'
  } catch (cause: any) {
    notice.value = cause?.data?.statusMessage || 'Save failed. Try again.'
    if (cause?.statusCode === 409) await refresh()
  } finally { saving.value = false }
}
const state = computed(() => {
  const pool = snapshot.value
  if (!pool) return ''
  if (!pool.managed) return 'Workers disabled'
  const busy = workerTotal(pool.busy)
  const activity = busy + ' active · '
  const finishing = workerTotal(pool.draining)
  if (finishing) return activity + finishing + ' finishing'
  const starting = workerTotal(pool.starting)
  if (starting) return activity + starting + ' starting'
  const waiting = workerKinds.reduce((n, kind) => n + Math.max(0, pool.target[kind] - pool.live[kind]), 0)
  if (waiting > 0) return activity + waiting + ' waiting for resources'
  return activity + (workerTotal(pool.live) - busy) + ' idle'
})
</script>

<template>
  <section class="worker-settings surface" aria-labelledby="worker-heading" :aria-busy="!snapshot && !error">
    <div class="worker-heading">
      <h2 id="worker-heading">Workers</h2>
      <span v-if="snapshot">{{ state }}</span>
      <LoadingSkeleton v-else-if="!error" variant="line" label="Loading workers" />
    </div>
    <div v-if="error && !snapshot" role="alert">Worker status unavailable. <button class="text-gold" @click="refresh()">Retry</button></div>
    <template v-else-if="snapshot && budget">
      <div class="worker-meter">
        <div><span>CPU · {{ budget.threads }} threads</span><b>{{ budget.cpuPercent == null ? 'Sampling…' : budget.cpuPercent + '% used' }}</b></div>
        <div><span>Free RAM</span><b>{{ gib(budget.freeMiB) }} / {{ gib(budget.totalMiB) }} GB</b></div>
        <div><span>Estimated now</span><b>~{{ budget.estimated }} parallel</b></div>
      </div>
      <section v-for="group in groups" :key="group.label" class="worker-group" :class="{ agents: group.agents }" :aria-label="group.label">
        <div class="group-heading">
          <h3>{{ group.label }}</h3>
          <NuxtLink v-if="group.agents" class="agent-link" to="/ai-agents" aria-label="AI agent settings">Providers <ActionIcon name="next" /></NuxtLink>
          <span v-else-if="dynamic.length">Dynamic · {{ autoLimit }} shared ({{ dynamicPercent }}%)</span>
          <span v-else>Manual</span>
        </div>
        <div class="worker-ranges">
          <div v-for="kind in group.kinds" :key="kind" class="worker-range">
            <label :for="'worker-' + kind">{{ workerNames[kind] }}</label>
            <span :id="'worker-activity-' + kind" class="worker-activity" :class="{ active: snapshot.busy[kind] > 0 }">{{ snapshot.busy[kind] }} active</span>
            <output :for="'worker-' + kind">{{ slots(kind) }}</output>
            <div class="range-control">
              <button v-if="!group.agents" type="button" role="switch" :aria-label="'Dynamic ' + workerNames[kind]"
                :aria-checked="isAuto(kind)" :disabled="!editable" @click="toggleAuto(kind)">Auto</button>
              <input :id="'worker-' + kind" :value="slots(kind)" type="range" min="0" :max="budget.limit" step="1"
                :aria-label="workerNames[kind]" :aria-describedby="'worker-activity-' + kind + ' worker-hint'"
                :aria-valuetext="isAuto(kind) ? 'Up to ' + autoLimit + ' shared slots' : draft[kind] + (draft[kind] === 1 ? ' slot' : ' slots')"
                :disabled="!editable || isAuto(kind)" @input="changeCount(kind, $event)">
            </div>
          </div>
        </div>
      </section>
      <div class="worker-footer">
        <b>{{ budget.limit }} host slots</b>
        <button class="text-gold" :disabled="!editable" @click="defaultsOrUndo">{{ dirty || conflict ? 'Undo' : 'Defaults' }}</button>
        <button class="btn btn-primary" :disabled="!editable || !dirty || conflict" @click="save">{{ saving ? 'Saving…' : notice === 'Saved' ? 'Saved' : 'Apply' }}</button>
      </div>
      <p id="worker-hint" role="status">
        <template v-if="conflict">Changed elsewhere. Undo to load the latest counts.</template>
        <template v-else-if="error">Status update failed. Showing the last known counts.</template>
        <template v-else-if="notice && notice !== 'Saved'">{{ notice }}</template>
        <template v-else-if="snapshot.warning">{{ snapshot.warning }}</template>
        <template v-else-if="!snapshot.managed">This instance has background jobs disabled.</template>
        <template v-else-if="manualTotal > budget.limit">Fixed counts exceed the host limit. Queues share the available slots and running jobs finish.</template>
        <template v-else-if="dynamic.length">Auto starts workers on demand and releases them after {{ dynamicIdleSeconds }}s idle. Turn off Auto to set a fixed count. Zero pauses a queue.</template>
        <template v-else>Each slider sets a fixed count. Zero pauses new work. Running jobs finish before workers stop.</template>
      </p>
    </template>
    <div v-else class="worker-loading" aria-hidden="true">
      <div class="worker-meter"><i v-for="n in 3" :key="n" /></div>
      <div v-for="count in [4,2]" :key="count" class="worker-group" :class="{ agents:count === 2 }">
        <div class="group-heading"><i /></div>
        <div class="worker-ranges"><i v-for="n in count" :key="n" /></div>
      </div>
      <div class="worker-footer"><i /></div><p><i /></p>
    </div>
  </section>
</template>

<style scoped>
.worker-settings { padding:12px 14px 10px; border-radius:16px; font-size:.8125rem; font-variant-numeric:tabular-nums; margin-bottom:12px; }
.worker-heading, .worker-footer { display:flex; align-items:center; gap:12px; }
.worker-heading { justify-content:space-between; min-height:26px; }
.worker-heading h2 { font:600 1.35rem/1.2 var(--display); }
.worker-heading > span { color:var(--muted); font-size:.75rem; text-align:right; }
.worker-meter { display:grid; grid-template-columns:repeat(3, minmax(0,1fr)); gap:6px; margin:9px 0 8px; padding:9px 0; border-block:1px solid var(--line); }
.worker-meter > div, .worker-meter i { display:grid; line-height:18px; min-height:36px; }
.worker-meter span, p { color:var(--muted); font-size:.72rem; }
.worker-meter b { font-weight:600; }
.worker-meter > div:last-child b { color:var(--accent); font-weight:600; }
.worker-group { --group:var(--accent); --tint:var(--accent-soft); }
.agents { --group:#c6b5ff; --tint:#b69afa20; border-top:1px solid var(--line); padding-top:6px; }
.group-heading { display:flex; align-items:center; justify-content:space-between; min-height:24px; gap:6px; margin-bottom:2px; }
.group-heading h3 { color:var(--group); font-size:.75rem; font-weight:650; }
.group-heading span { color:var(--muted); font-size:.7rem; }
.agent-link { display:inline-flex; align-items:center; gap:4px; color:var(--group); min-height:40px; margin-block:-5px; font-size:.8rem; font-weight:600; }
.agent-link svg { font-size:1.05rem; }
.worker-ranges { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:2px 22px; }
.worker-range, .worker-ranges i { display:grid; container-type:inline-size; height:55px; grid-template-columns:minmax(0,1fr) auto auto; column-gap:6px; grid-template-rows:18px 1fr; align-items:center; }
.worker-range label { font-size:clamp(.7rem,8cqi,1em); letter-spacing:-.01em; }
.range-control { display:flex; align-items:center; gap:7px; grid-column:1/-1; height:100%; min-width:0; }
.range-control button { position:relative; display:inline-flex; justify-content:center; align-items:center; gap:4px; flex:none; min-width:45px; min-height:24px; font-weight:600; font-size:.68rem; border-radius:7px; color:var(--muted); border:1px solid var(--line); }
.range-control button::before { content:''; width:6px; height:6px; border:1px solid currentColor; border-radius:50%; }
.range-control button::after { content:''; position:absolute; inset:-10px 0; }
.range-control button[aria-checked=true] { color:var(--accent); background:var(--accent-soft); border-color:#ffab8944; }
.range-control button[aria-checked=true]::before { background:currentColor; }
.range-control input { flex:1; width:100%; min-width:0; height:100%; cursor:pointer; margin:0; accent-color:var(--group); }
.range-control :disabled { cursor:default; opacity:.5; }
.worker-activity { color:var(--muted); white-space:nowrap; font-size:clamp(.625rem,6.8cqi,.78rem); }
.worker-activity.active { color:#80ebc6; font-weight:600; }
.worker-range output { min-width:1.75em; text-align:center; line-height:18px; border-radius:6px; background:var(--tint); color:var(--group); font-weight:600; }
.worker-footer { min-height:44px; margin-top:2px; }
.worker-footer b { margin-right:auto; }
.worker-footer button { min-height:40px; padding:0 5px; }
.worker-footer .btn { min-width:76px; }
p { line-height:1rem; min-height:2rem; margin-top:4px; }
.worker-loading i { display:block; border-radius:6px; background:linear-gradient(transparent 12%,var(--line) 12% 34%, transparent 34% 53%,var(--line) 53% 75%, transparent 75%); }
.worker-loading .group-heading i { width:45%; height:20px; }
.worker-loading .worker-footer i, .worker-loading p i { width:100%; height:32px; }
@media (min-width:640px) {
  .worker-settings { padding:16px 22px; font-size:.9rem; }
  .worker-ranges { column-gap:32px; }
  .group-heading h3 { font-size:.825rem; }
  .group-heading span { font-size:.78rem; }
  .worker-meter span, p { font-size:.8125rem; }
  p, .worker-loading p i { min-height:1rem; height:auto; }
  .worker-loading p i { height:1rem; }
}
@media (min-width:960px) {
  .worker-group:not(.agents) .worker-ranges { grid-template-columns:repeat(4,minmax(0,1fr)); }
}
@media (max-width:369px) {
  .worker-meter { font-size:.69rem; }
  .worker-meter span { font-size:.62rem; }
  .worker-ranges { column-gap:12px; font-size:.75rem; }
  .worker-range { column-gap:4px; }
  .range-control { gap:4px; }
  .worker-range output { min-width:1.5em; }
  .worker-settings { padding-inline:10px; }
  p { min-height:3rem; }
}
</style>
