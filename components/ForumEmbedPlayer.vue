<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import type { ForumPlayer } from '~/utils/forum-player'

defineProps<{player:ForumPlayer;provider:string;external:string}>()
const emit=defineEmits<{close:[]}>()
const dialog=ref<HTMLDialogElement>()
const loading=ref(true), slow=ref(false), failed=ref(false), attempt=ref(0)
let timer:ReturnType<typeof setTimeout>|undefined
let previous:HTMLElement|null=null

function finished() {
  loading.value=false
  slow.value=false
  clearTimeout(timer)
}
function unavailable() {
  finished()
  failed.value=true
}
function prepare() {
  clearTimeout(timer)
  slow.value=failed.value=false
  loading.value=true
  timer=setTimeout(()=>{slow.value=true},10000)
}
function retry() {
  prepare()
  attempt.value++
}
onMounted(()=>{
  previous=document.activeElement instanceof HTMLElement ? document.activeElement : null
  dialog.value?.showModal()
  prepare()
})
onBeforeUnmount(()=>{
  clearTimeout(timer)
  dialog.value?.close()
  if(previous?.isConnected)previous.focus({preventScroll:true})
})
</script>

<template>
  <Teleport to="body">
    <dialog ref="dialog" class="embed-dialog" :class="{portrait:player.portrait,twitch:provider==='Twitch'}"
      aria-modal="true" :aria-label="provider+' player'" @cancel.prevent="emit('close')" @click.self="emit('close')">
      <section>
        <header>
          <span class="mark"><ActionIcon name="play" /></span>
          <span class="heading"><strong>{{ provider }}</strong><small v-if="provider!==player.host">{{ player.host }}</small></span>
          <button type="button" aria-label="Close player" autofocus @click="emit('close')"><ActionIcon name="clear" /></button>
        </header>
        <div class="screen">
          <template v-if="!failed">
            <ForumStream v-if="player.stream" :key="attempt" :url="player.url" @ready="finished" @failed="unavailable" />
            <iframe v-else :key="'frame-'+attempt" :src="player.url" :title="provider+' player'"
              :referrerpolicy="player.originReferrer ? 'origin' : 'no-referrer'"
              :sandbox="player.trusted ? 'allow-scripts allow-same-origin allow-presentation' : 'allow-scripts'"
              allow="fullscreen; picture-in-picture; camera 'none'; microphone 'none'; geolocation 'none'; clipboard-write 'none'; payment 'none'"
              allowfullscreen @load="finished" @error="unavailable" />
          </template>
          <span v-if="loading || failed" class="state" role="status">
            <ActionIcon v-if="loading" name="retry" class="motion-safe:animate-spin" />
            {{ failed ? 'Can’t play here. Open the original below.' : slow ? 'Still loading…' : 'Loading player…' }}
          </span>
        </div>
        <footer>
          <button type="button" class="refresh" aria-label="Reload player" @click="retry"><ActionIcon name="retry" /> Reload</button>
          <a :href="external" target="_blank" rel="noopener noreferrer nofollow">Open original <ActionIcon name="external" /></a>
        </footer>
      </section>
    </dialog>
  </Teleport>
</template>

<style scoped>
.embed-dialog {
  position:fixed; inset:0; margin:auto; padding:0; border:0; width:min(100%,960px);
  max-width:100vw; max-height:100dvh; border-radius:1rem; overflow:auto;
  background:var(--panel); color:var(--text); box-shadow:0 14px 65px #0007;
  overscroll-behavior:contain;
}
.embed-dialog::backdrop { background:#07070cdb; }
header,footer,button,a,.mark,.state { display:flex; align-items:center; gap:.5rem; }
header,footer { padding:4px 8px 4px 14px; }
button,a { flex:none; min-width:44px; min-height:44px; justify-content:center; }
header button { margin-left:auto; border-radius:50%; outline-offset:-3px; }
header button:active,.refresh:active { background:var(--panel-soft); }
.mark { width:32px; height:32px; border-radius:50%; justify-content:center; color:var(--accent); background:var(--accent-soft); flex:none; }
.mark svg { fill:currentColor; width:16px; height:16px; }
.heading { display:grid; min-width:0; line-height:1.25; }
strong,small { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
strong { font-size:.94rem; font-weight:620; }
small { font-size:.75rem; color:var(--muted); }
.screen { position:relative; display:grid; place-items:center; width:100%; aspect-ratio:16/9; min-height:200px; max-height:calc(100dvh - 104px); background:#08080c; }
.portrait { max-width:min(100vw,480px); }
.portrait .screen { aspect-ratio:9/16; }
.twitch .screen { min-height:300px; }
iframe,.screen :deep(video) { position:absolute; inset:0; border:0; width:100%; height:100%; }
.state { z-index:1; pointer-events:none; padding:.6rem .9rem; border-radius:.8rem; font-size:.85rem; color:white; background:#15131cd9; }
footer { justify-content:space-between; padding-inline:14px; color:var(--accent); font-size:.84rem; font-weight:590; }
footer svg,.state svg { width:17px; height:17px; }
.refresh { color:var(--muted); }
@media(max-width:520px){ .embed-dialog { border-radius:.85rem; } }
@media(orientation:landscape) and (max-height:480px) {
  .embed-dialog { width:calc(100vw - env(safe-area-inset-left) - env(safe-area-inset-right)); }
}
</style>
