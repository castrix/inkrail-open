<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { reelDownloadLabel, reelTime, type ReelAction, type ReelEntry } from '~/shared/utils/reels'

const props = defineProps<{
  owner: string; name: string; shelf?: string; endpoint: string; entries: ReelEntry[]; index: number; visible: boolean
  busy: boolean; more: boolean; limited: boolean; error: string; downloaded: boolean; filterCount: number; saving: Set<string>
}>()
const emit = defineEmits<{
  back: []; play: [position: number]; filters: []; load: []; download: [clip: ReelEntry]; manage: [clips: ReelEntry[], action: ReelAction]
}>()
const route = useRoute()
const wall = ref<HTMLElement>(), end = ref<HTMLElement>()
const managing = ref(false)
const checked = ref(new Set<string>())
const selected = computed(() => props.entries.filter(c => checked.value.has(c.id)))
const available = (clip: ReelEntry) => !props.saving.has(clip.id) && clip.local.job !== 'queued'
const eligible = computed(() => props.entries.filter(available))
const limit = 200
const missing = computed(() => selected.value.filter(c => !c.local.downloaded && available(c)))
const files = computed(() => selected.value.filter(c => c.local.downloaded && available(c)))
const link = (only: boolean) => ({ path: route.path, query: { ...route.query, downloaded: only ? '1' : undefined } })
const views = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })
const poster = (clip: ReelEntry) => clip.local.downloaded
  ? '/api/manga/pages/' + encodeURIComponent(clip.local.pageId!) + '/image'
  : props.endpoint + '/media/' + encodeURIComponent(clip.id) + '?quality=thumbnail'
function toggle(clip: ReelEntry, index: number) {
  if (!managing.value) return emit('play', index)
  if (!available(clip)) return
  if (checked.value.has(clip.id)) checked.value.delete(clip.id)
  else if (checked.value.size < limit) checked.value.add(clip.id)
}
function chooseAll() {
  if (checked.value.size) checked.value.clear()
  else checked.value = new Set(eligible.value.slice(0, limit).map(clip => clip.id))
}
function setMode(value: boolean) {
  managing.value = value
  checked.value.clear()
}
function run(clips: ReelEntry[], action: ReelAction) {
  if (!clips.length) return
  emit('manage', clips, action)
  if (action === 'download') setMode(false)
}
function nextPage() {
  if (props.visible && props.more && !props.busy && !props.error && !props.limited) emit('load')
}
watch(() => props.entries, entries => {
  if (!entries.length) setMode(false)
  if (checked.value.size) {
    const ids = new Set(eligible.value.map(clip => clip.id))
    for (const key of checked.value) if (!ids.has(key)) checked.value.delete(key)
    if (!checked.value.size) setMode(false)
  }
})
watch(() => props.downloaded, () => { setMode(false); if (wall.value) wall.value.scrollTop = 0 })
watch(() => props.visible, async visible => {
  if (!visible) return
  await nextTick()
  const tile = wall.value?.querySelectorAll<HTMLButtonElement>('.saved-play')[props.index]
  tile?.focus({ preventScroll: true })
  tile?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
})
let observer: IntersectionObserver
onMounted(() => {
  observer = new IntersectionObserver(items => {
    if (items.some(item => item.isIntersecting)) nextPage()
  }, { root: wall.value, rootMargin: '320px 0px' })
  if (end.value) observer.observe(end.value)
})
onBeforeUnmount(() => observer.disconnect())
</script>

<template>
  <section class="saved-grid" aria-label="Saved clips grid">
    <header>
      <button class="tool" aria-label="Back" @click="managing ? setMode(false) : emit('back')"><ActionIcon name="back" /></button>
      <div class="title">
        <h1>{{ owner ? '@' + owner : 'Saved clips' }}</h1>
        <span>{{ name }}<template v-if="shelf"> · {{ shelf }}</template></span>
      </div>
      <button class="tool" :class="{ on:filterCount }" aria-label="Filter clips" @click="emit('filters')"><ActionIcon name="filter" /></button>
      <button class="watch" :disabled="!entries.length" aria-label="Watch saved reels" @click="setMode(false); emit('play', index)"><ReelIcon name="reels" />Reels</button>
    </header>
    <nav aria-label="Saved clips">
      <NuxtLink :to="link(false)" :aria-current="!downloaded ? 'page' : undefined"><ReelIcon name="grid" />Saved</NuxtLink>
      <NuxtLink :to="link(true)" :aria-current="downloaded ? 'page' : undefined"><ReelIcon name="videoGrid" />Downloaded</NuxtLink>
      <button class="manage" :aria-pressed="managing" :disabled="!entries.length" @click="setMode(!managing)">{{ managing ? 'Done' : 'Manage' }}</button>
    </nav>
    <div ref="wall" class="saved-wall" :aria-busy="busy">
      <div class="saved-tiles">
        <article v-for="(clip, i) in entries" :key="clip.id" :data-id="clip.id" :class="{ picked:checked.has(clip.id) }">
          <button class="saved-play" :aria-pressed="managing ? checked.has(clip.id) : undefined"
            :aria-label="(managing ? 'Select clip ' : 'Play clip ') + (i+1) + ', ' + reelTime(clip.duration)"
            :disabled="managing && (!available(clip) || (!checked.has(clip.id) && checked.size>=limit))" @click="toggle(clip,i)">
            <span class="fallback">{{ clip.description || '@' + clip.username }}</span>
            <img v-if="clip.local.downloaded || clip.hasPoster" :key="poster(clip)" :src="poster(clip)" loading="lazy" decoding="async"
              alt="" draggable="false" @error="($event.currentTarget as HTMLImageElement).hidden = true" />
            <span class="meta"><ReelIcon name="play" />{{ views.format(clip.views) }}<b>{{ reelTime(clip.duration) }}</b></span>
            <span v-if="managing" class="tick"><ActionIcon v-if="checked.has(clip.id)" name="check" /></span>
          </button>
          <button v-if="!managing" class="download" :class="{ local:clip.local.downloaded }" :disabled="!available(clip)"
            :aria-label="reelDownloadLabel(clip)" :title="reelDownloadLabel(clip)" :aria-pressed="!!clip.local.downloaded" @click="emit('download',clip)">
            <span v-if="!available(clip)" class="spin" />
            <ReelIcon v-else-if="clip.local.downloaded" name="deleteDownload" />
            <ActionIcon v-else :name="clip.local.job ? 'retry' : 'download'" />
          </button>
          <span v-else-if="clip.local.downloaded" class="stored"><ActionIcon name="download" /></span>
        </article>
      </div>
      <div v-if="!entries.length || busy || error || limited" class="message" role="status">
        <p>{{ busy ? 'Loading clips…' : error || (limited || filterCount ? 'No matching clips.' : downloaded ? 'No downloads yet.' : 'No saved clips yet.') }}</p>
        <button v-if="!busy && (error || limited)" @click="emit('load')">{{ error ? 'Retry' : 'Keep looking' }}</button>
        <button v-if="!busy && filterCount" @click="emit('filters')">Edit filters</button>
        <NuxtLink v-if="!busy && downloaded" :to="link(false)">Show saved clips</NuxtLink>
      </div>
      <div ref="end" class="end" />
      <button v-if="more && !busy && !error && !limited" class="load" @click="nextPage">Load more</button>
    </div>
    <footer v-if="managing">
      <div><strong>{{ selected.length }} selected</strong>
        <button @click="chooseAll">{{ checked.size ? 'Clear' : eligible.length > limit ? 'Select first 200' : 'Select loaded' }}</button>
      </div>
      <div class="actions">
        <button :disabled="!missing.length" @click="run(missing,'download')"><ActionIcon name="download" />Download</button>
        <button :disabled="!files.length" @click="run(files,'delete-downloads')"><ActionIcon name="remove" />Delete downloads</button>
        <button :disabled="!selected.length" @click="run(selected,'remove')"><ActionIcon name="trash" />Remove</button>
      </div>
    </footer>
  </section>
</template>

<style scoped>
.saved-grid { display:flex; flex-direction:column; width:min(100%,1080px); margin:auto; height:100%; padding-top:var(--top); font-size:14px; }
.saved-grid :deep(svg) { width:1em; height:1em; flex:none; }
header,nav,footer>div,.meta,.tool,.watch,nav a,.actions button { display:flex; align-items:center; }
header,nav,footer { padding-inline:var(--left) var(--right); flex:none; }
header { min-height:52px; gap:4px; }
.title { flex:1; min-width:0; }
.title>* { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; display:block; }
h1 { font-size:18px; font-weight:730; letter-spacing:-.45px; line-height:1.25; }
.title span { font-size:12px; color:#b2b0ba; }
.tool { width:40px; height:44px; font-size:21px; justify-content:center; }
.watch { min-height:34px; gap:5px; padding:7px 12px; border-radius:10px; font-size:13px; font-weight:700; background:var(--accent); color:#211619; }
.watch :deep(svg),nav :deep(svg) { font-size:18px; }
nav { gap:16px; padding-left:calc(var(--left) + 6px); border-bottom:1px solid #ffffff14; }
nav a { height:39px; gap:6px; font-weight:600; color:#aaa8b3; font-size:13px; border-bottom:2px solid transparent; }
nav a[aria-current] { color:white; border-color:var(--accent); }
.manage,.on,footer div:first-child button,.message :is(button,a),.load { color:var(--accent); }
.manage { margin-left:auto; min-height:30px; padding:5px 10px; font-size:13px; font-weight:600; border-radius:8px; background:#ffab8919; }
button:disabled { opacity:.38; }
.saved-wall { flex:1; min-height:0; overflow-y:auto; overscroll-behavior-y:contain; scrollbar-width:thin; padding-bottom:var(--bottom); }
.saved-tiles { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:2px; }
article,.saved-play { position:relative; min-width:0; }
.saved-play { display:block; width:100%; aspect-ratio:3/4; overflow:hidden; background:#201f29; }
.saved-play img,.saved-play::after { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; }
.saved-play img[hidden] { display:none; }
.saved-play::after { content:''; background:linear-gradient(transparent 65%,#06050ae0); }
.fallback { font-size:12px; margin:10px; text-align:left; color:#c8c6cf; overflow:hidden; display:-webkit-box; -webkit-line-clamp:4; -webkit-box-orient:vertical; }
.meta { position:absolute; bottom:5px; inset-inline:6px; gap:3px; z-index:1; font-weight:650; font-size:11px; font-variant-numeric:tabular-nums; text-shadow:0 1px 3px #000; }
.meta b { margin-left:auto; }
.tick,.download,.stored { position:absolute; right:4px; top:4px; border-radius:50%; background:#101017c9; width:30px; height:30px; display:grid; place-items:center; font-size:17px; z-index:2; }
.download { min-height:0; min-width:0; }
.download::after { content:''; position:absolute; inset:-5px; }
.download.local,.picked .tick { background:var(--accent); color:#24151a; }
.download.local { font-size:20px; }
.tick :deep(svg) { stroke-width:3; }
.stored { left:5px; right:auto; color:var(--accent); pointer-events:none; }
.tick { border:2px solid #fffe; }
.picked .tick { border-color:var(--accent); }
.picked .saved-play::after { box-shadow:inset 0 0 0 3px var(--accent); background:#10081052; }
.spin { width:15px; height:15px; border-radius:50%; border:2px solid #fff4; border-top-color:white; animation:spin .9s linear infinite; }
@keyframes spin { to { transform:rotate(360deg); } }
.message { text-align:center; padding:40px 15px; color:#ccc; }
.message :is(button,a),.load { padding:12px; }
.end { height:1px; }
.load { display:block; margin:auto; }
footer { padding-top:6px; padding-bottom:calc(var(--bottom) + 6px); border-top:1px solid #ffffff1c; background:#17161f; }
footer>div { justify-content:space-between; font-size:13px; }
footer div:first-child button { padding:6px 2px; }
.actions button { flex-direction:column; font-size:12px; gap:4px; padding:5px 0; flex:1; }
.actions button:nth-child(2) { flex:1.4; }
.actions :deep(svg) { font-size:20px; }
.actions button:last-child { color:#ffaca6; }
@media (min-width:620px) { .saved-tiles { grid-template-columns:repeat(auto-fill,minmax(152px,1fr)); } }
@media (max-width:355px) { nav { gap:9px; } .manage { padding:5px 7px; } nav a { font-size:12px; } }
@media (prefers-reduced-motion:reduce) { .spin { animation:none; } }
</style>
