<script setup lang="ts">
import { accountHints, forumIssueLabel, imageIssueLabel, type BrowserSession, type SessionSource } from '~/shared/utils/browser-sessions'

const props = defineProps<{ source: SessionSource, session?: BrowserSession, busy?: string, problem?: string, directImage?: string, testImage?: boolean, autoDisplay?:boolean }>()
const emit = defineEmits<{ close: [], finish: [acceptImage:boolean], check: [], open: [], pc: [], switchBrowser: [] }>()
const open = computed(() => !!props.session?.canClose)
const ready = computed(() => props.session?.status === 'READY')
const pcInput = computed(() => open.value && !props.source.parent && props.source.engine==='Windows WebView2' &&
  (!props.source.media && !ready.value || props.session?.forumIssue==='signed_out' || props.session?.forumIssue==='two_step'))
const transferReady=computed(()=>ready.value && props.source.engine==='Windows WebView2' && !!props.session?.imageWidth && !!props.session.imageHeight)
const imageLink = computed(() => props.source.media ? (props.testImage ? props.source.testImageUrl : props.directImage) : undefined)
const stalled = computed(() => !!goonboxPage(imageLink.value) && props.session?.imageIssue === 'stalled' && open.value)
const liveLabel = computed(() => {
  if (ready.value) return 'Ready'
  if (props.session?.accountStep) return props.session.accountStep==='verification' ? 'Pending' : 'Sign in'
  switch (props.session?.forumIssue) {
    case 'loading': return 'Loading'
    case 'signed_out': return 'Sign in'
    case 'two_step': return 'Two-step'
    case 'verification': return 'Pending'
    case 'rate_limited': return 'Limited'
    case 'missing': case 'unavailable': return 'Unavailable'
  }
  switch (props.session?.imageIssue) {
    case 'denied': return 'Denied'
    case 'missing': return 'Missing'
    case 'rate_limited': return 'Limited'
    case 'verification': return 'Pending'
    case 'stalled': return 'Still pending'
    case 'sign_in': return 'Sign in'
    case 'no_image': case 'unavailable': return 'Preview'
    default: return 'Live'
  }
})
const opening = computed(() => props.busy === 'open' || props.session?.status === 'OPENING')
const { stage, canvas, live, issue, notice, start, interact, viewport, currentFrame } = useVerificationView(props.source.id, open, !!props.source.media)
defineExpose({ viewport })
const hint = computed(() => {
  if (props.problem) return props.problem
  if (!open.value) return 'The session stays on your PC.'
  if (props.autoDisplay && transferReady.value) return 'Opening original…'
  if (transferReady.value) return 'Original · '+props.session!.imageWidth+' × '+props.session!.imageHeight
  if (props.directImage && ready.value) return 'Original detected. Close to load it in Inkrail.'
  if (notice.value) return notice.value
  if (props.session?.accountStep) return accountHints[props.session.accountStep]
  if (props.session?.forumIssue) return forumIssueLabel[props.session.forumIssue]
  if (stalled.value) return 'Still waiting for GoonBox. This tab stays open.'
  if (props.session?.imageIssue === 'verification' && imageLink.value) return 'Complete the check here. Inkrail will detect the image.'
  if (props.session?.imageIssue) return imageIssueLabel[props.session.imageIssue]
  if (ready.value) return 'Ready. Closing keeps this session.'
  return 'Tap the page or swipe to scroll.'
})
const pulse = ref<{ id: number, x: number, y: number }>()
let pointer: { id: number, frame?: string, x: number, y: number, moved: boolean } | undefined
let wheelTimer: ReturnType<typeof setTimeout> | undefined
let wheel: { frame?: string, x: number, y: number, dx: number, dy: number } | undefined
const clamp = (delta: number) => Math.max(-1.5, Math.min(1.5, delta))

function down(event: PointerEvent) {
  if (!event.isPrimary || event.button !== 0 || !live.value) { pointer = undefined; return }
  canvas.value!.setPointerCapture(event.pointerId)
  pointer = { id: event.pointerId, frame: currentFrame(), x: event.clientX, y: event.clientY, moved: false }
}
function move(event: PointerEvent) {
  if (pointer?.id === event.pointerId && Math.hypot(pointer.x - event.clientX, pointer.y - event.clientY) > 8) pointer.moved = true
}
function cancel() { pointer = undefined }
function up(event: PointerEvent) {
  if (pointer?.id !== event.pointerId) return
  move(event)
  const from = pointer
  pointer = undefined
  const rect = canvas.value!.getBoundingClientRect()
  const x = (from.x - rect.left) / rect.width, y = (from.y - rect.top) / rect.height
  if (x < 0 || x > 1 || y < 0 || y > 1) return
  if (from.moved) {
    const dx = (from.x - event.clientX) / rect.width, dy = (from.y - event.clientY) / rect.height
    interact({ action: 'scroll', x, y, dx: Math.abs(dx) > .05 ? clamp(dx) : 0, dy: clamp(dy) }, from.frame)
  } else if (interact({ action: 'tap', x, y }, from.frame)) {
    pulse.value = { id: event.timeStamp, x, y }
  }
}
function scroll(event: WheelEvent) {
  if (!live.value || event.ctrlKey) return
  event.preventDefault()
  const rect = canvas.value!.getBoundingClientRect()
  const unit = event.deltaMode === 1 ? 18 : event.deltaMode === 2 ? rect.height : 1
  if (!wheel) {
    wheel = { x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height, dx: 0, dy: 0, frame: currentFrame() }
    wheelTimer = setTimeout(() => {
      if (wheel) {
        const { frame, ...delta } = wheel
        interact({ ...delta, action: 'scroll' }, frame)
        wheel = undefined
      }
    }, 100)
  }
  wheel.dx = clamp(wheel.dx + event.deltaX * unit / rect.width)
  wheel.dy = clamp(wheel.dy + event.deltaY * unit / rect.height)
}
onBeforeUnmount(() => clearTimeout(wheelTimer))
</script>

<template>
  <AppDialog class="verification-dialog" :title="source.name + ' verification'" @close="$emit('close')">
    <template #title>
      <span class="verification-heading" autofocus tabindex="-1">
        <span class="verification-mark"><ActionIcon name="browser" /></span>
        <span class="verification-source">
          <strong dir="auto">{{ source.name }}</strong>
          <small :class="{ 'with-engine':source.engine }"><span>{{ source.host }}</span><template v-if="source.engine"><span class="engine-divider"> · </span><span>{{ source.engine }}</span></template></small>
        </span>
        <span v-if="live" class="verification-live" :class="{ ready }" role="status">{{ liveLabel }}</span>
      </span>
    </template>
    <div ref="stage" class="verification-stage">
      <canvas ref="canvas" :class="{ live }" :aria-label="source.name + ' verification tab'" role="img"
        @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="cancel"
        @wheel="scroll" @contextmenu.prevent />
      <span v-if="live && pulse" :key="pulse.id" class="verification-pulse" aria-hidden="true"
        :style="{ left: pulse.x * 100 + '%', top: pulse.y * 100 + '%' }" @animationend="pulse = undefined" />
      <div v-if="!live" class="verification-placeholder" role="status">
        <template v-if="opening || open && !issue">
          <div class="verification-skeleton" aria-hidden="true"><i /><i /><i /><i /></div>
          <span>{{ opening ? 'Opening the source on your PC…' : 'Connecting to the tab…' }}</span>
        </template>
        <template v-else>
          <ActionIcon name="browser" />
          <span>{{ issue || problem || (session?.status === 'ERROR' ? 'Could not open the browser. Check the browser settings on the PC.' : 'The browser window is closed.') }}</span>
          <button v-if="open" type="button" @click="start"><ActionIcon name="retry" /> Reconnect</button>
          <button v-else type="button" :disabled="!!busy" @click="$emit('open')"><ActionIcon name="browser" /> Open again</button>
        </template>
      </div>
    </div>
    <footer class="verification-footer" :class="{ 'image-footer':imageLink || pcInput }">
      <span aria-live="polite">{{ hint }}</span>
      <a v-if="imageLink" :href="imageLink" target="_blank" rel="noopener noreferrer nofollow" class="verification-direct"
        @click="stalled && emit('switchBrowser')">
        <ActionIcon name="external" />{{ stalled ? 'Switch to browser' : directImage ? 'Open in browser' : 'Open test image' }}
      </a>
      <button v-if="pcInput" type="button"
        :disabled="!!busy" @click="$emit('pc')"><ActionIcon name="browser" /> Open on PC</button>
      <button v-if="autoDisplay" type="button" @click="$emit('close')"><ActionIcon name="clear" /> Cancel</button>
      <button v-else-if="open && (ready || source.media || session?.forumIssue && session.forumIssue !== 'verification' && session.forumIssue !== 'loading')" type="button" :disabled="!!busy && busy!=='status'" :class="{ 'show-original':transferReady }" @click="$emit('finish', transferReady)">
        <ActionIcon :name="transferReady?'fullscreen':ready?'check':'clear'" /> {{ transferReady ? (busy==='close'?'Opening…':'View image') : (busy === 'close' ? 'Closing…' : 'Close browser') }}
      </button>
      <button v-else-if="open" type="button" :disabled="!!busy" @click="$emit('check')">
        <ActionIcon name="retry" /> Check
      </button>
      <button v-else type="button" @click="$emit('close')">Close view</button>
    </footer>
  </AppDialog>
</template>

<style>
.room-framed .app-dialog.verification-dialog {
  --available:min(100dvh,var(--visible-height,100dvh),calc(var(--device-height,100dvh) - var(--status-bar-gap,0px)));
  --view-height: calc(var(--available) - max(12px, env(safe-area-inset-top)) - max(12px, env(safe-area-inset-bottom)));
  width:min(720px,calc(100vw - 16px - env(safe-area-inset-left) - env(safe-area-inset-right)));
  height:min(820px,var(--view-height)); max-width:none; max-height:var(--view-height);
  top:max(12px,env(safe-area-inset-top)); bottom:calc(100dvh - var(--available) + max(12px,env(safe-area-inset-bottom)));
  padding:0; margin:auto; overflow:hidden; border:1px solid var(--line); border-radius:22px; background:var(--panel);
}
.room-framed[data-ios-home] .app-dialog.verification-dialog { padding:0; }
.room-framed .app-dialog.verification-dialog > section {
  height:100%; padding:0; display:grid; grid-template-rows:auto minmax(0,1fr) auto;
}
.verification-dialog .dialog-heading { position:static; padding:8px 10px 8px 14px; margin:0; gap:8px; border:0; align-items:center; }
.verification-dialog .dialog-heading h2 { min-width:0; flex:1; font:inherit; letter-spacing:normal; }
.verification-dialog .dialog-heading button { flex:none; padding:0; width:44px; min-height:44px; border:none; color:var(--muted); background:transparent; }
.verification-heading, .verification-live, .verification-footer, .verification-dialog button { display:flex; align-items:center; }
.verification-heading { gap:10px; outline:none; }
.verification-dialog .dialog-heading button:focus-visible { outline-width:2px; outline-offset:-4px; }
.verification-source { min-width:0; flex:1; }
.verification-source strong, .verification-source small { display:block; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.verification-source strong { font-size:1rem; line-height:1.3; font-weight:650; }
.verification-source small { font-size:.78rem; color:var(--muted); line-height:1.4; }
.verification-source small.with-engine { display:flex; align-items:center; }
.verification-source small.with-engine span:first-child { overflow:hidden; text-overflow:ellipsis; }
.verification-source small.with-engine span:last-child { flex:none; }
.verification-source .engine-divider { white-space:pre; }
@media (max-width:380px) {
  .verification-source small.with-engine { flex-direction:column; align-items:flex-start; font-size:.72rem; line-height:1.25; }
  .verification-source small.with-engine span:first-child { max-width:100%; }
  .verification-source .engine-divider { display:none; }
}
.verification-mark { display:grid; place-items:center; width:34px; height:34px; border-radius:11px; color:var(--accent); background:var(--accent-soft); font-size:19px; }
.verification-live { font-size:.8rem; font-weight:600; color:var(--accent); gap:6px; }
.verification-live::before { content:''; width:7px; height:7px; border-radius:50%; background:currentColor; box-shadow:0 0 0 4px color-mix(in srgb,currentColor 12%,transparent); }
.verification-live.ready { color:#86e3c7; }
.verification-stage { position:relative; overflow:hidden; background:var(--bg,#12111b); }
.verification-stage canvas { position:absolute; inset:0; display:block; width:100%; height:100%; visibility:hidden; }
.verification-stage canvas.live { visibility:visible; touch-action:pinch-zoom; cursor:pointer; user-select:none; -webkit-touch-callout:none; }
.verification-pulse { position:absolute; width:28px; height:28px; border-radius:50%; border:2px solid var(--accent); background:#ffa68155; box-shadow:0 0 0 1px #17162070; pointer-events:none; translate:-50% -50%; animation:verification-tap .36s ease-out forwards; }
@keyframes verification-tap { from { scale:.7; } to { scale:1.5; opacity:0; } }
.verification-placeholder { position:absolute; inset:0; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:14px; padding:12px 22px; color:var(--muted); font-size:.9rem; text-align:center; }
.verification-placeholder > svg { font-size:32px; color:var(--accent); }
.verification-placeholder span { max-width:30ch; }
.verification-skeleton { width:min(76%,290px); display:grid; gap:10px; }
.verification-skeleton i { display:block; height:10px; background:var(--line); border-radius:6px; }
.verification-skeleton i:first-child { width:58%; height:20px; margin-bottom:6px; }
.verification-skeleton i:nth-child(3) { width:80%; }
.verification-skeleton i:last-child { height:60px; margin:12px 0; }
.verification-footer { gap:12px; padding:6px 12px 6px 16px; min-height:58px; color:var(--muted); font-size:.83rem; line-height:1.35; justify-content:space-between; }
.verification-dialog :is(.verification-footer, .verification-placeholder) button { min-height:44px; padding:0 10px; font-weight:600; color:var(--accent); gap:6px; white-space:nowrap; border-radius:12px; }
.verification-dialog button:active { opacity:.65; }
.verification-footer.image-footer {
  display:grid; grid-template-columns:1fr auto; gap:2px 8px; align-content:center;
  min-height:86px; padding:6px 12px;
}
.image-footer > span { grid-column:1 / -1; min-width:0; text-align:center; font-size:.78rem; }
.verification-direct { display:inline-flex; align-items:center; justify-content:center; gap:6px; border-radius:12px; min-height:44px; padding-inline:6px; color:var(--accent); font-weight:600; background:var(--accent-soft); }
.verification-direct svg { width:17px; height:17px; }
.verification-footer.image-footer > button { color:var(--muted); }
.verification-footer.image-footer > button.show-original { background:var(--accent); color:#231821; padding-inline:14px; }
.verification-footer.image-footer:has(.show-original) .verification-direct { background:transparent; color:var(--muted); }
.verification-footer.image-footer > button:hover,.verification-direct:hover { color:var(--text); }
@media (max-width:368px) {
  .verification-footer.image-footer { font-size:.78rem; padding-inline:6px; gap:0 3px; }
  .image-footer > span { font-size:.73rem; }
  .verification-footer.image-footer > button { padding:0 4px; }
}
@media (max-height:480px) and (min-width:590px) {
  .verification-footer.image-footer { grid-template-columns:minmax(0,1fr) auto auto; min-height:48px; }
  .image-footer > span { grid-column:auto; text-align:left; }
  .image-footer .verification-direct { padding-inline:12px; }
}
@media (hover:hover) and (pointer:fine) { .verification-dialog button:hover { background:var(--accent-soft); } }
@media (max-height:480px) {
  .room-framed .app-dialog.verification-dialog { border-radius:16px; }
  .verification-dialog .dialog-heading, .verification-footer { padding-block:0; min-height:44px; }
  .verification-skeleton i:last-child, .verification-placeholder > svg { display:none; }
}
@media (prefers-reduced-motion:reduce) { .verification-pulse { animation:none; display:none; } }
</style>
