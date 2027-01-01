<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { forumGuidance, type ForumManifest, type ForumResponse, type ForumRow, type ForumStatus, type ForumTarget } from '~/shared/utils/forum'
import { jumpToBottom, pageScroller, pageScrollTop } from '~/shared/utils/page-scroll'

const props = defineProps<{ manifest: ForumManifest }>()
type Tab = 'watched' | 'search'
type Problem = Exclude<ForumStatus, 'ok'> | 'owner'
type View = { pages: ForumRow[][]; page: number; next?: string; loaded: boolean; busy: boolean; retryMore?: boolean; problem?: Problem; query: string; titlesOnly: boolean }
const makeView = (): View => ({ pages: [], page: 0, loaded: false, busy: false, query: '', titlesOnly: true })
const views = reactive({ watched: makeView(), search: makeView() })
const tabs: Tab[] = ['watched', 'search']
const tab = ref<Tab>('watched'), unread = ref(false), query = ref(''), titlesOnly = ref(true)
const starts = {latest:'Latest page', unread:'First unread', first:'First page'} as const
const start = ref<keyof typeof starts>('latest')
const startKey = 'inkrail:forum:' + props.manifest.id + ':open-at'
function rememberStart() {
  try { localStorage.setItem(startKey,start.value) } catch { /* The setting still works in this tab. */ }
}
const adult = useAdultVisibility(), mounted = ref(false)
const allowed = computed(() => props.manifest.contentRating !== 'ADULT' || adult.value)
const view = computed(() => views[tab.value])
const pageRows = computed(() => view.value.pages[view.value.page] || [])
const unreadCount = computed(() => pageRows.value.filter(row => row.unread).length)
const hasPager = computed(() => view.value.pages.length > 1 || !!view.value.next)
const hasNext = computed(() => view.value.page + 1 < view.value.pages.length || !!view.value.next)
const listTop = ref<HTMLElement>()
const visibleRows = computed(() => tab.value === 'watched' && unread.value ? pageRows.value.filter(row => row.unread) : pageRows.value)
function jumpToLastThread() {
  jumpToBottom(listTop.value?.querySelector<HTMLButtonElement>('li:last-child > button.thread'))
}
const settings = computed(() => ({ path: '/extension-settings', query: { source: props.manifest.id, from: 'sources' } }))
const searchInput = ref<HTMLInputElement>()
const route = useRoute(), router = useRouter()
const target = computed<ForumTarget | undefined>(() => {
  if (!mounted.value || !allowed.value) return
  const match = route.hash.match(/^#thread-([1-9]\d{0,18})-(unread|latest|[1-9]\d{0,5})(?:-post-([1-9]\d{0,18}))?$/)
  if (!match || +match[2]! > 100000) return
  return {id:match[1]!,page:match[2] === 'unread' || match[2] === 'latest' ? match[2] : +match[2]!,post:match[3]}
})
const currentRow = computed(() => pageRows.value.find(row => row.id === target.value?.id))
const fromThread = computed(() => target.value && String(history.state?.back || '').startsWith(route.path+'#thread-'))
let savedTop = 0
let opener: HTMLElement | null = null
function navigate(to: ForumTarget, replace = false) {
  const hash = '#thread-' + to.id + '-' + to.page + (to.post ? '-post-' + to.post : '')
  if (replace) void router.replace({hash})
  else void router.push({hash})
}
function read(row: ForumRow, event: MouseEvent) {
  savedTop = pageScrollTop()
  opener = event.currentTarget as HTMLElement
  const page = row.post || start.value === 'first' ? 1 : start.value === 'unread' && !row.unread ? 1 : start.value
  navigate({id:row.id,page, post:row.post})
}
function back() {
  const last = String(history.state?.back || '')
  if (last === route.path || fromThread.value) router.back()
  else void router.replace({hash:''})
}
function readThrough(id:string) {
  for (const item of [views.watched, views.search]) {
    for (const page of item.pages) {
      const row = page.find(v => v.id === id)
      if (row) row.unread = false
    }
  }
}
function expired(problem:Problem) {
  reset()
  views.watched.problem = views.search.problem = problem
}
function connected() {
  // A reader may have verified its session while the list was unmounted.
  for (const item of [views.watched, views.search]) {
    if (isAccountProblem(item.problem)) item.problem = undefined
  }
}
watch(target, async (to, previous) => {
  if (!previous || to || !allowed.value || !mounted.value) return
  if (!view.value.loaded && !view.value.problem) void load(tab.value)
  await nextTick()
  requestAnimationFrame(() => {
    if (target.value || !mounted.value) return
    opener?.focus({preventScroll:true})
    pageScroller().scrollTo({top:savedTop,behavior:'instant'})
  })
})
const now = ref(Date.now())
const isAccountProblem = (code?: Problem) => !!code && ['signed_out','invalid_credentials','verification','owner'].includes(code)
const loadingList = computed(() => !mounted.value || (view.value.busy && !pageRows.value.length))
const loadingMore = ref(false)
const busy = computed(() => views.watched.busy || views.search.busy)
const watchIds = computed(() => new Set(views.watched.pages.flatMap(page => page.map(row => row.id))))
let controller: AbortController | undefined

function elapsed(seconds: number) {
  const diff = Math.max(0, Math.round(now.value / 1000) - seconds)
  if (diff < 60) return 'now'
  if (diff < 3600) return Math.floor(diff / 60) + 'm'
  if (diff < 86400) return Math.floor(diff / 3600) + 'h'
  if (diff < 604800) return Math.floor(diff / 86400) + 'd'
  return new Date(seconds * 1000).toLocaleDateString('en', { day: 'numeric', month: 'short', ...(diff > 31536000 ? { year: 'numeric' } : {}) })
}
function reset() {
  controller?.abort()
  controller = undefined
  views.watched = makeView()
  views.search = makeView()
  query.value = ''
  unread.value = false
  loadingMore.value = false
}
function choose(next: Tab, keyboard = false) {
  tab.value = next
  if (keyboard) document.getElementById('forum-' + next)?.focus()
  else if (next === 'search') void nextTick(() => searchInput.value?.focus({ preventScroll: true }))
}
function resumeForum() {
  // A private search is cleared when the account changes. Do not replay it.
  if (tab.value === 'search' && !views.search.query) choose('watched')
  void load(tab.value)
}
async function changePage(step: -1 | 1) {
  const list = view.value
  const index = list.page + step
  if (busy.value || index < 0 || (step === 1 && !hasNext.value)) return
  if (list.pages[index]) {
    list.page = index
    if (list.problem !== 'expired') list.problem = undefined
    await revealPage(list)
  } else await load(tab.value, true)
}
async function revealPage(list: View) {
  await nextTick()
  if (list !== view.value || target.value || !mounted.value) return
  const panel = listTop.value
  if (panel && panel.getBoundingClientRect().top < 0)
    panel.scrollIntoView({block:'start', behavior:'instant'})
  panel?.focus({ preventScroll: true })
}
async function load(mode: Tab, append = false, submitted = false) {
  if (busy.value || !allowed.value) return
  const target = views[mode]
  if (submitted) {
    const next = query.value.trim()
    if (!next) return
    if (next !== target.query || titlesOnly.value !== target.titlesOnly) Object.assign(target, makeView(), { next: undefined })
    searchInput.value?.blur()
    target.query = next
    target.titlesOnly = titlesOnly.value
  }
  if (mode === 'search' && !target.query) return
  const cursor = append ? target.next : undefined
  if (append && !cursor) return
  const active = new AbortController()
  controller = active
  target.busy = true
  target.problem = undefined
  loadingMore.value = append
  try {
    const request = (): Promise<ForumResponse> => $fetch('/api/extensions/' + props.manifest.id + '/threads', {
      method: 'POST', retry: 0, signal: active.signal,
      body: mode === 'watched' ? { action: mode, cursor } : { action: mode, cursor, query: target.query, titlesOnly: target.titlesOnly }
    })
    let result = await request()
    // A fresh WebView can briefly fail the first visit. Never replay search,
    // a pagination cursor, a sign-in request or a verification challenge.
    if (!active.signal.aborted && mode === 'watched' && !cursor && (result.status === 'unavailable' || result.status === 'busy')) {
      await new Promise(resolve => setTimeout(resolve, 1500))
      if (active.signal.aborted) return
      result = await request()
    }
    if (active.signal.aborted) return
    if (result.status !== 'ok') {
      target.problem = result.status
      if (result.status === 'expired') target.next = undefined
      return
    }
    // Keep each visited page in its own tab. Returning to it needs no
    // new forum request and retains the user's unread and scroll state.
    const rows = Array.from(new Map((result.rows || []).map(row => [row.id, row])).values())
    if (!append) target.pages = [rows]
    else if (rows.length) target.pages.push(rows)
    target.page = target.pages.length - 1
    target.next = rows.length ? result.next : undefined
    target.loaded = true
    if (append) await revealPage(target)
    now.value = Date.now()
    const other = mode === 'watched' ? views.search : views.watched
    if (isAccountProblem(other.problem)) other.problem = undefined
  } catch (e: any) {
    if (!active.signal.aborted) target.problem = e.statusCode === 401 ? 'owner' : 'unavailable'
  } finally {
    if (active === controller) {
      target.busy = false
      loadingMore.value = false
      target.retryMore = append && !!target.next
      if (isAccountProblem(target.problem)) {
        query.value = ''
        unread.value = false
        for (const item of [views.watched, views.search]) {
          item.query = ''
          item.pages = []
          item.page = 0
          item.loaded = false
          item.next = undefined
          item.problem = target.problem
        }
      }
    }
  }
}
onMounted(() => {
  try {
    const saved = localStorage.getItem(startKey)
    if (saved==='latest' || saved==='unread' || saved==='first') start.value = saved
  } catch { /* Use the default when storage is unavailable. */ }
  mounted.value = true
  if (allowed.value && !target.value) void load('watched')
})
watch(allowed, value => {
  if (!mounted.value) return
  reset()
  tab.value = 'watched'
  if (value && !target.value) void load('watched')
}, { flush: 'sync' })
onBeforeUnmount(() => { mounted.value = false; controller?.abort() })
</script>

<template>
  <div class="forum-view mx-auto max-w-2xl px-3 pt-2 pb-24 sm:px-5">
    <ForumReader v-if="target" :manifest="manifest" :target="target" :initial-title="currentRow?.title"
      :return-label="fromThread ? 'Thread' : tab === 'watched' ? 'Watched' : 'Search'"
      @back="back" @open="navigate" @read="readThrough" @expired="expired" @connected="connected" />
    <div v-show="!target">
    <div class="list-nav">
      <NuxtLink class="back" to="/sources"><ActionIcon name="back" /> All sources</NuxtLink>
      <button v-if="allowed && visibleRows.length && !target" type="button" class="jump-bottom" :disabled="busy" @click="jumpToLastThread">
        Jump to bottom <ActionIcon name="last" class="rotate-90" />
      </button>
    </div>
    <header>
      <h1 class="font-serif">{{ manifest.name }}</h1>
      <label v-if="allowed" class="start" :title="'Open threads at '+starts[start].toLowerCase()">
        <span>{{ starts[start] }}</span><ActionIcon name="down" />
        <select v-model="start" aria-label="Open threads at" @change="rememberStart">
          <option v-for="(name,key) in starts" :key="key" :value="key">{{ name }}</option>
        </select>
      </label>
      <button class="tool" aria-label="Refresh threads" :disabled="busy || !allowed || (tab === 'search' && !view.query)" @click="load(tab)">
        <ActionIcon name="retry" :class="{ 'motion-safe:animate-spin': view.busy && !loadingMore }" />
      </button>
      <NuxtLink class="tool" aria-label="Source settings" :to="settings"><ActionIcon name="settings" /></NuxtLink>
    </header>
    <div class="tabs" role="tablist" aria-label="Threads">
      <button v-for="key in tabs" :id="'forum-' + key" :key="key" role="tab" aria-controls="thread-panel"
        :tabindex="tab === key ? 0 : -1" :aria-selected="tab === key" @click="choose(key)"
        @keydown.left.prevent="choose(key === 'watched' ? 'search' : 'watched', true)" @keydown.right.prevent="choose(key === 'watched' ? 'search' : 'watched', true)">
        <ActionIcon :name="key === 'watched' ? 'bookmark' : 'search'" />{{ key === 'watched' ? 'Watched' : 'Search' }}
      </button>
    </div>
    <section id="thread-panel" ref="listTop" tabindex="-1" role="tabpanel" :aria-labelledby="'forum-' + tab" :aria-busy="view.busy">
      <div v-if="mounted && !allowed" class="notice">
        <ActionIcon name="lock" />
        <h2>This source is hidden</h2>
        <p>Enable adult sources on this device to see this forum.</p>
        <button class="btn btn-quiet" @click="adult = true">Show adult sources</button>
      </div>
      <template v-else>
        <form v-if="tab === 'search'" role="search" class="search-area" @submit.prevent="load('search', false, true)">
          <div class="flex items-center gap-2">
            <input ref="searchInput" v-model="query" type="search" placeholder="Search threads" aria-label="Search threads" class="field min-w-0" maxlength="160" autocomplete="off" enterkeyhint="search" />
            <button class="submit" type="submit" :disabled="busy || !query.trim()" aria-label="Search forum"><ActionIcon name="search" /></button>
          </div>
          <label class="scope"><input v-model="titlesOnly" type="checkbox" /> Titles only</label>
        </form>
        <div v-if="tab === 'watched' || hasPager" class="summary">
          <ForumListPager v-if="hasPager" compact :page="view.page + 1" :next="hasNext" :busy="busy" :loading="view.busy && loadingMore" @turn="changePage" />
          <span v-else>{{ view.loaded ? pageRows.length + ' loaded · ' + unreadCount + ' unread' : 'Latest activity' }}</span>
          <button v-if="tab === 'watched' && view.loaded" class="unread-only" :aria-pressed="unread" @click="unread = !unread"><span class="dot" /> Unread only<span v-if="hasPager" class="unread-count">{{ unreadCount }}</span></button>
        </div>
        <div v-if="loadingList" role="status" class="placeholder">
          <span class="sr-only">Loading threads</span>
          <div v-for="i in 7" :key="i" class="ghost" aria-hidden="true">
            <i v-if="tab==='watched'" class="thumb" /><span class="thread-copy"><i /><i /><i /></span>
          </div>
        </div>
        <div v-else-if="view.problem && !pageRows.length" class="notice" role="status">
          <ActionIcon :name="isAccountProblem(view.problem) ? 'lock' : 'info'" />
          <h2>{{ view.problem === 'owner' ? 'Private source' : view.problem === 'signed_out' ? 'Connect ' + manifest.name : view.problem === 'verification' ? 'Verification needed' : 'Couldn’t load threads' }}</h2>
          <p>{{ forumGuidance[view.problem] }}</p>
          <NuxtLink v-if="view.problem === 'owner'" class="btn btn-primary" :to="{ path: '/login', query: { returnTo: route.fullPath } }">Unlock Inkrail</NuxtLink>
          <ForumSessionAction v-else-if="view.problem === 'verification'" class="mt-4" :source="manifest.id" @ready="resumeForum" />
          <NuxtLink v-else-if="isAccountProblem(view.problem)" class="btn btn-primary" :to="settings"><ActionIcon name="settings" /> Source settings</NuxtLink>
          <button v-else class="btn btn-quiet" :disabled="busy" @click="load(tab)">Retry</button>
          <ForumSessionAction v-if="view.problem === 'unavailable'" class="mt-2" :source="manifest.id" unavailable @ready="load(tab)" />
        </div>
        <div v-else-if="tab === 'search' && !view.loaded" class="notice">
          <ActionIcon name="search" /><h2>Find a thread</h2>
          <p>Search {{ manifest.name }} by title, or turn off “Titles only” to include posts.</p>
        </div>
        <template v-else>
          <p v-if="tab === 'search'" class="results-label" role="status">{{ pageRows.length }} {{ pageRows.length === 1 ? 'thread' : 'threads' }} for “{{ view.query }}”</p>
          <div v-if="!visibleRows.length" class="notice">
            <ActionIcon :name="tab === 'search' ? 'search' : 'bookmark'" />
            <h2>{{ tab === 'search' ? 'No matches' : unread ? 'No unread threads here' : 'No watched threads yet' }}</h2>
            <p>{{ tab === 'search' ? 'Try a shorter term or include posts.' : unread ? 'Try another page or turn off the filter.' : 'Watch a thread on ' + manifest.name + ' and refresh this list.' }}</p>
            <button v-if="tab === 'watched' && unread" class="btn btn-quiet" @click="unread = false">Show all on this page</button>
          </div>
          <ul v-else>
            <li v-for="row in visibleRows" :key="row.id">
              <button type="button" class="thread" :disabled="busy" :class="{ fresh: row.unread }" @click="read(row,$event)">
                <ForumPicture v-if="tab==='watched' || row.thumbnail" class="thumb" :source="manifest.id" :token="row.thumbnail"
                  :initial="Array.from(row.title)[0]?.toUpperCase()" />
                <span class="thread-copy">
                <span class="row-top">
                  <span v-if="row.unread" class="dot"><span class="sr-only">Unread</span></span>
                  <ActionIcon v-if="tab === 'search' && watchIds.has(row.id)" name="bookmark" class="text-gold" />
                  <span dir="auto">{{ row.forum || manifest.name }}</span>
                  <time v-if="row.activity" :datetime="new Date(row.activity * 1000).toISOString()" :title="new Date(row.activity * 1000).toLocaleString()">{{ elapsed(row.activity) }}</time>
                </span>
                <span class="thread-title" dir="auto">{{ row.title }}</span>
                <span class="stats">
                  <span v-if="row.author" dir="auto">{{ row.author }}</span>
                  <span v-if="row.replies">{{ row.replies }} {{ row.replies === '1' ? 'reply' : 'replies' }}</span>
                  <span v-if="row.views">{{ row.views }} views</span>
                </span>
                </span>
                <ActionIcon class="chevron" name="next" />
              </button>
            </li>
          </ul>
          <p v-if="view.problem" class="retry" role="alert">{{ forumGuidance[view.problem] }}
            <button class="text-gold" @click="load(tab, view.retryMore)">Retry</button>
          </p>
          <ForumListPager v-if="hasPager" :page="view.page + 1" :next="hasNext" :busy="busy" :loading="view.busy && loadingMore" @turn="changePage" />
        </template>
      </template>
    </section>
    </div>
  </div>
</template>

<style scoped>
.forum-view { font-size: .9rem; }
.forum-view header, .back, .tool, .tabs, .tabs button, .summary, .summary .unread-only, .submit, .scope, .row-top, .stats { display: flex; align-items: center; }
.forum-view header { gap: .4rem; margin-bottom: .7rem; }
.list-nav { display:flex; align-items:center; justify-content:space-between; }
.back, .jump-bottom { display:flex; align-items:center; min-height:44px; gap:3px; color:var(--accent); font-size:.84rem; }
.back svg, .jump-bottom svg { width:16px; height:16px; }
.jump-bottom { padding-inline:.4rem; margin-right:-.4rem; border-radius:.8rem; }
.jump-bottom:active { background:var(--accent-soft); }
@media (hover:hover) { .jump-bottom:enabled:hover { background:var(--accent-soft); } }
.jump-bottom:disabled { opacity:.35; }
h1 { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; margin-right: auto; font-size: clamp(1.5rem, 6.5vw, 2rem); font-weight: 600; line-height: 1.2; letter-spacing: -.035em; }
.start { display:flex; position:relative; flex:none; align-items:center; gap:4px; min-height:42px; padding-inline:.55rem; color:var(--accent); font-size:.8rem; font-weight:590; }
.start svg { width:14px; height:14px; }
.start select { position:absolute; inset:0; opacity:0; width:100%; height:100%; font-size:16px; cursor:pointer; }
.start:focus-within { border-radius:.7rem; outline:2px solid var(--accent); }
.tool, .submit { width: 42px; height: 42px; justify-content: center; flex: none; border-radius: .9rem; background: var(--panel); }
.tool svg, .submit svg { width: 20px; height: 20px; }
.tabs { padding: 3px; gap: 4px; border-radius: 99px; background: var(--panel-soft); box-shadow: inset 0 0 0 1px var(--line); }
.tabs button { flex: 1; justify-content: center; gap: .45rem; color: var(--muted); font-weight: 580; font-size: .865rem; border-radius: inherit; min-height: 38px; }
.tabs button[aria-selected=true] { color: var(--accent); background: var(--accent-soft); box-shadow: inset 0 0 0 1px #ffab8926; }
.tabs svg { width: 17px; height: 17px; }
#thread-panel { scroll-margin-top: 64px; outline: none; }
.unread-count { min-width:1.4rem; padding:.06rem .35rem; border-radius:1rem; background:var(--accent-soft); color:var(--accent); font-variant-numeric:tabular-nums; }
.summary { justify-content: space-between; font-size: .77rem; min-height: 48px; color: var(--muted); }
.summary .unread-only { min-height: 42px; gap: .42rem; font-weight: 600; }
.summary .unread-only[aria-pressed=true] { color: var(--accent); }
.summary .unread-only[aria-pressed=false] .dot { background: transparent; border: 1px solid currentColor; }
.dot { display: inline-block; height: 7px; width: 7px; flex: none; border-radius: 50%; background: var(--accent); }
.search-area { margin-top: .8rem; }
.search-area input[type=search] { padding: .57rem .8rem; font-size: 16px; }
.submit { background: var(--accent); color: var(--ink); }
.scope { width: fit-content; gap: 7px; min-height: 42px; font-size: .82rem; }
.scope input { width: 16px; height: 16px; accent-color: var(--accent); }
.notice { display: grid; justify-items: center; padding: 2rem 1rem; text-align: center; border-radius: 1.15rem; background: var(--panel); border: 1px solid var(--line); }
.notice > svg { color: var(--accent); height: 44px; width: 44px; padding: 10px; border-radius: 50%; background: var(--accent-soft); }
.notice h2 { margin-top: .75rem; font-size: 1.15rem; font-weight: 660; letter-spacing: -.02em; }
.notice p { max-width: 33ch; color: var(--muted); font-size: .85rem; margin-top: .3rem; line-height: 1.5; }
.notice .btn { margin-top: 1rem; }
.results-label, .retry { margin: 0 0 .65rem; color: var(--muted); font-size: .815rem; overflow-wrap: anywhere; }
.thread, .ghost { display:flex; width:100%; gap:.7rem; align-items:center; text-align:left; padding:.7rem .08rem; border-top:1px solid var(--line); }
.thread-copy { min-width:0; flex:1; display:grid; grid-template-columns:minmax(0,1fr); gap:.24rem; }
.thumb, .ghost i.thumb { flex:none; width:clamp(58px,17vw,78px); height:auto; aspect-ratio:1.2; border-radius:.68rem; font:600 1.3rem Georgia,serif; box-shadow:inset 0 0 0 1px var(--line); }
.chevron { color:var(--muted); width:16px; height:16px; opacity:.75; }
.thread:focus-visible { outline:2px solid var(--accent); outline-offset:-2px; border-radius:10px; }
.thread:active, .tool:active { background: var(--accent-soft); }
.row-top, .stats { line-height: 1.25; font-size: .765rem; color: var(--muted); gap: .45rem; }
.row-top svg, .stats svg { flex: none; width: 14px; height: 14px; }
.row-top span:not(.dot), .stats span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.row-top time, .stats svg { flex: none; margin-left: auto; }
.fresh .row-top { color: var(--accent); }
.thread-title { display: -webkit-box; overflow: hidden; -webkit-line-clamp: 2; -webkit-box-orient: vertical; font-size: .99rem; font-weight: 540; letter-spacing: -.01em; line-height: 1.32; overflow-wrap: anywhere; }
.fresh .thread-title { font-weight: 680; }
.stats span + span { flex: none; }
.stats span + span::before { content: '·'; margin-right: .45rem; color: var(--muted); }
.ghost .thread-copy { gap: 8px; padding-block:3px; }
.ghost i { background: var(--panel-soft); height: 11px; width: 34%; border-radius: 5px; }
.ghost i:nth-child(2) { width: 75%; height: 16px; }
.ghost i:last-child { width: 52%; }
@media (max-width:365px) {
  .start { padding-inline:.2rem; font-size:.75rem; }
  .forum-view header { gap:.25rem; }
  .tool { width:38px; }
  .thread, .ghost { gap:.5rem; }
  .stats span:nth-child(3),.chevron { display:none; }
}
@media (prefers-reduced-motion:no-preference) {
  .ghost i { animation: forum-shimmer 1.25s ease-in-out infinite alternate; }
  .tabs button, .tool { transition: color .16s, background-color .16s; }
}
@keyframes forum-shimmer { to { opacity: .42; } }
</style>
