<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, provide, ref, shallowReactive, shallowRef, watch } from 'vue'
import { forumGuidance, type ForumManifest, type ForumTarget, type ForumPart, type ForumMedia, type ForumStatus, type ForumResponse, type ThreadPage } from '~/shared/utils/forum'
import { jumpToBottom, pageScroller, pageScrollTop } from '~/shared/utils/page-scroll'
import { forumReader, type ElementPart, type Photo } from '~/utils/forum-media'
import { forumArchiveKey } from '~/composables/useForumArchive'

const props = defineProps<{manifest:ForumManifest; target:ForumTarget; initialTitle?:string; returnLabel:string}>()
type Problem = Exclude<ForumStatus,'ok'> | 'owner'
const emit = defineEmits<{back:[]; open:[to:ForumTarget, replace?:boolean]; read:[id:string]; expired:[problem:Problem]; connected:[]}>()
const route = useRoute()
const thread = shallowRef<ThreadPage>(), busy = ref(false), problem = ref<Problem>()
const archive=useForumArchive(props.manifest,thread)
const {notice:archiveNotice,saved:archiveCount,slug:archiveSlug,busy:archiving}=archive
provide(forumArchiveKey,archive)
const focus = ref(''), jump = ref(false), number = ref(1), jumpInput = ref<HTMLInputElement>()
const mode = ref<'posts'|'media'>('posts')
const filters = ['All','Images','Video'] as const
const filter = ref<typeof filters[number]>('All')
const revealed = shallowReactive(new Set<ElementPart>())
const previews = shallowReactive(new Map<string,ForumMedia[]>())
const viewer = ref(-1), postScroll = ref(0)
const paging = ref<HTMLElement>()
const origin = computed(() => new URL(props.manifest.baseUrl).origin)
const outside = computed(() => {
  const current = thread.value
  if (current) return origin.value + current.path + (current.page > 1 ? 'page-' + current.page : '')
  const to = props.target
  return origin.value + '/threads/' + to.id + '/' + (to.post ? 'post-'+to.post : typeof to.page === 'string' ? to.page : to.page===1?'':'page-'+to.page)
})
const account = computed(() => !!problem.value && ['owner','signed_out','verification','invalid_credentials'].includes(problem.value))
const collection = computed(() => {
  const items: ForumMedia[] = [], spoilers: ElementPart[] = []
  function flatten(parts:ForumPart[]) {
    for (const part of parts) {
      if (part.kind === 'element') {
        if (part.format === 'spoiler' && !revealed.has(part)) spoilers.push(part)
        else flatten(part.children)
      } else if (part.kind==='share' && previews.has(part.token) && !part.service) {
        flatten(previews.get(part.token)!)
      } else if ('token' in part || part.kind === 'embed') items.push(part)
    }
  }
  for (const post of thread.value?.posts || []) flatten(post.parts)
  return {items, spoilers}
})
const images = computed(() => collection.value.items.filter((item): item is Photo => item.kind==='image'))
const videos = computed(() => collection.value.items.filter(item=>item.kind==='video' || item.kind==='embed' || (item.kind==='share' && item.service)))
const counts = computed(() => ({All:collection.value.items.length,Images:images.value.length,Video:videos.value.length}))
const playback = computed(() => filter.value==='Video' ? videos.value :
  filter.value==='Images' ? [] : collection.value.items.filter(item=>item.kind!=='image'))
function mediaKey(item:ForumMedia,i:number) {
  return [item.kind, 'token' in item ? item.token : item.provider+'-'+item.key+'-'+item.href, i].join(':')
}
const formatter = new Intl.DateTimeFormat('en',{day:'numeric',month:'short',year:'numeric',hour:'numeric',minute:'2-digit'})
const when = (seconds:number) => formatter.format(new Date(seconds*1000))
let current: AbortController | undefined
function scroll(y:number) {pageScroller().scrollTo({top:y,behavior:'instant'})}
function scrollToPost(id:string) {
  const element = document.getElementById('forum-post-'+id)
  if (element) {
    focus.value = id
    element.scrollIntoView({block:'start',behavior:'instant'})
    element.focus({preventScroll:true})
    return true
  }
  return false
}
function open(to:ForumTarget) {
  if (to.id===props.target.id && to.post && scrollToPost(to.post)) return
  if (to.id===props.target.id && !to.post && to.page===thread.value?.page) return scroll(0)
  emit('open',{id:to.id,page:to.page,post:to.post})
}
provide(forumReader,{
  source:props.manifest.id, open, previews,
  photo: image => {viewer.value = images.value.indexOf(image)},
  quote: id => open({id:props.target.id,page:1,post:id}),
  hidden: part => !revealed.has(part),
  toggle: part => { if (revealed.has(part)) revealed.delete(part); else revealed.add(part) }
})
async function changeMode(next:'posts'|'media') {
  if (mode.value===next) return
  if (mode.value==='posts') postScroll.value = pageScrollTop()
  mode.value = next
  await nextTick()
  scroll(next==='media' ? 0 : postScroll.value)
}
function go(page:number) {
  jump.value = false
  if (busy.value || !thread.value || !Number.isInteger(page) || page<1 || page>thread.value.pages) return
  if (page===thread.value.page) return scroll(0)
  emit('open',{id:props.target.id,page},true)
}
async function pagePicker() {
  if (!thread.value) return
  number.value = thread.value.page
  jump.value = true
  await nextTick()
  jumpInput.value?.focus()
  jumpInput.value?.select()
}
async function load(refresh = false) {
  current?.abort()
  const controller = new AbortController()
  current = controller
  const {signal} = controller
  const lastPage = thread.value?.page
  const to = refresh && thread.value && props.target.page!=='latest' ? {id:thread.value.id,page:thread.value.page} : props.target
  const top = refresh ? pageScrollTop() : 0
  busy.value = true
  problem.value = undefined
  viewer.value = -1
  jump.value = false
  if (!refresh) {
    thread.value = undefined
    focus.value = ''
    postScroll.value = 0
    scroll(0)
  }
  try {
    let result: ForumResponse
    // A quickly replaced route can briefly overlap a browser request.
    for (let retry=0;;retry++) {
      result = await $fetch('/api/extensions/' + props.manifest.id + '/threads', {
        method:'POST', retry:0, signal, body:{action:'thread', ...to}
      })
      if (signal.aborted) return
      if (result.status!=='busy' || retry>=5) break
      await new Promise(resolve => setTimeout(resolve, 250 * (retry+1)))
      if (signal.aborted) return
    }
    if (result.status!=='ok') { problem.value = result.status; return }
    const page = result.thread
    if (!page || page.id!==props.target.id) {problem.value='invalid_response';return}
    thread.value = page
    archive.reset(result.collection)
    emit('connected')
    previews.clear()
    revealed.clear()
    if (page.page === page.pages) emit('read',page.id)
    await nextTick()
    requestAnimationFrame(() => {
      if (signal.aborted) return
      if (refresh && page.page===lastPage) scroll(top)
      else if ((to.page==='latest' && !props.target.post) || !page.focus || mode.value!=='posts' || !scrollToPost(page.focus)) scroll(0)
    })
  } catch (e:any) {
    if (!signal.aborted) problem.value = e?.statusCode === 401 ? 'owner' : 'unavailable'
  } finally {
    if (current===controller) {
      busy.value = false
      if (account.value && problem.value) {
        thread.value = undefined
        emit('expired',problem.value)
      }
    }
  }
}
watch(() => props.target, (next,last) => {
  if (next.id !== last?.id) { mode.value='posts'; filter.value='All' }
  void load()
},{immediate:true})
onBeforeUnmount(() => current?.abort())
</script>

<template>
  <section class="thread-reader" aria-label="Thread reader" :aria-busy="busy">
    <TitleNotice v-model="archiveNotice" />
    <nav class="reader-nav" aria-label="Thread navigation">
      <button class="return" :aria-label="'Back to '+returnLabel" @click="emit('back')"><ActionIcon name="back" /><span>{{ returnLabel }}</span></button>
      <template v-if="thread">
        <button aria-label="Previous page" :disabled="busy || thread.page<=1" @click="go(thread.page-1)"><ActionIcon name="back" /></button>
        <button class="page" aria-label="Jump to page" :disabled="busy" @click="pagePicker">
          <span>{{ thread.page }}</span><span>/</span>{{ thread.pages }}<ActionIcon name="down" />
        </button>
        <button aria-label="Next page" :disabled="busy || thread.page>=thread.pages" @click="go(thread.page+1)"><ActionIcon name="next" /></button>
        <button type="button" class="jump-bottom" aria-label="Jump to bottom" title="Jump to bottom" :disabled="busy" @click="jumpToBottom(paging)">
          <ActionIcon name="last" class="rotate-90" />
        </button>
      </template>
      <span v-else-if="busy" class="ghost pager" />
      <button class="refresh" aria-label="Refresh thread" :disabled="busy" @click="load(true)">
        <ActionIcon name="retry" :class="{'motion-safe:animate-spin':busy && thread}" />
      </button>
    </nav>
    <div v-if="problem" role="alert" class="problem">
      <ActionIcon :name="account?'lock':'info'" />
      <h2>{{ account ? 'Check your session' : 'Couldn’t load this page' }}</h2>
      <p>{{ forumGuidance[problem] }}</p>
      <NuxtLink v-if="problem==='owner'" class="btn btn-primary" :to="{path:'/login',query:{returnTo:route.fullPath}}">Unlock Inkrail</NuxtLink>
      <ForumSessionAction v-else-if="problem==='verification'" :source="manifest.id" @ready="load(!!thread)" />
      <NuxtLink v-else-if="account" class="btn btn-primary" :to="{path:'/extension-settings',query:{source:manifest.id,from:'sources'}}">Source settings</NuxtLink>
      <button v-else class="btn btn-quiet" :disabled="busy" @click="load(!!thread)">Retry</button>
      <ForumSessionAction v-if="problem==='unavailable'" :source="manifest.id" unavailable @ready="load(!!thread)" />
      <a v-if="!account" :href="outside" target="_blank" rel="noopener noreferrer">Open on {{ manifest.name }} <ActionIcon name="external" /></a>
    </div>
    <template v-if="thread || busy">
      <header class="intro">
        <div class="topic">
          <span v-if="thread?.prefix" class="prefix">{{ thread.prefix }}</span>
          <span>{{ thread?.forum || manifest.name }}</span>
          <NuxtLink v-if="thread" class="archive-link" :to="archiveSlug?'/manga/'+archiveSlug:'/sources/archive'" :prefetch="false"
            :aria-label="archiveSlug?'Open saved thread in library':'Archive Collection'">
            <ActionIcon :name="archiveSlug?'library':archiving?'clock':'folder'" />
            {{ archiveCount ? archiveCount+' saved' : archiving ? 'Queued' : 'Archives' }}
          </NuxtLink>
          <a v-if="thread" :href="outside" target="_blank" rel="noopener noreferrer" :aria-label="'Open on '+manifest.name"><ActionIcon name="external" /></a>
        </div>
        <h1 v-if="thread?.title || initialTitle" class="font-serif" dir="auto">{{ thread?.title || initialTitle }}</h1>
        <div v-else class="ghost title" />
      </header>
    </template>
    <div v-if="busy && !thread" class="skeleton" role="status">
      <span class="sr-only">Loading posts</span><div class="ghost modes" />
      <div v-for="i in 3" :key="i" class="sample" aria-hidden="true">
        <div class="byline"><i class="ghost avatar" /><i class="ghost description" /></div>
        <i class="ghost" /><i class="ghost short" /><i v-if="i===1" class="ghost sample-pic" />
      </div>
    </div>
    <template v-if="thread">
      <div class="modes" role="group" aria-label="Page view">
        <button :aria-pressed="mode==='posts'" @click="changeMode('posts')"><ActionIcon name="list" />Posts <span>{{ thread.posts.length }}</span></button>
        <button :aria-pressed="mode==='media'" @click="changeMode('media')"><ActionIcon name="grid" />Media <span>{{ collection.items.length }}</span></button>
      </div>
      <template v-if="mode==='posts'">
        <aside v-if="thread.poll" class="poll">
          <h2>{{ thread.poll.title }}</h2>
          <p v-for="(option,i) in thread.poll.options" :key="i">{{ option.text }}<span>{{ option.votes }}</span></p>
        </aside>
        <article v-for="post in thread.posts" :id="'forum-post-'+post.id" :key="post.id"
          :class="{highlight:focus===post.id}" tabindex="-1">
          <div class="byline">
            <ForumPicture class="avatar" :source="manifest.id" :token="post.avatar" :initial="Array.from(post.author)[0]?.toUpperCase()" />
            <div class="author">
              <div><b dir="auto">{{ post.author }}</b><span v-if="post.unread" class="new">New</span></div>
              <p><time v-if="post.createdAt" :datetime="new Date(post.createdAt*1000).toISOString()">{{ when(post.createdAt) }}</time>
                <span v-if="post.role">{{ post.role }}</span></p>
            </div>
            <span class="number">#{{ post.number || post.id }}</span>
          </div>
          <div class="message" dir="auto">
            <ForumParts v-if="post.parts.length" :parts="post.parts" />
            <p v-else class="subdued">No readable content in this post.</p>
          </div>
          <footer v-if="post.reactions || post.editedAt" class="post-note">
            <span v-if="post.reactions"><ActionIcon name="sparkle" /> {{ post.reactions }}</span>
            <span v-if="post.editedAt">Edited {{ when(post.editedAt) }}</span>
          </footer>
        </article>
      </template>
      <section v-else aria-label="Page media" class="media-view">
        <div class="media-types" role="group" aria-label="Filter media">
          <button v-for="key in filters" :key="key" :aria-pressed="filter===key" :aria-label="key" @click="filter=key">
            {{ key }} <span>{{ counts[key] }}</span>
          </button>
        </div>
        <button v-if="collection.spoilers.length" class="reveal-all" @click="collection.spoilers.forEach(item => revealed.add(item))">
          <ActionIcon name="down" /> Reveal spoilers on this page
        </button>
        <p v-if="!collection.items.length" class="empty">No visible media on this page.</p>
        <p v-else-if="!counts[filter]" class="empty" role="status">
          No {{ filter==='Images' ? 'images' : 'videos' }} on this page.
          <button @click="filter='All'">Show all media</button>
        </p>
        <div v-if="filter!=='Video' && images.length" class="wall">
          <ForumMediaItem v-for="(item,i) in images" :key="mediaKey(item,i)" :item="item" tile />
        </div>
        <ForumMediaItem v-for="(item,i) in playback" :key="mediaKey(item,i)" :item="item" />
      </section>
      <footer ref="paging" class="paging" role="group" tabindex="-1" aria-label="Thread page actions">
        <button v-if="thread.page>1" class="btn btn-quiet" :disabled="busy" @click="go(thread.page-1)"><ActionIcon name="back" /> Previous</button>
        <button v-if="thread.page<thread.pages" class="btn btn-primary" :disabled="busy" @click="go(thread.page+1)">Next page <ActionIcon name="next" /></button>
        <button v-else class="btn btn-quiet" @click="scroll(0)">Back to top <ActionIcon class="up" name="down" /></button>
      </footer>
      <AppDialog v-if="jump" title="Go to page" @close="jump=false">
        <form class="picker" @submit.prevent="go(number)">
          <div><input ref="jumpInput" v-model.number="number" aria-label="Page number" class="field" type="number" min="1" :max="thread.pages" inputmode="numeric" required />
            <span>of {{ thread.pages }}</span>
            <button type="submit" class="btn btn-primary">Go</button></div>
          <div>
            <button type="button" class="btn btn-quiet" @click="go(1)"><ActionIcon name="first" />First</button>
            <button type="button" class="btn btn-quiet" @click="go(thread.pages)">Latest<ActionIcon name="last" /></button>
          </div>
        </form>
      </AppDialog>
      <ForumLightbox v-if="viewer>=0" :source="manifest.id" :photos="images" :index="viewer" @move="viewer=$event" @close="viewer=-1" />
    </template>
  </section>
</template>

<style scoped>
.thread-reader { min-width:0; font-size:.92rem; }
.reader-nav,.reader-nav button,.topic,.topic a,.byline,.modes,.modes button,.author div,.author p,.paging,.post-note,.picker div,.reveal-all { display:flex; align-items:center; }
.reader-nav { position:sticky; z-index:4; top:0; min-height:48px; margin:-.5rem -.35rem 0; padding:.2rem 0; background:color-mix(in srgb,var(--bg) 95%,transparent); border-bottom:1px solid var(--line); font-size:.855rem; }
.reader-nav button,.topic a { justify-content:center; min-height:42px; min-width:40px; color:var(--text); border-radius:.8rem; }
.reader-nav button:disabled { opacity:.35; }
.reader-nav button:active,.topic a:active { background:var(--accent-soft); }
.reader-nav svg,.topic svg { width:19px; height:19px; }
.reader-nav .return { justify-content:flex-start; padding-right:.4rem; margin-right:auto; color:var(--accent); gap:2px; font-weight:580; }
.reader-nav .return span { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.reader-nav .jump-bottom { color:var(--accent); min-width:44px; min-height:44px; }
@media (hover:hover) { .reader-nav .jump-bottom:enabled:hover { background:var(--accent-soft); } }
.reader-nav .page { padding:0 .68rem; gap:5px; background:var(--panel-soft); min-height:34px; border-radius:99px; color:var(--muted); font-size:.82rem; font-variant-numeric:tabular-nums; }
.page span:first-child { color:var(--text); font-weight:700; }
.page svg { width:15px; }
.reader-nav .refresh { margin-left:.25rem; }
.intro { padding:.3rem .12rem .9rem; }
.topic { gap:7px; min-height:41px; color:var(--accent); font-weight:580; font-size:.8rem; }
.topic a { margin-left:auto; margin-right:-.35rem; color:var(--muted); }
.topic .archive-link { flex:none; gap:.32rem; color:var(--accent); font-size:.76rem; padding:0 .28rem; touch-action:manipulation; }
.topic .archive-link + a { margin-left:0; flex:none; }
.topic svg { width:16px; height:16px; }
.topic span,.author p span,.author b { overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
.prefix,.new { line-height:1.45; font-size:.7rem; border-radius:.36rem; color:var(--accent); background:var(--accent-soft); padding:2px 7px; }
h1 { font-size:clamp(1.38rem,5.6vw,1.8rem); line-height:1.23; font-weight:630; letter-spacing:-.023em; overflow-wrap:anywhere; text-wrap:pretty; }
.modes { background:var(--panel); border:1px solid var(--line); border-radius:99px; padding:3px; gap:3px; margin-bottom:.28rem; min-height:45px; }
.modes button { flex:1; border-radius:99px; gap:7px; justify-content:center; min-height:37px; font-weight:600; color:var(--muted); font-size:.86rem; }
.modes button[aria-pressed=true] { color:var(--accent); background:var(--accent-soft); }
.modes button span { font-size:.79rem; font-weight:550; font-variant-numeric:tabular-nums; }
.modes svg { width:17px; height:17px; }
article,.sample { scroll-margin-top:55px; padding:1rem .1rem; outline:0; }
article + article,.sample + .sample,.paging { border-top:1px solid var(--line); }
article.highlight .number { color:var(--accent); font-weight:650; }
article.highlight .avatar { outline:2px solid var(--accent); outline-offset:2px; }
.byline { gap:.65rem; margin-bottom:.75rem; }
.avatar { width:36px; height:36px; border-radius:50%; flex:none; font-family:Georgia,serif; font-size:1.08rem; }
.author,.author p span { min-width:0; }
.author div,.author p { gap:7px; }
.author b { font-weight:650; font-size:.94rem; }
.author p,.post-note,.number { color:var(--muted); font-size:.755rem; }
.author time { flex:none; }
.author time + span::before { content:"·"; margin-right:7px; }
.number { flex:none; margin-left:auto; font-variant-numeric:tabular-nums; align-self:flex-start; padding-top:.15rem; }
.new { flex:none; font-weight:600; }
.message { line-height:1.62; font-size:.9875rem; overflow-wrap:anywhere; }
.message > :first-child { margin-top:0; }
.message > :last-child { margin-bottom:0; }
.post-note { margin-top:.7rem; flex-wrap:wrap; justify-content:space-between; gap:.5rem; overflow-wrap:anywhere; }
.post-note svg { color:var(--accent); }
.poll { margin-top:1rem; padding:.85rem 1rem; background:var(--panel); border:1px solid var(--line); border-radius:.9rem; }
.poll h2 { font-weight:650; margin-bottom:.6rem; }
.poll p { padding:.42rem 0; color:var(--muted); border-top:1px solid var(--line); }
.poll span { color:var(--accent); float:right; }
.media-view { padding-block:0 1.1rem; }
.media-types { display:flex; gap:.25rem; align-items:center; padding:.2rem 0 .55rem; }
.media-types button { flex:1; display:flex; gap:.4rem; align-items:center; justify-content:center; position:relative; color:var(--muted); min-height:42px; font-size:.84rem; font-weight:600; }
.media-types button span { font-size:.76rem; font-variant-numeric:tabular-nums; font-weight:500; }
.media-types button[aria-pressed=true],.empty button { color:var(--accent); }
.media-types button[aria-pressed=true]::after { content:""; position:absolute; bottom:1px; border-radius:3px; height:2px; width:28px; background:currentColor; }
.empty button { display:block; margin:.4rem auto 0; min-height:42px; font-weight:600; }
.wall { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:5px; }
.reveal-all { color:var(--accent); gap:5px; min-height:42px; margin:0 auto .6rem; font-size:.86rem; }
.subdued,.empty { color:var(--muted); font-size:.9rem; }
.empty { text-align:center; padding:2rem 1rem; }
.paging { gap:.7rem; justify-content:space-between; padding-top:1rem; }
.paging button,.picker button { min-width:0; flex:1; }
.up { transform:rotate(180deg); }
.problem { display:grid; justify-items:center; gap:.65rem; text-align:center; padding:1.5rem 1rem; border:1px solid var(--line); margin-top:1rem; border-radius:1rem; background:var(--panel); }
.problem > svg { color:var(--accent); height:30px; width:30px; }
.problem h2 { font-weight:650; font-size:1.08rem; }
.problem p { color:var(--muted); max-width:34ch; line-height:1.6; }
.problem a[target] { color:var(--accent); padding:.65rem; }
.picker div { gap:.7rem; margin-top:.8rem; }
.picker div span { white-space:nowrap; color:var(--muted); }
.picker input { width:37%; font-size:16px; font-variant-numeric:tabular-nums; }
.ghost { display:block; height:13px; border-radius:.45rem; background:var(--panel-soft); }
.ghost.modes { border-radius:99px; }
.ghost.title { width:75%; height:26px; }
.ghost.pager { height:29px; width:83px; margin-right:30px; }
.ghost.avatar { border-radius:50%; height:36px; }
.ghost.description { width:42%; height:30px; }
.ghost.short { width:65%; margin-top:10px; }
.ghost.sample-pic { width:100%; height:auto; aspect-ratio:16/9; margin-top:1rem; }
@media (max-width:370px) {
  .reader-nav .refresh { margin-left:0; }
  .reader-nav button { min-width:34px; }
  .reader-nav .page { padding:0 .45rem; gap:3px; }
  .reader-nav .return { font-size:.8rem; padding-right:.2rem; }
  .reader-nav svg { width:16px; }
  .reader-nav .page svg { display:none; }
}
@media (max-width:350px) {
  .reader-nav .return { justify-content:center; padding:0; min-width:44px; }
  .reader-nav .return span { display:none; }
}
@media (min-width:960px) { .reader-nav { top:64px; } article { scroll-margin-top:123px; } }
@media (prefers-reduced-motion:no-preference) {
 .ghost { animation:pulse 1.2s ease-in-out infinite alternate; }
 .modes button,.media-types button { transition:background-color .15s,color .15s; }
}
@keyframes pulse { to {opacity:.4;} }
</style>
