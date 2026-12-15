<script setup lang="ts">
import { computed, inject, ref, watch } from 'vue'
import type { ForumMedia } from '~/shared/utils/forum'
import { forumReader, mediaPath, providerPage } from '~/utils/forum-media'

const props = defineProps<{ item: ForumMedia; tile?:boolean }>()
const reader = inject(forumReader)!
const media = ref<HTMLMediaElement>(), started = ref(false), failed = ref(false)
const recovering = ref(false), preparing=ref(false)
const url = computed(() => props.item.token ? mediaPath(reader.source,props.item.token) : undefined)
const external = computed(() => props.item.kind==='embed' ? providerPage(props.item) : props.item.href)
const provider = computed(() => {
  if (props.item.kind!=='embed') return ''
  return props.item.provider==='External' && external.value ? new URL(external.value).hostname.replace(/^www\./,'') : props.item.provider
})
watch(() => props.item, () => {
  started.value = failed.value = recovering.value = preparing.value = false
  if (media.value?.hasAttribute('src')) {
    media.value.pause()
    media.value.removeAttribute('src')
    media.value.load()
  }
})
function play() {
  if (!url.value) {failed.value=true; return}
  started.value = true
  preparing.value=props.item.kind==='embed'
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
  const at = player.currentTime
  try {
    const grant: {ticket:string} = await $fetch('/api/extensions/' + encodeURIComponent(reader.source) + '/playback',
      {method:'POST',body:{token:props.item.token},retry:0})
    if (media.value!==player) return
    if (!/^[\w-]{32}$/.test(grant.ticket)) { failed.value=true; return }
    player.src = '/forum-stream/' + grant.ticket
    if (at > 0) player.currentTime = at
    void player.play().catch(() => {})
  } catch { failed.value=true }
  finally { recovering.value=false }
}
function pauseOthers() {
  for (const player of document.querySelectorAll<HTMLMediaElement>('.forum-player video, .forum-player audio')) {
    if (player !== media.value && !player.paused) player.pause()
  }
}
</script>

<template>
  <ForumShare v-if="item.kind==='share'" :item="item" />
  <span v-else-if="item.kind==='image'" class="forum-photo" :class="{tile}">
    <button class="photo-button" :aria-label="item.label ? 'View image · '+item.label : 'View image'" @click="reader.photo(item)">
      <ForumPicture class="photo" :source="reader.source" :token="item.token" :alt="item.label" />
      <span v-if="!tile" class="expand"><ActionIcon name="fullscreen" /></span>
    </button>
    <a v-if="item.href && !item.full" :href="item.href" class="origin" aria-label="Open original link" rel="noopener noreferrer nofollow" target="_blank"><ActionIcon name="external" /></a>
  </span>
  <span v-else-if="item.kind==='embed' && !url" class="forum-player outside-player">
    <ActionIcon name="play" />
    <span><strong>{{ provider }}</strong><small>Requires the provider’s player</small></span>
    <a v-if="external" class="provider" :href="external" rel="noopener noreferrer nofollow" target="_blank" :aria-label="'Open on '+provider">Open <ActionIcon name="external" /></a>
  </span>
  <span v-else class="forum-player" :class="{ sound:item.kind==='audio' }">
    <span class="stage">
      <video v-if="item.kind==='video' || item.kind==='embed'" v-show="started && !failed" ref="media" controls playsinline preload="none"
        :aria-label="item.label || provider || 'Video'" @error="retryPlayer" @loadedmetadata="preparing=false" @playing="preparing=false" @play="pauseOthers" />
      <audio v-else-if="item.kind==='audio'" v-show="started && !failed" ref="media" controls preload="none"
        :aria-label="item.label || 'Audio'" @error="retryPlayer" @play="pauseOthers" />
      <button v-if="!started" class="play" @click="play">
        <ForumPicture v-if="item.poster" class="poster" :source="reader.source" :token="item.poster" />
        <span class="play-icon"><ActionIcon :name="item.kind==='audio' ? 'audio' : 'play'" /></span>
        <span class="play-text">{{ item.kind==='embed' ? 'Play '+provider : item.kind==='audio' ? 'Play audio' : 'Play video' }}</span>
      </button>
      <span v-else-if="recovering || preparing" class="error progress" role="status"><ActionIcon name="retry" class="motion-safe:animate-spin" /> Loading video…</span>
      <button v-else-if="failed" class="error" @click="play"><ActionIcon name="retry" /> Playback unavailable · Retry</button>
    </span>
    <a v-if="external && failed" class="provider" :href="external" rel="noopener noreferrer nofollow" target="_blank">
      {{ item.kind==='embed' ? 'Open on ' + provider : 'Open original' }}<ActionIcon name="external" />
    </a>
  </span>
</template>

<style scoped>
.forum-photo,.photo-button,.forum-player,.stage { position:relative; display:block; width:100%; min-width:0; }
.forum-photo:not(.tile),.forum-player { margin-block:.65rem; }
.photo-button,.stage { overflow:hidden; border-radius:.85rem; }
.photo-button { background:var(--panel-soft); }
.photo { aspect-ratio:4/3; width:100%; max-height:min(62dvh,440px); --picture-fit:contain; }
.tile .photo-button { border-radius:.58rem; }
.tile .photo { aspect-ratio:1; --picture-fit:cover; }
.expand,.origin { position:absolute; display:grid; place-items:center; bottom:8px; color:white; background:#08080bb0; border-radius:50%; height:32px; width:32px; }
.expand { right:8px; }
.origin { left:8px; }
.stage { aspect-ratio:16/9; display:grid; place-items:center; background:#090910; }
.play,.poster,.stage video { position:absolute; inset:0; width:100%; height:100%; }
.progress { z-index:1; pointer-events:none; background:#15131cd9; border-radius:2rem; padding:0 .85rem; }
.outside-player { padding:.65rem .8rem; display:flex; align-items:center; gap:.85rem; background:var(--panel); border:1px solid var(--line); border-radius:.85rem; }
.outside-player>svg { width:23px; height:23px; flex:none; color:var(--accent); }
.outside-player>span { min-width:0; overflow-wrap:anywhere; }
.outside-player strong,.outside-player small { display:block; }
.outside-player strong { font-size:.875rem; font-weight:600; }
.outside-player small { font-size:.77rem; color:var(--muted); }
.outside-player a { flex:none; }
.stage video { object-fit:contain; }
.stage audio { width:100%; }
.play { isolation:isolate; display:flex; align-items:center; justify-content:center; flex-direction:column; gap:.45rem; color:#fff; background:radial-gradient(ellipse at 55% -25%,#ffbf9d23,transparent 68%),linear-gradient(155deg,#292739,#17151f); }
.poster { z-index:-2; }
.play:has(.poster)::before { content:""; position:absolute; inset:0; z-index:-1; background:linear-gradient(transparent,#0c071279); }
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
