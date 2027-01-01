<script setup lang="ts">
import { computed, inject, onBeforeUnmount, ref, watch } from 'vue'
import type { ForumMedia } from '~/shared/utils/forum'
import { forumReader, mediaPath, providerPage } from '~/utils/forum-media'
import { forumPlayer } from '~/utils/forum-player'
import { forumArchiveKey } from '~/composables/useForumArchive'

const props = defineProps<{ item: ForumMedia; tile?:boolean; autoplay?:boolean; inShare?:boolean }>()
const reader = inject(forumReader)!
const archive=inject(forumArchiveKey)!
const archiveCaption=computed(()=>{
  if(!props.item.saveId)return 'Archive'
  const state=archive.state(props.item)?.state
  if(state==='saved')return 'In library'
  if(state==='running')return 'Downloading'
  if(state==='queued')return 'Queued'
  if(state==='paused')return 'Paused'
  if(state==='failed')return 'Download failed'
  return 'Save to browse files'
})
const { device } = useGoonboxImages()
const deviceLink = computed(() => device.value && props.item.kind === 'image' && props.item.full
  ? goonboxPage(props.item.href) : undefined)
const media = ref<HTMLMediaElement>(), started = ref(false), failed = ref(false)
const recovering = ref(false), preparing=ref(false)
const posterFailed=ref(false), posterReady=ref(false)
const expanded=ref(false)
let generation=0
const url = computed(() => props.item.token ? mediaPath(reader.source,props.item.token) : undefined)
const external = computed(() => props.item.kind==='embed' ? providerPage(props.item) : props.item.href)
const provider = computed(() => {
  if (props.item.kind!=='embed') return ''
  return props.item.provider==='External' && external.value ? props.item.label || new URL(external.value).hostname.replace(/^www\./,'') : props.item.provider
})
const embedded=computed(()=>props.item.kind==='embed' && typeof window!=='undefined' ? forumPlayer(props.item,{
  origin:window.location.origin,width:window.innerWidth,height:window.innerHeight
}) : undefined)
const playLabel=computed(()=>props.item.kind==='embed' ? 'Play '+provider.value : props.item.kind==='audio' ? 'Play audio' : 'Play video')
function resetPlayback() {
  generation++
  started.value = failed.value = recovering.value = preparing.value = false
  if (media.value?.hasAttribute('src')) {
    media.value.pause()
    media.value.removeAttribute('src')
    media.value.load()
  }
}
onMounted(()=>{if(props.autoplay && url.value && (props.item.kind==='video'||props.item.kind==='audio'))play()})
onBeforeUnmount(resetPlayback)
watch(() => props.item, () => {
  expanded.value=posterFailed.value=posterReady.value=false
  resetPlayback()
})
function openPlayer() {
  if(!embedded.value || !external.value)return
  resetPlayback()
  pauseOthers()
  expanded.value=true
}
function play() {
  if(!url.value && embedded.value) {openPlayer();return}
  if (!url.value) {failed.value=true; return}
  generation++
  started.value = true
  preparing.value=props.item.kind==='embed' || props.item.kind==='video'
  failed.value = false
  if (media.value) {
    media.value.src = url.value!
    // Native controls remain available if autoplay needs another gesture.
    void media.value.play().catch(() => {})
  }
}
async function retryPlayer() {
  const player = media.value
  if (!player || recovering.value || !props.item.token || !started.value) return
  preparing.value=false
  if (player.getAttribute('src')?.startsWith('/forum-stream/')) { failed.value=true; return }
  recovering.value = true
  const current=generation
  const at = player.currentTime
  try {
    const grant: {ticket:string} = await $fetch('/api/extensions/' + encodeURIComponent(reader.source) + '/playback',
      {method:'POST',body:{token:props.item.token},retry:0})
    if (media.value!==player || current!==generation) return
    if (!/^[\w-]{32}$/.test(grant.ticket)) { failed.value=true; return }
    player.src = '/forum-stream/' + grant.ticket
    if (at > 0) player.currentTime = at
    void player.play().catch(() => {})
  } catch { if(current===generation)failed.value=true }
  finally { if(current===generation)recovering.value=false }
}
function pauseOthers() {
  for (const player of document.querySelectorAll<HTMLMediaElement>('.forum-player video, .forum-player audio')) {
    if (player !== media.value && !player.paused) player.pause()
  }
}
</script>

<template>
  <ForumShare v-if="item.kind==='share'" :item="item" />
  <span v-else-if="item.kind==='archive'" class="archive-file">
    <span class="pack-icon"><ActionIcon name="folder" /></span>
    <span class="description"><strong>{{ /^https?:/.test(item.label) ? 'Media archive' : item.label }}</strong>
      <small>{{ item.bytes ? (item.bytes/1048576).toFixed(1)+' MB · ' : '' }}{{ archiveCaption }}</small></span>
    <ForumArchiveButton :item="item" caption="Download" />
    <a v-if="item.href" :href="item.href" aria-label="Open original archive" target="_blank" rel="noopener noreferrer nofollow"><ActionIcon name="external" /></a>
  </span>
  <span v-else-if="item.kind==='image'" class="forum-photo" :class="{tile}">
    <ForumArchiveButton v-if="!inShare" :item="item" overlay :quiet="tile" />
    <a v-if="deviceLink" class="photo-button" :href="deviceLink" rel="noopener noreferrer nofollow" target="_blank"
      :aria-label="item.label ? 'Open in browser · '+item.label : 'Open in browser'">
      <ForumPicture class="photo" :source="reader.source" :token="item.token" :alt="item.label" />
      <span class="external-mark" aria-hidden="true"><ActionIcon name="external" /></span>
    </a>
    <button v-else class="photo-button" :aria-label="item.label ? 'View image · '+item.label : 'View image'" @click="reader.photo(item)">
      <ForumPicture class="photo" :source="reader.source" :token="item.token" :alt="item.label" />
      <span v-if="!tile" class="expand"><ActionIcon name="fullscreen" /></span>
    </button>
    <button v-if="deviceLink" class="expand preview-button" :aria-label="item.label ? 'Preview in Inkrail · '+item.label : 'Preview in Inkrail'"
      title="Preview in Inkrail" @click="reader.photo(item)"><ActionIcon name="fullscreen" /></button>
    <a v-else-if="item.href && !item.full" :href="item.href" class="origin" aria-label="Open original link" rel="noopener noreferrer nofollow" target="_blank"><ActionIcon name="external" /></a>
  </span>
  <span v-else-if="item.kind==='embed' && !url" class="forum-player outside-player">
    <component :is="embedded ? 'button' : 'a'" class="outside-action" :aria-label="embedded ? playLabel : 'Watch on '+provider"
      :href="embedded ? undefined : external" :target="embedded ? undefined : '_blank'" rel="noopener noreferrer nofollow" @click="openPlayer">
      <span class="outside-cover">
        <ForumPicture v-if="item.poster && !posterFailed" :source="reader.source" :token="item.poster" @error="posterFailed=true" />
        <span class="mini-play"><ActionIcon :name="embedded?'play':'external'" /></span>
      </span>
      <span class="description"><strong>{{ provider }}</strong><small>{{ embedded ? 'Play here' : 'Open on site' }}</small></span>
    </component>
    <a v-if="external" class="provider" :href="external" rel="noopener noreferrer nofollow" target="_blank" :aria-label="'Open on '+provider"><ActionIcon name="external" /></a>
  </span>
  <span v-else class="forum-player" :class="{ sound:item.kind==='audio', 'sound-action':item.kind==='audio' && item.saveId && !inShare }">
    <ForumArchiveButton v-if="!inShare" :item="item" :overlay="item.kind!=='audio'" />
    <span class="stage">
      <video v-if="item.kind==='video' || item.kind==='embed'" v-show="started && !failed" ref="media" controls playsinline preload="none"
        :aria-label="item.label || provider || 'Video'" @error="retryPlayer" @loadedmetadata="preparing=false" @playing="preparing=false" @play="pauseOthers" />
      <audio v-else-if="item.kind==='audio'" v-show="started && !failed" ref="media" controls preload="none"
        :aria-label="item.label || 'Audio'" @error="retryPlayer" @play="pauseOthers" />
      <button v-if="!started" class="play" :class="{illustrated:posterReady && item.kind!=='audio'}" :aria-label="playLabel" @click="play">
        <ForumPicture v-if="item.poster && !posterFailed" class="poster" :source="reader.source" :token="item.poster" backdrop
          @loaded="posterReady=true" @error="posterFailed=true;posterReady=false" />
        <span class="play-icon"><ActionIcon :name="item.kind==='audio' ? 'audio' : 'play'" /></span>
        <span class="play-text">{{ posterReady && item.kind==='embed' ? provider : playLabel }}</span>
      </button>
      <span v-else-if="recovering || preparing" class="error progress" role="status"><ActionIcon name="retry" class="motion-safe:animate-spin" /> Loading video…</span>
      <span v-else-if="failed && embedded && external" class="alternatives">
        <button type="button" class="use-host" :aria-label="'Load '+provider+' player'" @click="openPlayer">
          <ActionIcon name="play" /><span>Use {{ provider }} player</span>
        </button>
        <span class="options">
          <button type="button" @click="play"><ActionIcon name="retry" />Retry</button>
          <a :href="external" rel="noopener noreferrer nofollow" target="_blank">Open original<ActionIcon name="external" /></a>
        </span>
      </span>
      <button v-else-if="failed" class="error" @click="play"><ActionIcon name="retry" /> Playback unavailable · Retry</button>
      <button v-if="embedded && external && !failed && (!started || preparing || recovering)" type="button" class="player-choice"
        :aria-label="'Load '+provider+' player'" :title="'Load '+provider+' player'" @click="openPlayer">
        <ActionIcon name="external" />
      </button>
    </span>
    <a v-if="external && failed && !embedded" class="provider" :href="external" rel="noopener noreferrer nofollow" target="_blank">
      {{ item.kind==='embed' ? 'Open on ' + provider : 'Open original' }}<ActionIcon name="external" />
    </a>
  </span>
  <ForumEmbedPlayer v-if="expanded && embedded && external" :player="embedded" :provider="provider" :external="external" @close="expanded=false" />
</template>

<style scoped>
.forum-photo,.photo-button,.forum-player,.stage { position:relative; display:block; width:100%; min-width:0; }
.archive-file,.forum-player.sound-action { display:flex; align-items:center; gap:.38rem; }
.forum-player.sound-action .stage { order:-1; }
.archive-file { margin:.6rem 0; padding:.45rem .42rem .45rem .75rem; border:1px solid var(--line); background:var(--panel); border-radius:.85rem; }
.archive-file .description { min-width:0; display:grid; flex:1; line-height:1.4; }
.archive-file strong { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-weight:620; font-size:.87rem; }
.archive-file small { font-size:.75rem; color:var(--muted); }
.archive-file a,.pack-icon { min-width:40px; min-height:44px; display:grid; place-items:center; color:var(--muted); }
.pack-icon { color:var(--accent); min-width:28px; }
.archive-file svg { width:17px; height:17px; }
.forum-photo:not(.tile),.forum-player { margin-block:.65rem; }
.photo-button,.stage { overflow:hidden; border-radius:.85rem; }
.photo-button { background:var(--panel-soft); }
.photo { aspect-ratio:4/3; width:100%; max-height:min(62dvh,440px); --picture-fit:contain; }
.tile .photo-button { border-radius:.58rem; }
.tile .photo { aspect-ratio:1; --picture-fit:cover; }
.expand,.origin { position:absolute; display:grid; place-items:center; bottom:8px; color:white; background:#08080bb0; border-radius:50%; height:32px; width:32px; }
.expand { right:8px; }
.external-mark { position:absolute; top:6px; left:6px; display:grid; place-items:center; width:22px; height:22px; border-radius:7px; background:#08080bbb; color:#fff; font-size:14px; }
.preview-button { right:4px; bottom:4px; width:40px; height:40px; border:1px solid #ffffff30; }
.preview-button::before { content:''; position:absolute; inset:-2px; }
.origin { left:8px; }
.stage { aspect-ratio:16/9; display:grid; place-items:center; background:#090910; }
.play,.poster,.stage video { position:absolute; inset:0; width:100%; height:100%; }
.progress { z-index:1; pointer-events:none; background:#15131cd9; border-radius:2rem; padding:0 .85rem; }
.outside-player { padding:.38rem .55rem; display:flex; align-items:center; gap:.5rem; background:var(--panel); border:1px solid var(--line); border-radius:.85rem; }
.outside-action { flex:1; min-width:0; min-height:48px; display:flex; align-items:center; gap:.75rem; text-align:left; }
.outside-cover { position:relative; display:grid; place-items:center; width:clamp(60px,20vw,112px); aspect-ratio:16/9; border-radius:8px; background:var(--panel-soft); color:var(--accent); overflow:hidden; flex:none; }
.outside-cover .forum-picture { position:absolute; inset:0; }
.mini-play { position:absolute; display:grid; place-items:center; width:28px; height:28px; border-radius:50%; background:#07070ac9; color:white; }
.mini-play svg { width:15px; height:15px; }
.description { min-width:0; overflow-wrap:anywhere; }
.outside-player strong,.outside-player small { display:block; }
.outside-player strong { font-size:.875rem; font-weight:600; }
.outside-player small { font-size:.77rem; color:var(--muted); }
.outside-player .provider { flex:none; width:44px; min-height:44px; }
.player-choice { position:absolute; top:0; right:0; display:grid; place-items:center; width:44px; height:44px; color:white; }
.player-choice svg { width:30px; height:30px; padding:7px; background:#0d0d15ac; border-radius:50%; }
.alternatives { display:grid; justify-items:center; gap:.2rem; width:100%; padding-inline:8px; }
.alternatives button,.alternatives a,.options { min-width:0; min-height:44px; display:flex; align-items:center; justify-content:center; gap:.45rem; font-size:.82rem; }
.alternatives svg { flex:none; width:16px; height:16px; }
.options { color:#f3e8e0; gap:1.25rem; }
.use-host { max-width:100%; padding:0 1rem; background:var(--accent); color:var(--ink); border-radius:4rem; font-weight:620; }
.use-host span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.use-host svg { fill:currentColor; }
.stage video { object-fit:contain; }
.stage audio { width:100%; }
.play { isolation:isolate; display:flex; align-items:center; justify-content:center; flex-direction:column; gap:.45rem; color:#fff; background:radial-gradient(ellipse at 55% -25%,#ffbf9d23,transparent 68%),linear-gradient(155deg,#292739,#17151f); }
.play .poster { position:absolute; z-index:-2; --picture-fit:contain; background:transparent; }
.play.illustrated { flex-direction:row; justify-content:flex-start; align-items:flex-end; padding:12px; gap:8px; }
.play.illustrated::before { content:""; position:absolute; inset:0; z-index:-1; background:radial-gradient(ellipse 56% 44% at 0% 100%,#090815b0,transparent),linear-gradient(transparent 76%,#09081545); }
.illustrated .play-icon { height:34px; width:34px; flex:none; box-shadow:0 2px 12px #0004; }
.illustrated .play-icon svg { width:17px; height:17px; }
.illustrated .play-text { font-size:.82rem; font-weight:650; text-align:left; line-height:34px; max-width:calc(100% - 48px); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; text-shadow:0 1px 4px #000c; }
.play:active .play-icon { transform:scale(.9); }
@media (prefers-reduced-motion:no-preference) { .play-icon { transition:transform .14s ease; } }
.play-icon { display:grid; place-items:center; border-radius:50%; background:var(--accent); color:var(--ink); width:49px; height:49px; box-shadow:0 6px 22px #0004; }
.play-icon svg { height:23px; width:23px; fill:currentColor; }
.play-text { font-size:.86rem; font-weight:620; text-shadow:0 1px 4px #000; max-width:90%; overflow-wrap:anywhere; }
.provider { max-width:100%; overflow-wrap:anywhere; }
.sound .stage { aspect-ratio:auto; min-height:58px; background:var(--panel); }
.sound .play { flex-direction:row; gap:.7rem; }
.sound .play-icon { width:32px; height:32px; }
.sound .play-icon svg { width:17px; height:17px; fill:none; }
.error,.provider { min-height:40px; display:flex; align-items:center; justify-content:center; gap:6px; color:var(--accent); font-size:.82rem; }
.provider { width:fit-content; margin-left:auto; }
</style>
