<script setup lang="ts">
import { computed, ref, watch, nextTick, onMounted, onBeforeUnmount } from 'vue'
import type { RouteLocationRaw } from 'vue-router'
import { reelTarget, reelTime, reelSorts, reelOrderLabels, reelTags, reelTagTarget, reelTagKey, type ReelEntry, type ReelTarget } from '~/shared/utils/reels'

const props = defineProps<{
  name: string; visible: boolean; entries: ReelEntry[]; index: number; endpoint: string
  busy: boolean; more: boolean; limited: boolean; error: string; related: string[]
  target: ReelTarget; scope: string; filterCount: number; library: RouteLocationRaw; blockedCreator: boolean; blockedTag?: string
}>()
const emit = defineEmits<{
  back: []; play: [index: number]; search: []; filters: []; browse: [target: ReelTarget]; reset: []; load: []; blocks: []
  unblockTag: [tag: string]
}>()
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })
const orders = computed(() => reelSorts(props.target.mode).filter((key,i) => i < 3 || key === props.target.order))
const selected = computed(() => reelTags(props.target))
const tags = computed(() => {
  const list = props.related.length ? props.related : props.entries.slice(0, 10).flatMap(c => c.tags)
  const topics = [...selected.value, ...list]
  return topics.filter((tag, i) => topics.findIndex(t => reelTagKey(t) === reelTagKey(tag)) === i && tag !== props.blockedTag).slice(0, 20)
})
const isHome = computed(() => props.target.mode === 'explore')
const wall = ref<HTMLElement>()
const end = ref<HTMLElement>()
const strip = ref<HTMLElement>()
const failed = ref(new Set<string>())
let observer: IntersectionObserver | undefined
let thumbnails: IntersectionObserver | undefined
const vPoster = {
  mounted(el: HTMLImageElement) {
    thumbnails ??= new IntersectionObserver(items => {
      for (const item of items) {
        if (!item.isIntersecting) continue
        const img = item.target as HTMLImageElement
        img.src = img.dataset.src!
        thumbnails?.unobserve(img)
      }
    }, { rootMargin:'240px 0px' })
    thumbnails.observe(el)
  },
  unmounted(el: HTMLImageElement) { thumbnails?.unobserve(el) }
}
function nextPage() {
  if (props.visible && props.entries.length && props.more && !props.busy && !props.error && !props.limited) emit('load')
}
watch(() => props.visible, async visible => {
  if (!visible) return
  await nextTick()
  const tile = wall.value?.querySelectorAll<HTMLButtonElement>('.tile')[props.index]
  if (tile) {
    tile.focus({ preventScroll:true })
    tile.scrollIntoView({ block:'nearest', behavior:'instant' })
  }
})
watch(() => props.entries[0]?.id, id => {
  if (id) return
  if (wall.value) wall.value.scrollTop = 0
  if (strip.value) strip.value.scrollLeft = 0
  failed.value.clear()
})
onMounted(() => {
  observer = new IntersectionObserver(items => {
    if (items.some(item => item.isIntersecting)) nextPage()
  }, { root:wall.value, rootMargin:'0px 0px 340px' })
  if (end.value) observer.observe(end.value)
})
watch(() => props.busy, async busy => {
  if (busy) return
  await nextTick()
  const el = wall.value
  if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 200) nextPage()
})
onBeforeUnmount(() => { observer?.disconnect(); thumbnails?.disconnect() })
</script>

<template>
  <section class="explore" :aria-label="name + ' Explore'">
    <div class="bar">
      <header>
        <button class="tool" aria-label="Back" title="Back" @click="emit('back')"><ActionIcon name="back" /></button>
        <h1>Explore <span>{{ name }}</span></h1>
        <button class="tool" aria-label="Blocked users" title="Blocked users and tags" @click="emit('blocks')"><ReelIcon name="block" /></button>
        <NuxtLink class="tool" :to="library" aria-label="Reels library" title="Library"><ReelIcon name="stack" /></NuxtLink>
        <button class="watch" :disabled="!entries.length" aria-label="Watch reels" @click="emit('play', index)">
          <ReelIcon name="reels" /> Reels
        </button>
      </header>
      <div class="search-line">
        <button class="search-field" :aria-label="'Search ' + name" :class="{ scoped: !isHome }" @click="emit('search')">
          <ActionIcon name="search" /><span>{{ isHome ? 'Search clips, tags, creators' : scope }}</span>
        </button>
        <button v-if="!isHome" class="tool clear" aria-label="Clear search" @click="emit('browse',reelTarget('explore','',target.order))"><ActionIcon name="clear" /></button>
        <button class="tool" aria-label="Filter clips" title="Filter clips" @click="emit('filters')">
          <ActionIcon name="filter" /><b v-if="filterCount">{{ filterCount }}</b>
        </button>
      </div>
      <nav ref="strip" aria-label="Explore topics">
        <button v-for="key in orders" :key="key" :aria-pressed="target.order === key"
          @click="emit('browse',{ ...target, order:key })">{{ reelOrderLabels[key] }}</button>
        <button v-for="topic in tags" :key="'#' + topic" :aria-pressed="selected.includes(topic)" :data-reel-tag="topic"
          @click="emit('browse',reelTagTarget(target,topic,true))"><span>#</span>{{ topic }}</button>
      </nav>
    </div>
    <div ref="wall" class="wall" :aria-busy="busy">
      <div class="tiles" v-if="entries.length">
        <button v-for="(clip,i) in entries" :key="clip.id" class="tile" :data-id="clip.id"
          :aria-label="'Play clip by @' + clip.username + ', ' + reelTime(clip.duration)" @click="emit('play', i)">
          <img v-if="clip.hasPoster && !failed.has(clip.id)" v-poster
            :data-src="endpoint + '/media/' + encodeURIComponent(clip.id) + '?quality=thumbnail'"
            :fetchpriority="i < 6 ? 'high' : 'auto'" decoding="async" alt="" draggable="false" @error="failed.add(clip.id)" />
          <span v-else class="missing"><ReelIcon name="reels" />@{{ clip.username }}</span>
          <span v-if="clip.local.saved" class="marked"><ReelIcon name="saved" /></span>
          <span class="metadata">
            <ReelIcon name="play" />{{ compact.format(clip.views) }}
            <span v-if="clip.duration">{{ reelTime(clip.duration) }}</span>
          </span>
        </button>
      </div>
      <div v-else-if="busy" class="tiles" aria-label="Loading clips">
        <div v-for="n in 15" :key="n" class="tile placeholder" />
      </div>
      <div v-if="!entries.length && !busy" class="empty" role="status">
        <ReelIcon name="grid" />
        <p>{{ blockedCreator ? 'You blocked @' + target.q : error || (limited ? 'No matches on these pages.' : 'No clips found.') }}</p>
        <button v-if="blockedCreator" @click="emit('blocks')">Manage blocked users</button>
        <button v-if="blockedTag" @click="emit('unblockTag',blockedTag)">Unblock #{{ blockedTag }}</button>
        <button v-if="filterCount" @click="emit('filters')">Edit filters</button>
        <button v-if="!isHome || filterCount" @click="emit('reset')">Clear search and filters</button>
      </div>
      <div ref="end" class="end">
        <button v-if="error || limited" @click="emit('load')">{{ error ? 'Retry' : 'Keep looking' }}</button>
        <span v-else-if="busy && entries.length" role="status">Loading more…</span>
        <button v-else-if="entries.length && more" @click="emit('load')">Load more</button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.explore { --gap:2px; --columns:3; max-width:1240px; margin:0 auto; display:flex; flex-direction:column; height:100%; color:#f9f8fb; background:#0b0b10; }
.bar { flex:none; padding:var(--top) var(--right) 0 var(--left); border-bottom:1px solid #09090c; }
header,.tool,.watch,.search-line,.search-field,nav,nav button,.metadata { display:flex; align-items:center; }
header { height:46px; gap:3px; }
h1 { flex:1; display:flex; align-items:baseline; min-width:0; gap:9px; font-size:22px; line-height:1.1; letter-spacing:-.7px; font-weight:760; }
h1 span { font-size:13px; font-weight:580; color:#aaa6b2; letter-spacing:-.2px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.tool,.watch { height:44px; justify-content:center; flex:none; position:relative; }
.tool { width:44px; font-size:22px; }
.tool :deep(svg), .watch :deep(svg), .search-field :deep(svg) { width:1em; height:1em; flex:none; }
.watch { gap:6px; padding:0 8px; font-weight:700; font-size:14px; }
.watch :deep(svg) { font-size:21px; }
.watch:disabled { opacity:.5; }
.search-line { position:relative; height:46px; gap:5px; margin-left:4px; }
.search-field { gap:9px; color:#b7b3c0; background:#222229; border-radius:12px; text-align:left; height:39px; padding:0 12px; flex:1; font-size:15px; min-width:0; }
.search-field.scoped { color:#fff; padding-right:45px; }
.search-field :deep(svg) { font-size:19px; }
.search-field span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.clear { position:absolute; right:49px; color:#ccc9d2; font-size:17px; }
.tool b { position:absolute; top:2px; right:0; font-size:11px; border-radius:20px; color:#26160a; background:var(--accent); min-width:17px; }
nav { gap:7px; overflow:auto; scrollbar-width:none; overscroll-behavior-x:contain; margin:0 calc(-1 * var(--right)) 0 calc(-1 * var(--left)); padding:0 calc(var(--right) + 4px) 4px calc(var(--left) + 4px); }
nav::-webkit-scrollbar,.wall::-webkit-scrollbar { display:none; }
nav button { font-size:13px; font-weight:600; height:34px; padding:0 8px; flex:none; position:relative; isolation:isolate; gap:3px; }
nav button::before { content:''; position:absolute; z-index:-1; inset:5px 0; border-radius:7px; background:#1d1d25; }
nav button[aria-pressed=true] { color:#121216; }
nav button[aria-pressed=true]::before { background:#faf9fb; }
nav button span { opacity:.7; }
nav button[data-reel-tag] { padding-inline:6px; gap:1px; white-space:nowrap; }
nav button[data-reel-tag]::before { inset:11px 0; border-radius:6px; }
.wall { flex:1; min-height:0; overflow-y:auto; overscroll-behavior:contain; scrollbar-width:none; padding-bottom:var(--bottom); container-type:inline-size; }
.tiles { display:grid; grid-template-columns:repeat(var(--columns),minmax(0,1fr)); grid-auto-rows:calc((100cqw + var(--gap)) / var(--columns) - var(--gap)); gap:var(--gap); }
.tile { position:relative; background:#1b1b22; min-width:0; overflow:hidden; isolation:isolate; }
.tile:nth-child(10n+3),.tile:nth-child(10n+6) { grid-row:span 2; }
.tile img { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; }
.tile:active img { opacity:.72; }
.tile:focus-visible { outline:2px solid var(--accent); outline-offset:-2px; z-index:1; }
.marked,.metadata { position:absolute; color:#fff; text-shadow:0 1px 3px #000; }
.metadata { inset:auto 0 0; gap:3px; padding:24px 7px 6px; background:linear-gradient(transparent,#0009); font-weight:650; font-size:clamp(11px,2.8vw,13px); line-height:1.3; font-variant-numeric:tabular-nums; }
.metadata :deep(svg) { width:1.05em; height:1.05em; }
.metadata span { margin-left:auto; }
.marked { top:7px; right:7px; width:17px; filter:drop-shadow(0 1px 3px #000a); }
.missing,.empty,.end { display:flex; justify-content:center; align-items:center; color:#bdb8c8; text-align:center; }
.missing,.empty { flex-direction:column; gap:10px; overflow-wrap:anywhere; }
.missing { margin:8px; font-size:12px; }
.missing svg,.empty svg { width:24px; }
.empty { padding-top:min(20vh,140px); }
.end { min-height:48px; font-size:13px; }
.empty button,.end button { color:var(--accent); min-height:44px; padding:0 16px; }
.placeholder:nth-child(3n+2) { background:#20202a; }
@supports not (width:1cqw) { .tiles { grid-auto-rows:calc((100vw - 4px)/3); } }
@media (min-width:620px) { .explore { --columns:5; } }
@media (min-width:850px) {
  .explore { --columns:6; }
  .bar { position:relative; }
  header { height:56px; }
  .search-line { position:absolute; top:calc(var(--top) + 5px); left:27%; right:24%; }
  .tool { font-size:24px; }
}
@media (max-width:380px) {
  h1 span { display:none; }
}
@media (max-width:355px) {
  h1 { font-size:19px; gap:6px; }
  h1 span { font-size:11px; }
  .search-field { font-size:14px; }
}
@media (max-height:500px) and (min-width:560px) {
  h1 span, .watch { font-size:0; gap:0; }
  .search-line { position:absolute; top:var(--top); left:30%; right:calc(var(--right) + 140px); }
}
</style>
