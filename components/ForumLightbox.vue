<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { imageAccessText, type ImageAccess } from '~/shared/utils/forum'
import type { Photo } from '~/utils/forum-media'

const props = defineProps<{ source:string; photos:Photo[]; index:number }>()
const emit = defineEmits<{ close:[]; move:[index:number] }>()
const dialog = ref<HTMLDialogElement>(), canvas = ref<HTMLElement>(), zoom = ref(false)
const photo = computed(() => props.photos[props.index]!)
const size=ref<{width:number;height:number;preview:boolean}>()
const access=ref<ImageAccess>(), attempt=ref(0), failed=ref(false)
const retryable=computed(()=>!access.value || access.value==='unavailable')
function retry() {
  size.value=undefined
  access.value=undefined
  failed.value=false
  attempt.value++
}
let x = 0, y = 0, track = false
function move(delta:number) {
  const next = props.index + delta
  if (next >= 0 && next < props.photos.length) emit('move',next)
}
function start(e:TouchEvent) {
  track = !zoom.value && e.touches.length === 1
  if (!track) return
  x = e.touches[0]!.clientX
  y = e.touches[0]!.clientY
}
function end(e:TouchEvent) {
  if (!track || !e.changedTouches.length || e.touches.length) return
  track = false
  const dx = e.changedTouches[0]!.clientX - x
  if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(e.changedTouches[0]!.clientY - y) * 1.5) move(dx > 0 ? -1 : 1)
}
watch(() => props.index, () => {zoom.value = false;retry()})
watch(zoom, value => {
  const el = canvas.value
  if (el) el.scrollTo(value ? el.clientWidth/2 : 0, value ? el.clientHeight/2 : 0)
}, {flush:'post'})
onMounted(() => dialog.value?.showModal())
onBeforeUnmount(() => dialog.value?.close())
</script>

<template>
  <dialog ref="dialog" aria-label="Image viewer" @cancel.prevent="emit('close')" @keydown.left.prevent="move(-1)" @keydown.right.prevent="move(1)">
    <div v-if="photo" class="viewer">
      <div class="tools">
        <span aria-live="polite">{{ index+1 }} / {{ photos.length }}</span>
        <small role="status">
          <template v-if="failed">Unavailable</template>
          <template v-else-if="size">{{ size.preview ? 'Preview · ' : '' }}{{ size.width }} × {{ size.height }}</template>
          <template v-else>{{ photo.full ? 'Loading original…' : 'Loading…' }}</template>
        </small>
        <button :aria-pressed="zoom" aria-label="Zoom image" @click="zoom=!zoom"><ActionIcon :name="zoom?'fullscreen':'search'" /></button>
        <button aria-label="Close image" autofocus @click="emit('close')"><ActionIcon name="clear" /></button>
      </div>
      <div ref="canvas" class="canvas" :class="{zoom}" @touchstart.passive="start" @touchend.passive="end" @dblclick="zoom=!zoom">
        <ForumPicture :key="photo.token+'-'+attempt" class="full-image" :source="source" :token="photo.full || photo.token" priority
          :fallback="photo.full ? photo.token : undefined" :alt="photo.label" @loaded="size=$event" @access="access=$event" @error="failed=true" />
      </div>
      <div v-if="failed || size?.preview" :class="{'image-access':access}">
        <p v-if="access" role="status">{{ imageAccessText[access] }}</p>
        <div class="recovery">
          <NuxtLink v-if="access==='invalid_key' || access==='key_required'" :to="{path:'/extension-settings',query:{source,from:'sources'}}">Source settings <ActionIcon name="next" /></NuxtLink>
          <button v-else-if="retryable" aria-label="Retry original" @click="retry()"><ActionIcon name="retry" />Retry original</button>
          <a v-if="photo.href" :href="photo.href" target="_blank" rel="noopener noreferrer nofollow">Open on host <ActionIcon name="external" /></a>
        </div>
      </div>
      <div class="arrows">
        <button aria-label="Previous image" :disabled="index===0" @click="move(-1)"><ActionIcon name="back" /></button>
        <span dir="auto">{{ photo.label || (photos.length>1 ? 'Swipe to browse' : '') }}</span>
        <button aria-label="Next image" :disabled="index+1===photos.length" @click="move(1)"><ActionIcon name="next" /></button>
      </div>
    </div>
  </dialog>
</template>

<style scoped>
dialog { padding:0; margin:0; width:100vw; height:100dvh; max-width:none; max-height:none; background:#09090c; color:white; border:0; overscroll-behavior:contain; }
dialog::backdrop { background:#08080b; }
.viewer { height:100%; display:grid; grid-template-rows:auto minmax(0,1fr) auto; padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left); }
.tools,.arrows { padding:.58rem .75rem; display:flex; align-items:center; gap:.7rem; font-variant-numeric:tabular-nums; }
.tools span { margin-left:.4rem; margin-right:auto; color:#dddce7; font-weight:600; }
.tools small { font-size:.75rem; color:#c9c8d2; text-align:right; }
.recovery { display:flex; justify-content:center; gap:0 1rem; flex-wrap:wrap; }
.image-access { display:flex; align-items:center; justify-content:space-between; gap:0 1rem; flex-wrap:wrap; background:#202028; margin:0 .8rem; padding:.45rem .85rem; border-radius:.88rem; line-height:1.5; color:#d9d6e3; font-size:.813rem; }
.image-access p { flex:1 1 18rem; }
.image-access .recovery { margin-inline-start:auto; font-weight:600; }
.recovery button,.recovery a { display:flex; width:auto; align-items:center; gap:.38rem; min-height:44px; color:#ffb08c; background:transparent; font-size:.81rem; }
.recovery svg { width:17px; height:17px; }
@media (max-width:370px) { .tools {gap:.4rem;padding-inline:.42rem;} .tools span {font-size:.8rem;} .tools small {font-size:.7rem;} }
.arrows { justify-content:space-between; }
.arrows span { font-size:.82rem; color:#c9c8d2; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; overflow-wrap:anywhere; }
button { background:#ffffff17; display:grid; place-items:center; width:44px; height:44px; border-radius:50%; flex:none; }
button[aria-pressed=true] { color:var(--accent); }
button:disabled { opacity:.32; }
button svg { width:21px; height:21px; }
.canvas { overflow:auto; touch-action:pan-y pinch-zoom; }
.canvas.zoom { touch-action:auto; }
.canvas .full-image { width:100%; height:100%; background:transparent; --picture-fit:contain; }
.zoom .full-image { width:200%; height:200%; }
</style>
