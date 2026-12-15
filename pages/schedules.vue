<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { syncTranslates, validTimezone } from '~/shared/utils/scheduler'

// Keep the two deep links on one component so switching lists reuses the same response.
definePageMeta({ path: '/schedules/:media(novels|manga)?', key: 'daily-sync' })
const route = useRoute()
const section = computed(() => syncSections.find(item => item.slug === route.params.media) ?? syncSections[0])
const fromLibrary = computed(() => '/library?media=' + section.value.media)
useHead({ title: () => 'Daily sync · ' + section.value.title + ' — Inkrail' })

const { data, error, status, refresh } = await useLazyFetch('/api/schedules', { query: { summary: 1 } })
type Schedule = NonNullable<typeof data.value>['items'][number]
const all = computed<Schedule[]>(() => data.value?.items ?? [])
const items = computed(() => all.value.filter(item => item.novel.mediaType === section.value.media))
const totals = computed(() => ({
  NOVEL: all.value.filter(item => item.novel.mediaType === 'NOVEL').length,
  MANGA: all.value.filter(item => item.novel.mediaType === 'MANGA').length
}))
const running = computed(() => items.value.filter(item => item.enabled).length)
const zone = computed(() => {
  const first = items.value[0]?.timezone
  return first && items.value.every(item => item.timezone === first) ? first : ''
})
const editing = ref<Schedule | null>(null)
const removing = ref(false)
const time = ref('')
const timezone = ref('')
const busy = ref('')
const locked = computed(() => !!busy.value || status.value === 'pending')
const message = ref('')
const editError = ref('')
const translate = ref(false)
const changingMode = ref<{ id: string; translate: boolean } | null>(null)
function translates(item: Schedule) {
  return syncTranslates(item.novel.mediaType, !!data.value?.translation, item.translateAfterDownload)
}
const timeChanged = computed(() => editing.value && (editing.value.localTime !== time.value || editing.value.timezone !== timezone.value.trim()))
const modeChanged = computed(() => editing.value && translates(editing.value) !== translate.value)
const changed = computed(() => timeChanged.value || modeChanged.value)

const formatters = new Map<string, Intl.DateTimeFormat>()
const title = (item: Schedule) => item.novel.titleTranslated || item.novel.titleOriginal
function formatDate(value: string | null, timeZone: string, withTime = false) {
  if (!value) return 'Not checked yet'
  const key = timeZone + (withTime ? '-full' : '-short')
  let formatter = formatters.get(key)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-GB', withTime
      ? { dateStyle:'medium', timeStyle:'short', timeZone }
      : { day:'numeric', month:'short', timeZone })
    formatters.set(key, formatter)
  }
  return formatter.format(new Date(value))
}
function outcome(item: Schedule) {
  if (item.lastStatus === 'FAILED') return item.error || 'Last check failed'
  if (item.lastStatus === 'RUNNING') return 'Checking now…'
  if (item.lastStatus !== 'SUCCESS') return 'Awaiting first check'
  const { added, queued } = item.result ?? {}
  if (added || queued) return (added || 0) + ' new · ' + (queued || 0) + ' queued'
  return 'Up to date'
}
function edit(item: Schedule) {
  time.value = item.localTime
  timezone.value = item.timezone
  translate.value = translates(item)
  editError.value = ''
  removing.value = false
  editing.value = item
}
function close() {
  if (!busy.value) editing.value = null
}

type ScheduleChange = { enabled?: boolean; localTime?: string; timezone?: string; translateAfterDownload?: boolean }
async function setMode(item: Schedule, value: boolean) {
  if (locked.value || value === translates(item)) return
  changingMode.value = { id: item.id, translate: value }
  try { await update(item, { translateAfterDownload: value }) }
  finally { changingMode.value = null }
}
async function update(item: Schedule, changes?: ScheduleChange) {
  if (busy.value) return
  busy.value = item.id
  message.value = editError.value = ''
  try {
    const path = '/api/schedules/' + encodeURIComponent(item.id)
    if (changes) {
      const result = await $fetch<Pick<Schedule,'enabled' | 'localTime' | 'timezone' | 'nextRunAt' | 'translateAfterDownload'>>(path, { method: 'PATCH', body: changes })
      // Keep the row under the user's finger until the next refresh.
      Object.assign(item, {
        enabled: result.enabled, localTime: result.localTime, timezone: result.timezone, nextRunAt: result.nextRunAt,
        translateAfterDownload: result.translateAfterDownload
      })
      message.value = 'enabled' in changes
        ? (item.enabled ? 'Daily sync resumed for ' : 'Daily sync paused for ') + title(item) + '.'
        : 'Schedule updated for ' + title(item) + '.'
    } else {
      await $fetch(path, { method: 'DELETE' })
      if (data.value) data.value.items = all.value.filter(row => row.id !== item.id)
      message.value = 'Schedule removed. Your library and downloads are unchanged.'
    }
    editing.value = null
  } catch (cause: any) {
    const reason = cause?.data?.statusMessage || 'Could not update this schedule. Try again.'
    if (editing.value) editError.value = reason
    else message.value = reason
  } finally { busy.value = '' }
}
function save() {
  if (!editing.value || !changed.value) return
  if (!validTimezone(timezone.value.trim())) {
    editError.value = 'Choose a time zone such as Asia/Jakarta.'
    return
  }
  return update(editing.value, {
    ...(timeChanged.value ? { localTime: time.value, timezone: timezone.value.trim() } : {}),
    ...(modeChanged.value ? { translateAfterDownload: translate.value } : {})
  })
}
// Fragments never reach the server. Apply the highlight after hydration.
const highlighted = ref('')
function focusTitle() {
  const match = items.value.find(item => route.hash === '#sync-' + item.id)
  highlighted.value = match?.id ?? ''
  if (!match) return
  const row = document.getElementById('sync-' + match.id)
  row?.scrollIntoView({ block:'nearest' })
}
onMounted(focusTitle)
watch([() => route.hash, () => data.value], focusTitle, { flush:'post' })
watch(section, () => { editing.value = null; message.value = '' })
</script>

<template>
  <div class="sync-page mx-auto max-w-3xl" :class="{ novels: section.media === 'NOVEL' }">
    <div class="shelf-title">
      <h1>Daily sync</h1>
      <div class="tools">
        <button type="button" title="Refresh schedules" aria-label="Refresh schedules"
          :disabled="locked" @click="refresh()">
          <ActionIcon name="retry" :class="{ spin: data && status === 'pending' }" />
        </button>
        <NuxtLink :to="fromLibrary" class="add" :aria-label="section.media === 'MANGA' ? 'Add manga from library' : 'Add novel from library'">
          <ActionIcon name="plus" hint />Add
        </NuxtLink>
      </div>
    </div>
    <nav aria-label="Daily sync lists" class="sync-tabs">
      <NuxtLink v-for="tab in syncSections" :key="tab.media" :to="tab.path" :aria-current="section === tab ? 'page' : undefined">
        <ActionIcon :name="tab.icon" />{{ tab.title }}
        <span :class="{ placeholder: !data && !error }">{{ data ? totals[tab.media] : '' }}</span>
      </NuxtLink>
    </nav>
    <div v-if="error" role="alert" class="feedback">
      Could not refresh schedules. <button class="text-gold" @click="refresh()">Retry</button>
    </div>
    <div v-if="!data && !error" class="sync-loading" role="status" aria-label="Loading schedules">
      <div class="list-heading"><i class="placeholder" /></div>
      <div v-for="i in 5" :key="i" class="sync-row" aria-hidden="true">
        <i class="placeholder" /><div><i class="placeholder" /><i class="placeholder" /></div>
        <i v-if="section.media === 'NOVEL'" class="placeholder row-mode" />
        <i class="placeholder" />
      </div>
    </div>
    <template v-else-if="items.length">
      <div class="list-heading">
        <span>Next check · {{ zone || 'Local time' }}</span>
        <span>{{ running }} active</span>
      </div>
      <article v-for="item in items" :id="'sync-' + item.id" :key="item.id" class="sync-row"
        :class="{ paused: !item.enabled, targeted: highlighted === item.id }">
        <button type="button" class="when" :aria-label="'Edit time for ' + title(item) + ', ' + item.localTime + ' ' + item.timezone"
          :disabled="locked" @click="edit(item)">
          <strong>{{ item.localTime }}</strong>
          <span>{{ item.enabled ? formatDate(item.nextRunAt, item.timezone) : 'Paused' }}</span>
        </button>
        <NuxtLink :to="'/' + section.slug + '/' + item.novel.slug" class="sync-copy">
          <h2>{{ title(item) }}</h2>
          <p :class="item.lastStatus" :title="outcome(item)">
            <ActionIcon v-if="item.lastStatus === 'SUCCESS'" name="check" />
            <ActionIcon v-else-if="item.lastStatus === 'FAILED'" name="info" />
            <ActionIcon v-else-if="item.lastStatus === 'RUNNING'" name="retry" class="spin" />
            <span>{{ outcome(item) }}</span>
            <span v-if="zone && item.lastRunAt && item.lastStatus === 'SUCCESS'">· {{ formatDate(item.lastRunAt, item.timezone) }}</span>
          </p>
          <p v-if="!zone">{{ item.timezone }}</p>
        </NuxtLink>
        <DailySyncMode v-if="section.media === 'NOVEL'" class="row-mode" compact
          :label="'Sync mode for ' + title(item)" :available="!!data?.translation" :disabled="locked"
          :model-value="changingMode?.id === item.id ? changingMode.translate : translates(item)"
          :saving="changingMode?.id === item.id" @update:model-value="setMode(item, $event)" />
        <label class="switch">
          <input type="checkbox" role="switch" :aria-label="(item.enabled ? 'Pause ' : 'Resume ') + title(item)"
            :checked="item.enabled" :disabled="locked" @click.prevent="update(item, { enabled: !item.enabled })" />
        </label>
        <button class="edit" type="button" aria-haspopup="dialog" :aria-label="'Edit schedule for ' + title(item)"
          :disabled="locked" @click="edit(item)"><ActionIcon name="more" /></button>
      </article>
      <p class="explain">{{ section.media === 'MANGA' ? 'New chapters download automatically.'
        : data?.translation ? 'Mode changes apply to new chapters at the next check.' : 'New chapters download automatically. Translation is off on this host.' }}</p>
    </template>
    <div v-else-if="data" class="sync-empty">
      <ActionIcon name="calendar" />
      <h2>No {{ section.media === 'MANGA' ? 'manga' : 'novels' }} scheduled</h2>
      <p>Open {{ section.media === 'MANGA' ? 'a manga with chapters' : 'a novel' }} in your library and tap <strong>{{ section.media === 'MANGA' ? 'Schedule daily sync' : 'Daily sync' }}</strong>. The first check runs tomorrow{{ section.media === 'MANGA' ? ' at 06:00 in your time zone' : ' at the time you choose' }}.</p>
      <NuxtLink :to="fromLibrary" class="btn btn-primary"><ActionIcon name="library" />Open library</NuxtLink>
    </div>

    <TitleNotice v-model="message" />
    <AppDialog v-if="editing" :title="removing ? 'Remove schedule?' : 'Edit daily sync'" @close="close">
      <div class="sync-edit">
        <h3>{{ title(editing) }}</h3>
        <p v-if="editing.novel.titleTranslated">{{ editing.novel.titleOriginal }}</p>
        <template v-if="removing">
          <p>Stop daily checks for this title? Your library and downloads will stay intact.</p>
          <p v-if="editError" role="alert">{{ editError }}</p>
          <div class="actions">
            <button class="btn btn-quiet" :disabled="locked" @click="removing = false; editError = ''">Cancel</button>
            <button class="btn btn-danger" :disabled="locked" @click="update(editing)">Remove schedule</button>
          </div>
        </template>
        <form v-else @submit.prevent="save">
          <dl>
            <dt>Next check</dt><dd>{{ editing.enabled ? formatDate(editing.nextRunAt, editing.timezone, true) : 'Paused' }}</dd>
            <dt>Last check</dt><dd>{{ formatDate(editing.lastRunAt, editing.timezone, true) }}</dd>
          </dl>
          <p v-if="editing.lastStatus === 'SUCCESS' && editing.result">
            {{ editing.result.added }} new · {{ editing.result.queued }} {{ section.media === 'MANGA' ? 'pages' : 'chapters' }} queued{{ editing.result.translateAfterDownload ? ' for download and translation' : ' for download' }} · {{ editing.result.total }} chapters
          </p>
          <p v-else-if="editing.lastStatus !== 'NOT_RUN'" :class="editing.lastStatus">{{ outcome(editing) }}</p>
          <DailySyncFields v-model:time="time" v-model:timezone="timezone" v-model:translate="translate"
            :novel="editing.novel.mediaType === 'NOVEL'" :available="!!data?.translation" :disabled="locked" />
          <p>{{ !editing.enabled ? 'Saving changes keeps this schedule paused.' : timeChanged
            ? 'The new time takes effect tomorrow.' : 'Changes apply at the next check.' }}</p>
          <p v-if="editError" role="alert">{{ editError }}</p>
          <div class="actions">
            <button type="button" class="btn btn-danger" :disabled="locked" @click="removing = true; editError = ''"><ActionIcon name="remove" />Remove</button>
            <button type="submit" class="btn btn-primary" :disabled="!changed || !!busy">Save changes</button>
          </div>
        </form>
      </div>
    </AppDialog>
  </div>
</template>

<style scoped>
.shelf-title, .sync-tabs, .list-heading, .tools, .tools a, .sync-tabs a, .sync-copy p, .actions {
  display:flex; align-items:center;
}
.shelf-title { margin-bottom:4px; }
.tools, .sync-tabs a { gap:6px; }
.tools button, .edit, .switch { min-width:44px; min-height:44px; display:grid; place-items:center; color:var(--muted); }
.tools button, .edit { font-size:20px; }
.tools a { gap:4px; padding:0 12px; min-height:44px; position:relative; color:var(--accent); font-weight:600; }
.tools a::before { content:""; position:absolute; inset:5px 0; background:var(--accent-soft); border-radius:10px; }
.tools svg { font-size:18px; }
.sync-tabs { gap:14px; border-bottom:1px solid var(--line); }
.sync-tabs a {
  min-height:44px; position:relative; color:var(--muted); font-size:.9rem; font-weight:600; padding:0 4px;
}
.sync-tabs svg { font-size:17px; }
.sync-tabs span { min-width:1ch; font-size:.8rem; font-variant-numeric:tabular-nums; }
.sync-tabs [aria-current] { color:var(--accent); }
.sync-tabs [aria-current]::after {
  content:""; position:absolute; bottom:0; inset-inline:0; height:3px; border-radius:3px 3px 0 0; background:var(--accent);
}
.feedback { padding:14px 0; }
.feedback button { min-height:44px; }
.list-heading { min-height:38px; justify-content:space-between; gap:6px; color:var(--muted); font-size:.77rem; font-weight:500; }
.list-heading span:last-child { flex:none; }
.sync-row {
  display:grid; grid-template-columns:3.6rem minmax(0,1fr) 54px 44px; align-items:center;
  min-height:70px; border-bottom:1px solid var(--line); margin-right:-6px;
}
.sync-row.targeted { background:linear-gradient(90deg,var(--accent-soft),transparent); border-radius:10px 0 0 10px; }
.when { display:grid; justify-content:center; align-content:center; min-height:54px; text-align:center; }
.when strong { font-size:1rem; color:var(--accent); font-variant-numeric:tabular-nums; font-weight:650; }
.when span { font-size:.73rem; color:var(--muted); }
.paused .when strong { color:var(--muted); }
.sync-copy { padding:10px 7px 10px 12px; min-width:0; }
.sync-copy h2 { font-size:.94rem; font-weight:600; line-height:1.25; letter-spacing:-.01em; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; }
.sync-copy p { color:var(--muted); font-size:.765rem; line-height:1.35; margin-top:3px; gap:4px; }
.sync-copy p span { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.sync-copy p span + span { flex-shrink:0; }
.sync-copy svg { font-size:14px; }
.sync-copy .SUCCESS svg { color:#87dcc8; }
.sync-copy .RUNNING { color:#ffda88; }
.sync-copy .FAILED, .sync-edit .FAILED, .sync-edit [role=alert] { color:#ffab9c; }
.explain, .sync-empty p, .sync-edit p { color:var(--muted); font-size:.8125rem; line-height:1.5; }
.explain { margin:14px 0; }
.sync-empty { max-width:21rem; margin:2.5rem auto; text-align:center; }
.sync-empty > svg { font-size:36px; color:var(--accent); }
.sync-empty h2 { font-weight:650; font-size:1.125rem; margin:12px 0 6px; }
.sync-empty .btn { margin-top:16px; }
.sync-edit { overflow-wrap:anywhere; font-size:.9rem; }
.sync-edit h3 { font-weight:650; font-size:1rem; line-height:1.3; }
.sync-edit p { margin-top:8px; }
.sync-edit dl { display:grid; grid-template-columns:1fr auto; gap:4px 8px; font-size:.8125rem; margin-top:12px; }
.sync-edit dt { color:var(--muted); }
.sync-edit dd { text-align:right; }
.novels .sync-row {
  grid-template-areas:"time title toggle edit" "time mode toggle edit";
  grid-template-rows:minmax(48px,auto) 44px;
}
.novels .when, .novels .sync-loading .sync-row > i:first-child { grid-area:time; }
.novels .sync-copy, .novels .sync-loading .sync-row > div { grid-area:title; padding-block:7px 0; }
.novels .switch, .novels .sync-loading .sync-row > i:last-child { grid-area:toggle; }
.novels .edit { grid-area:edit; }
.row-mode { grid-area:mode; margin-inline-start:12px; }
.novels .sync-loading .sync-row > i.row-mode { width:min(78%,10rem); height:.85rem; }
.actions { margin-top:18px; gap:10px; justify-content:space-between; }
.actions .btn { min-height:44px; }
.placeholder { display:block; width:78%; height:.875rem; border-radius:6px; background:var(--panel-soft); }
.sync-tabs .placeholder { width:.75rem; }
.list-heading .placeholder { width:42%; }
.sync-loading .sync-row > i { height:24px; }
.sync-loading .sync-row > i:last-child { border-radius:20px; }
.sync-loading .sync-row div { padding-left:12px; }
.sync-loading i + i { width:54%; height:.75rem; margin-top:6px; }
@media(max-width:374px) {
  .sync-row { grid-template-columns:3.25rem minmax(0,1fr) 44px 44px; }
  .sync-copy { padding-left:7px; }
  .sync-copy p span + span { display:none; }
  .row-mode { margin-inline-start:7px; }
  .actions { flex-wrap:wrap; }
}
@media(min-width:640px) {
  .sync-row { margin-right:0; grid-template-columns:4.25rem minmax(0,1fr) 66px 48px; }
  .sync-copy { padding-inline:18px; }
  .novels .sync-row {
    grid-template-columns:4.25rem minmax(0,1fr) 11.5rem 66px 48px;
    grid-template-areas:"time title mode toggle edit";
    grid-template-rows:auto;
  }
  .novels .sync-copy, .novels .sync-loading .sync-row > div { padding-block:10px; }
  .row-mode { margin-inline-start:0; }
  .sync-copy h2 { font-size:1rem; }
  .sync-tabs, .shelf-title { margin-bottom:10px; }
}
@media(hover:hover) {
  .tools button:hover, .sync-copy:hover, .edit:hover { color:var(--accent); }
}
@media(prefers-reduced-motion:no-preference) {
  .spin { animation:rotate-check 1s linear infinite; }
  .placeholder { animation:sync-load 1.2s ease-in-out alternate infinite; }
  @keyframes rotate-check { to { transform:rotate(360deg); } }
  @keyframes sync-load { to { opacity:.45; } }
}
</style>
