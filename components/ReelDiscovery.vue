<script setup lang="ts">
import { ref, shallowRef, computed, watch, reactive, onMounted, onBeforeUnmount } from 'vue'
import { ofetch } from 'ofetch'
import { defaultReelFilters, reelSorts, reelOrderLabels, reelTarget, reelSearch, reelTags, reelTagKey, withReelTags,
  type ReelDiscovery, type ReelFilters, type ReelTarget, type ReelSuggestions, type ReelTopic } from '~/shared/utils/reels'

const props = defineProps<{
  blocked: Set<string>
  blockedTags: Set<string>
  page: 'search' | 'filters'; endpoint: string; target: ReelTarget; filters: ReelFilters; related: string[]; saved: boolean; name: string
}>()
const emit = defineEmits<{ close: []; apply: [target: ReelTarget, filters: ReelFilters, saved: boolean] }>()
const filterMode = props.page === 'filters'
const draft = reactive({ ...props.filters })
const sort = ref(props.target.order)
const orders = computed(() => props.saved ? [] : reelSorts(props.target.mode))
const section = ref<ReelDiscovery>(props.target.mode === 'creator' ? 'creators' : props.target.mode === 'niche' ? 'niches' : 'tags')
const tabs = [{ id: 'tags', name: 'Tags' }, { id: 'creators', name: 'Creators' }, { id: 'niches', name: 'Niches' }] as const
const text = ref(['search', 'creator'].includes(props.target.mode) ? props.target.q : '')
const picked = ref(reelTags(props.target))
const allowed = (tag: string) => !props.blockedTags.has(reelTagKey(tag))
watch(() => props.blockedTags, () => { picked.value = picked.value.filter(allowed) }, { immediate: true })
const query = computed(() => text.value.trim().replace(/^[@#]/, ''))
const items = shallowRef<ReelTopic[]>([])
const failed = ref(false), busy = ref(false), more = ref(false)
const field = ref<HTMLInputElement>()
const selectedTags = ref<HTMLElement>()
const viewportStyle = shallowRef<Record<string, string>>()
// Reels run outside the normal layout. On iOS the keyboard shrinks and can pan
// the visual viewport while a native dialog stays in the full layout viewport.
function fitSearch() {
  const view = window.visualViewport
  if (!view || view.height <= 0 || view.scale !== 1) return
  viewportStyle.value = { '--search-height': view.height + 'px', '--search-top': Math.max(0, view.offsetTop) + 'px' }
}
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })
const options = [
  { label: 'Audio', key: 'audio', values: [['all', 'Any'], ['sound', 'With sound'], ['silent', 'Silent']] },
  { label: 'Length', key: 'duration', values: [['all', 'Any'], ['short', '< 15s'], ['medium', '15–30s'], ['long', '> 30s']] },
  { label: 'Frame', key: 'orientation', values: [['all', 'Any'], ['portrait', 'Portrait'], ['landscape', 'Wide'], ['square', 'Square']] }
] as const
let current = 0
let timeout: ReturnType<typeof setTimeout> | undefined
let pending: AbortController | undefined
function toggleTag(tag: string) {
  const tags = picked.value
  if (tags.includes(tag)) picked.value = tags.filter(value => value !== tag)
  else if (tags.length < 10 && tags.join(',').length + tag.length < 300) {
    picked.value = [...tags, tag]
    if (props.target.mode !== 'search') text.value = ''
  }
}
function searchTag(tag: string) {
  emit('apply', reelTarget('tags', tag, sort.value), { ...draft }, false)
}
defineExpose({ picked, toggleTag, searchTag })
function open(target: ReelTarget, saved = false) {
  const base = reelTarget(target.mode, target.q, sort.value)
  const tags = target.mode === 'tags' && !filterMode ? [...picked.value, ...reelTags(target)] : picked.value
  emit('apply', base.mode === 'clip' ? base : withReelTags(base, tags), { ...draft }, saved)
}
function choose(topic: ReelTopic) {
  if (section.value === 'tags') {
    if (picked.value.length) toggleTag(topic.key)
    else if (props.target.mode === 'search' && query.value === props.target.q) {
      toggleTag(topic.key)
      open(props.target)
    }
    else open(reelTarget('tags', topic.key))
  } else open(reelTarget(section.value === 'creators' ? 'creator' : 'niche', topic.key))
}
function submit() {
  if (filterMode) return open(reelTarget(props.target.mode, props.target.q, sort.value), props.saved)
  if (section.value === 'creators' && query.value) return open(reelTarget('creator', query.value))
  if (section.value === 'niches') {
    if (items.value[0]) choose(items.value[0])
    return
  }
  open(reelSearch(text.value))
}
function reset() {
  Object.assign(draft, defaultReelFilters)
  sort.value = reelTarget(props.target.mode, props.target.q).order
}
async function load(next = false) {
  const request = pending = new AbortController()
  busy.value = true
  failed.value = false
  try {
    const page = next ? current + 1 : 1
    const response = await ofetch<ReelSuggestions>(props.endpoint + '/discover', {
      query: { kind: section.value, q: query.value.slice(0, 120), page }, signal: request.signal, retry: 0
    })
    if (request.signal.aborted) return
    const combined = next ? [...items.value, ...response.items] : response.items
    items.value = [...new Map(combined.map(item => [item.key, item])).values()]
    more.value = response.hasNext
    current = page
  } catch {
    if (!request.signal.aborted) failed.value = true
  } finally { if (!request.signal.aborted) busy.value = false }
}
if (!filterMode) {
  watch(picked, (tags, previous) => {
    const strip = selectedTags.value
    if (strip && tags.length > previous.length) strip.scrollLeft = strip.scrollWidth
  }, { flush: 'post' })
  watch(text, value => {
    if (value.startsWith('@')) section.value = 'creators'
    if (value.startsWith('#')) section.value = 'tags'
  })
  watch([section, query, () => section.value === 'creators' ? props.blocked : props.blockedTags], () => {
    clearTimeout(timeout)
    pending?.abort()
    items.value = []
    more.value = failed.value = false
    busy.value = true
    timeout = setTimeout(() => { void load() }, query.value ? 240 : 0)
  }, { immediate: true })
  onMounted(() => {
    window.visualViewport?.addEventListener('resize', fitSearch)
    window.visualViewport?.addEventListener('scroll', fitSearch)
    window.addEventListener('resize', fitSearch)
    fitSearch()
    field.value?.focus({ preventScroll: true })
  })
  onBeforeUnmount(() => {
    window.visualViewport?.removeEventListener('resize', fitSearch)
    window.visualViewport?.removeEventListener('scroll', fitSearch)
    window.removeEventListener('resize', fitSearch)
  })
}
onBeforeUnmount(() => { clearTimeout(timeout); pending?.abort() })
</script>

<template>
  <AppDialog :title="filterMode ? 'Filter clips' : 'Search ' + name" :class="{ 'reel-search': !filterMode }"
    :style="viewportStyle" @close="emit('close')">
    <form class="discover" :class="{ filters: filterMode }" @submit.prevent="submit">
      <template v-if="filterMode">
        <div v-if="picked.length" class="tag-strip applied-tags" role="group" aria-label="Filter tags">
          <button v-for="tag in picked" :key="tag" type="button" :data-reel-tag="tag" @click="toggleTag(tag)">#{{ tag }} <ActionIcon name="clear" /></button>
        </div>
        <fieldset v-if="orders.length">
          <legend>Sort by</legend>
          <div class="choices sort">
            <button v-for="key in orders" :key="key" type="button" :aria-pressed="sort === key" @click="sort = key">{{ reelOrderLabels[key] }}</button>
          </div>
        </fieldset>
        <fieldset v-for="group in options" :key="group.key">
          <legend>{{ group.label }}</legend>
          <div class="choices">
            <button v-for="[key, label] in group.values" :key="key" type="button" :aria-pressed="draft[group.key] === key"
              @click="Object.assign(draft, { [group.key]: key })">{{ label }}</button>
          </div>
        </fieldset>
        <label class="verified">Verified creators only<input v-model="draft.verified" type="checkbox" role="switch" /></label>
        <div class="submit-row">
          <button type="button" class="btn btn-quiet" @click="reset">Reset</button>
          <button class="btn btn-primary" type="submit">Apply filters</button>
        </div>
      </template>
      <template v-else>
        <div class="searchbox">
          <ActionIcon name="search" />
          <input ref="field" v-model="text" :aria-label="'Search ' + name" type="search" autocomplete="off" autocapitalize="none"
            autocorrect="off" spellcheck="false" enterkeyhint="search" maxlength="120"
            :placeholder="section === 'creators' ? 'Search creators or enter @username' : section === 'niches' ? 'Find a niche' : 'Search clips, #tags or @username'" />
          <button type="submit" :disabled="section === 'niches' && !items.length" aria-label="Run search"><ActionIcon name="next" /></button>
        </div>
        <div class="choices">
          <button v-for="tab in tabs" :key="tab.id" type="button" :aria-pressed="section === tab.id"
            @click="section = tab.id">{{ tab.name }}</button>
        </div>
        <template v-if="section === 'tags'">
          <div v-if="picked.length" class="picked">
            <div ref="selectedTags" class="tag-strip" role="group" aria-label="Selected tags">
              <button v-for="tag in picked" :key="tag" type="button" :data-reel-tag="tag" @click="toggleTag(tag)">#{{ tag }} <ActionIcon name="clear" /></button>
            </div>
            <button class="run" type="submit">Show clips</button>
          </div>
          <div v-if="!query && related.length" class="related tag-strip" role="group" aria-label="Related tags">
            <button v-for="tag in related" :key="tag" type="button" :data-reel-tag="tag" :aria-pressed="picked.includes(tag)" @click="toggleTag(tag)">#{{ tag }}</button>
          </div>
          <p class="label">{{ query ? 'Suggested tags' : 'Trending tags' }} <span>Use + to combine</span></p>
        </template>
        <div class="results" :aria-busy="busy">
          <div v-for="topic in items" :key="topic.key" class="result" :data-reel-tag="section === 'tags' ? topic.key : undefined">
            <button class="topic" type="button" @click="choose(topic)">
              <ReelIcon :name="section === 'tags' ? 'tag' : section === 'creators' ? 'at' : 'stack'" />
              <span>
                <b>{{ section === 'creators' ? topic.key : topic.label }}</b>
                <small v-if="section === 'creators' && topic.label !== topic.key">{{ topic.label }}</small>
              </span>
              <ActionIcon v-if="topic.verified" name="check" class="text-gold" />
              <small v-if="topic.count">{{ compact.format(topic.count) }}</small>
            </button>
            <button v-if="section === 'tags'" type="button" :aria-label="(picked.includes(topic.key) ? 'Remove ' : 'Combine ') + topic.key"
              :aria-pressed="picked.includes(topic.key)" class="combine" @click="toggleTag(topic.key)">
              <ActionIcon :name="picked.includes(topic.key) ? 'check' : 'plus'" />
            </button>
          </div>
          <p v-if="busy" role="status" class="message">Searching…</p>
          <p v-else-if="failed" class="message">Suggestions unavailable. <button type="button" @click="load(!!items.length)">Retry</button></p>
          <button v-else-if="more" class="message" type="button" @click="load(true)">Load more</button>
          <p v-else-if="!items.length" class="message">No {{ section }} found.</p>
        </div>
      </template>
    </form>
  </AppDialog>
</template>

<style scoped>
.discover { display:grid; gap:14px; min-width:0; grid-template-columns:minmax(0,1fr); font-size:14px; }
.discover :is(button,input) { min-height:44px; touch-action:manipulation; }
button { user-select:none; border-radius:10px; }
button:active { transform:scale(.97); }
legend,.label { font-weight:650; margin-bottom:6px; }
.label { margin:0; display:flex; justify-content:space-between; align-items:center; }
.label span,small,.message { color:var(--muted); font-size:12px; font-weight:450; }
.filters { gap:10px; }
.filters legend { margin-bottom:3px; font-size:13px; }
.choices { display:flex; gap:2px; padding:2px; background:#0c0b1280; border:1px solid #ffffff0e; border-radius:9px; }
.discover .choices button { flex:1; min-height:28px; padding:2px; border-radius:7px; font-size:13px; line-height:1.2; color:#c8c3d3; }
.choices button[aria-pressed=true], .related [aria-pressed=true] { background:#ffab8922; color:var(--accent); font-weight:650; }
.sort { display:grid; grid-template-columns:repeat(3,1fr); }
.verified { display:flex; align-items:center; min-height:32px; justify-content:space-between; }
.discover .verified input { width:20px; min-height:20px; accent-color:var(--accent); }
.submit-row { display:grid; gap:10px; grid-template-columns:1fr 2fr; }
dialog.reel-search.app-dialog {
  --visible:min(100dvh,var(--search-height,100dvh));
  --sheet:min(660px,calc(var(--visible) - env(safe-area-inset-top,0px) - 12px));
  position:fixed; top:var(--search-top,0px); bottom:auto; height:var(--sheet); max-height:none;
  margin:calc((var(--visible) - var(--sheet)) / 2) auto 0; padding:0; overflow:hidden; container:reel-search / size;
}
@media (max-width:639px) {
  dialog.reel-search.app-dialog { margin-top:calc(var(--visible) - var(--sheet)); }
}
.reel-search :deep(> section) {
  height:100%; display:flex; flex-direction:column; gap:10px; padding:0 16px max(10px,env(safe-area-inset-bottom,0px));
}
.reel-search :deep(.dialog-heading) { flex:none; position:static; margin:0; padding:6px 0; border-bottom:1px solid var(--line); }
.reel-search .discover { min-height:0; display:flex; flex:1; flex-direction:column; gap:10px; }
.reel-search .discover > :not(.results) { flex:none; min-width:0; }
.searchbox,.result,.topic,.combine,.picked,.tag-strip { display:flex; align-items:center; }
.searchbox { background:#111017; border-radius:13px; border:1px solid var(--line); padding-left:12px; gap:9px; }
.searchbox:focus-within { border-color:var(--accent); }
.searchbox input { flex:1; min-width:0; outline:0; background:none; font-size:16px; }
.searchbox button,.combine { min-width:44px; font-size:20px; color:var(--accent); justify-content:center; }
.searchbox button { display:grid; place-items:center; }
.picked { gap:8px; }
.tag-strip { min-width:0; gap:6px; padding-block:5px; overflow-x:auto; overflow-y:hidden; overscroll-behavior-x:contain; scrollbar-width:none; }
.tag-strip::-webkit-scrollbar { display:none; }
.discover .tag-strip button,.discover .picked .run {
  position:relative; display:inline-flex; align-items:center; gap:2px; flex:none; width:max-content; white-space:nowrap;
  min-height:0; padding:1px 5px; border:1px solid var(--line); border-radius:6px; font-size:13px; line-height:1.2;
}
.discover .tag-strip button::after,.picked .run::after { content:''; position:absolute; inset:-6px -2px; }
.tag-strip button:focus-visible { outline-offset:-3px; }
.picked .tag-strip { flex:1; }
.picked button,.applied-tags button { background:var(--accent-soft); color:var(--accent); }
.picked .run { color:var(--ink); background:var(--accent); font-weight:650; }
.results { flex:1; min-height:0; overflow-y:auto; overscroll-behavior:contain; }
.result { border-bottom:1px solid var(--line); padding:2px 0; }
.topic { gap:10px; flex:1; text-align:left; min-width:0; padding:4px; }
.topic svg { width:18px; height:18px; flex-shrink:0; }
.topic span { flex:1; min-width:0; }
.topic b,.topic span small { display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-weight:500; }
.combine[aria-pressed=true] { background:var(--accent-soft); }
.message { display:block; width:100%; text-align:center; padding:14px; }
.message button,button.message { color:var(--accent); }
@media (hover:hover) and (pointer:fine) { button:hover { background:#ffffff0c; } }
@media (max-height:530px) { .discover { gap:7px; } }
@container reel-search (max-height:540px) {
  .reel-search :deep(> section),.reel-search .discover { gap:6px; }
  .reel-search :deep(> section) { padding-bottom:10px; }
  .reel-search :deep(.dialog-heading) { padding:3px 0; }
}
@container reel-search (max-height:410px) {
  .reel-search :deep(> section) { padding-top:8px; }
  .reel-search :deep(.dialog-heading) { position:absolute; top:9px; right:16px; padding:0; border:none; }
  .reel-search :deep(.dialog-heading h2) { display:none; }
  .searchbox { margin-right:52px; }
}
@container reel-search (max-height:370px) {
  .picked ~ .label { display:none; }
}
@container reel-search (max-height:335px) {
  .reel-search .discover { overflow-y:auto; overscroll-behavior:contain; }
  .searchbox { position:sticky; top:0; z-index:1; box-shadow:0 0 0 6px var(--panel),52px 0 var(--panel); }
  .reel-search :deep(.dialog-heading) { z-index:2; }
  .results { flex:none; overflow:visible; }
}
</style>
