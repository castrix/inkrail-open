<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { imageAccessText, type ImageAccess } from '~/shared/utils/forum'
import type { Photo } from '~/utils/forum-media'
import { imageIssueLabel, type BrowserSession, type SessionSettings, type SessionSource } from '~/shared/utils/browser-sessions'

const props = defineProps<{ source:string; photos:Photo[]; index:number }>()
const emit = defineEmits<{ close:[]; move:[index:number] }>()
const dialog = ref<HTMLDialogElement>(), canvas = ref<HTMLElement>(), zoom = ref(false)
const photo = computed(() => props.photos[props.index]!)
const size=ref<{width:number;height:number;preview:boolean}>()
const access=ref<ImageAccess>(), attempt=ref(0), failed=ref(false)
const retryable=computed(()=>!access.value || access.value==='unavailable')
const viewer=ref<SessionSource>()
const viewDialog=useTemplateRef('viewDialog')
const session=ref<BrowserSession>()
const operation=ref(''), viewProblem=ref('')
const { device, chooseDevice } = useGoonboxImages()
const directImage=computed(() => goonboxPage(photo.value?.href))
const previewOnly=computed(() => device.value && !!directImage.value && !!photo.value?.full)
const picture=useTemplateRef('picture')
const {loading:originalLoading,problem:originalProblem,check,select,cancel}=useSelectedOriginal()
function imageAccess(reason:ImageAccess) {
  access.value=reason
  if (reason!=='open_viewer' || !directImage.value || device.value || !photo.value) return
  const selected=picture.value
  if (!selected) return
  select(props.source,photo.value.full || photo.value.token,async (blob,signal)=>{
    if (selected!==picture.value || signal.aborted) return
    await selected.showOriginal(blob,signal)
    if (!signal.aborted && selected===picture.value) {
      failed.value=false
      access.value=undefined
    }
  })
}
let generation=0
let finishAfterStatus:boolean|undefined
function dismissViewer() {
  generation++
  finishAfterStatus=undefined
  viewer.value=undefined
  session.value=undefined
  operation.value=''
  viewProblem.value=''
}
async function viewImage(action: 'open'|'status'|'close',acceptImage=false) {
  if (action==='close' && operation.value==='status') {finishAfterStatus=acceptImage;return}
  if (operation.value) return
  const ticket=generation
  operation.value=action
  viewProblem.value=''
  try {
    if (!viewer.value) {
      const data=await $fetch('/api/browser/sessions') as SessionSettings
      if (ticket!==generation) return
      const companion=data.sources.find(s=>s.parent===props.source && s.media && s.verificationView && s.enabled)
      if (!companion || !data.canControl) {
        viewProblem.value='Check owner sign-in and remote browser control in Settings.'
        return
      }
      viewer.value=companion
    }
    if (action==='open' && directImage.value) await nextTick()
    if (ticket!==generation || !viewer.value) return
    const path='/api/sources/'+encodeURIComponent(viewer.value.id)+'/browser'
    const viewport=action==='open' && directImage.value ? viewDialog.value?.viewport() : undefined
    const result=(action==='status' ? await $fetch(path,{retry:0}) :
      await $fetch(path,{method:'POST',retry:0,body:{action,viewport,...(acceptImage && {acceptImage}),...(action==='open' && {mediaToken:photo.value.full || photo.value.token})}})) as BrowserSession
    if (ticket!==generation) return
    const previous=session.value
    session.value=result
    if (result.status==='CLOSED' && (action==='close' || action==='status' && previous?.canClose)) {
      const ready=viewer.value.engine==='Windows WebView2'
        ? result.imageReady && result.imageToken===(photo.value.full || photo.value.token)
        : result.imageReady ?? previous?.status==='READY'
      dismissViewer()
      if (ready && !previewOnly.value) retry()
      else if (access.value==='open_viewer') viewProblem.value='The preview is still available.'
      else if (result.imagePaused) access.value='browser_only'
      else if (previous?.imageIssue && !['verification','loading'].includes(previous.imageIssue)) {
        viewProblem.value=imageIssueLabel[previous.imageIssue]+'. The preview is still available.'
      } else {
        viewProblem.value=directImage.value ? 'Still waiting for GoonBox. The preview is still available.' : 'Verification unfinished. Your preview is still available.'
      }
    }
  } catch (error:any) {
    if (ticket===generation) viewProblem.value=error?.statusCode===409
      ? 'Browser busy. Close the other verification window in Browser sessions, then retry.'
      : 'Could not open this image. Refresh the thread or check Browser sessions.'
  } finally {
    if (ticket===generation) {
      operation.value=''
      if (finishAfterStatus!==undefined) {const accept=finishAfterStatus;finishAfterStatus=undefined;void viewImage('close',accept)}
    }
  }
}
useVisiblePolling(() => {
  if (viewer.value && session.value?.canClose) void viewImage('status')
},2200)
function retry() {
  cancel()
  viewProblem.value=''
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
watch([() => props.index,() => photo.value?.token,() => photo.value?.full,() => props.source], () => {dismissViewer();zoom.value = false;retry()})
watch(zoom, value => {
  const el = canvas.value
  if (el) el.scrollTo(value ? el.clientWidth/2 : 0, value ? el.clientHeight/2 : 0)
}, {flush:'post'})
onMounted(() => dialog.value?.showModal())
onBeforeUnmount(() => {dismissViewer();dialog.value?.close()})
</script>

<template>
  <dialog ref="dialog" aria-label="Image viewer" @cancel.prevent="emit('close')" @keydown.left.prevent="move(-1)" @keydown.right.prevent="move(1)">
    <div v-if="photo" class="viewer">
      <div class="tools">
        <span aria-live="polite">{{ index+1 }} / {{ photos.length }}</span>
        <small role="status" :class="{loading:originalLoading}">
          <template v-if="originalLoading">Loading original…</template>
          <template v-else-if="failed">Unavailable</template>
          <template v-else-if="size">{{ size.preview || previewOnly ? 'Preview · ' : '' }}{{ size.width }} × {{ size.height }}</template>
          <template v-else>{{ photo.full && !previewOnly ? 'Loading original…' : 'Loading…' }}</template>
        </small>
        <a v-if="directImage && !previewOnly && (originalLoading || !failed && !size?.preview)" class="open-image" :href="directImage" target="_blank"
          rel="noopener noreferrer nofollow" aria-label="Open in browser" title="Open in browser"><ActionIcon name="external" /></a>
        <ForumArchiveButton v-if="photo.saveId" :item="photo" />
        <button :aria-pressed="zoom" aria-label="Zoom image" @click="zoom=!zoom"><ActionIcon :name="zoom?'fullscreen':'search'" /></button>
        <button aria-label="Close image" autofocus @click="emit('close')"><ActionIcon name="clear" /></button>
      </div>
      <div ref="canvas" class="canvas" :class="{zoom}" @touchstart.passive="start" @touchend.passive="end" @dblclick="zoom=!zoom">
        <ForumPicture ref="picture" :key="photo.token+'-'+attempt" class="full-image" :source="source" :token="previewOnly ? photo.token : photo.full || photo.token" priority
          :fallback="photo.full && !previewOnly ? photo.token : undefined" :alt="photo.label" @loaded="size=$event" @access="imageAccess" @error="failed=true" />
      </div>
      <div v-if="previewOnly" class="recovery device-original">
        <a :href="directImage" target="_blank" rel="noopener noreferrer nofollow"><ActionIcon name="external" />Open original in browser</a>
      </div>
      <div v-else-if="!originalLoading && (failed || size?.preview)" :class="{'image-access':access}">
        <p v-if="access" role="status">{{ originalProblem || viewProblem || imageAccessText[access] }}</p>
        <div class="recovery">
          <a v-if="directImage" class="open-direct" :href="directImage" target="_blank" rel="noopener noreferrer nofollow">
            <ActionIcon name="external" />Open in browser
          </a>
          <button v-if="access==='open_viewer' && directImage" @click="imageAccess('open_viewer')">
            <ActionIcon name="retry" />Retry original
          </button>
          <button v-else-if="access==='verification' || access==='browser_only' && directImage" :disabled="!!operation" @click="viewImage('open')">
            <ActionIcon name="browser" />{{ operation==='open'?'Opening…':'Verify here' }}
          </button>
          <button v-else-if="retryable" aria-label="Retry original" @click="retry()"><ActionIcon name="retry" />Retry original</button>
          <a v-if="photo.href && !directImage" :href="photo.href" target="_blank" rel="noopener noreferrer nofollow">Open on host <ActionIcon name="external" /></a>
        </div>
      </div>
      <div class="arrows">
        <button aria-label="Previous image" :disabled="index===0" @click="move(-1)"><ActionIcon name="back" /></button>
        <span dir="auto">{{ photo.label || (photos.length>1 ? 'Swipe to browse' : '') }}</span>
        <button aria-label="Next image" :disabled="index+1===photos.length" @click="move(1)"><ActionIcon name="next" /></button>
      </div>
    </div>
  </dialog>
  <BrowserVerificationDialog v-if="check" :source="check.source" :session="check.session" :direct-image="directImage"
    auto-display @close="cancel" @switch-browser="chooseDevice(true);cancel()" />
  <BrowserVerificationDialog v-if="viewer" ref="viewDialog" :source="viewer" :session="session" :busy="operation" :problem="viewProblem" :direct-image="directImage"
    @open="viewImage('open')" @close="dismissViewer" @check="viewImage('status')" @finish="viewImage('close',$event)"
    @switch-browser="chooseDevice(true);viewImage('close')" />
</template>

<style scoped>
dialog { padding:0; margin:0; width:100vw; height:100dvh; max-width:none; max-height:none; background:#09090c; color:white; border:0; overscroll-behavior:contain; }
dialog::backdrop { background:#08080b; }
.viewer { height:100%; display:grid; grid-template-rows:auto minmax(0,1fr) auto; padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left); }
.tools,.arrows { padding:.58rem .75rem; display:flex; align-items:center; gap:.7rem; font-variant-numeric:tabular-nums; }
.tools span { margin-left:.4rem; margin-right:auto; color:#dddce7; font-weight:600; }
.tools small { font-size:.75rem; color:#c9c8d2; text-align:right; }
.tools small.loading { display:flex; align-items:center; gap:.38rem; }
.tools small.loading::before { content:''; width:.75rem; height:.75rem; flex:none; border-radius:50%; border:2px solid #ffffff36; border-top-color:#ffb08c; }
@media (prefers-reduced-motion:no-preference) {
  .tools small.loading::before { animation:loading-original .75s linear infinite; }
}
@keyframes loading-original { to { transform:rotate(1turn); } }
.recovery { display:flex; justify-content:center; gap:0 1rem; flex-wrap:wrap; }
.image-access { display:flex; align-items:center; justify-content:space-between; gap:0 1rem; flex-wrap:wrap; background:#202028; margin:0 .8rem; padding:.45rem .85rem; border-radius:.88rem; line-height:1.5; color:#d9d6e3; font-size:.813rem; }
.image-access p { flex:1 1 18rem; }
.image-access .recovery { margin-inline-start:auto; font-weight:600; flex-wrap:wrap; }
.recovery button,.recovery a { display:flex; width:auto; align-items:center; gap:.38rem; min-height:44px; color:#ffb08c; background:transparent; font-size:.81rem; }
.recovery svg { width:17px; height:17px; }
.recovery .open-direct { color:var(--accent); }
.recovery.device-original a { background:var(--accent-soft); padding-inline:16px; border-radius:14px; font-weight:600; }
.image-access:has(.open-direct) .recovery { flex:1 1 100%; justify-content:space-between; gap:0 6px; }
@media (max-width:386px) {
  .recovery:has(.open-direct) { font-size:.78rem; }
  .recovery:has(.open-direct) :is(a,button) { font-size:inherit; gap:4px; }
  .recovery:has(.open-direct) button[aria-label="Retry original"] { font-size:0; min-width:32px; justify-content:center; }
}
@media (max-width:370px) { .tools {gap:.4rem;padding-inline:.42rem;} .tools span {font-size:.8rem;} .tools small {font-size:.7rem;} }
.arrows { justify-content:space-between; }
.arrows span { font-size:.82rem; color:#c9c8d2; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; overflow-wrap:anywhere; }
button { background:#ffffff17; display:grid; place-items:center; width:44px; height:44px; border-radius:50%; flex:none; }
.open-image { color:var(--accent); display:grid; place-items:center; width:44px; height:44px; border-radius:50%; background:var(--accent-soft); flex:none; }
.open-image svg { width:20px; height:20px; }
button[aria-pressed=true] { color:var(--accent); }
button:disabled { opacity:.32; }
button svg { width:21px; height:21px; }
.canvas { overflow:auto; touch-action:pan-y pinch-zoom; }
.canvas.zoom { touch-action:auto; }
.canvas .full-image { width:100%; height:100%; background:transparent; --picture-fit:contain; }
.zoom .full-image { width:200%; height:200%; }
</style>
