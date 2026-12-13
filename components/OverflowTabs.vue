<script setup lang="ts">
import { onBeforeUnmount, onMounted, reactive, ref, useId } from 'vue'

defineProps<{ label: string, stripClass: string }>()
const id = useId()
const track = ref<HTMLElement>()
const sides = ['left', 'right'] as const
type Side = typeof sides[number]
const edges = reactive({
  left: { count:0, up:true },
  right: { count:0, up:true }
})
type Tab = { node: HTMLElement, left: number, right: number, middle: number }
let tabs: Tab[] = []
let selected: HTMLElement | undefined
const animate = ref(false)
let motion: MediaQueryList
function syncMotion() { animate.value = motion.matches }

let sizes: ResizeObserver
let changes: MutationObserver
let frame = 0
let width = 0
let maxScroll = 0

function edge(side: Side, count: number) {
  const state = edges[side]
  if (count === state.count) return
  state.up = count > state.count
  state.count = count
}

// The count, shadow and chevron are one indicator. Ignore iOS rubber-banding
// and remove the whole indicator as soon as the last tab is half visible.
function updateEdges() {
  frame = 0
  if (!track.value) return
  const start = Math.max(0, Math.min(maxScroll, track.value.scrollLeft))
  const end = start + width
  let left = 0, right = 0
  for (const tab of tabs) {
    if (tab.middle < start) left++
    if (tab.middle > end) right++
  }
  edge('left', left)
  edge('right', right)
}
function scrolled() {
  if (!frame) frame = requestAnimationFrame(updateEdges)
}
function reveal(tab: Tab, page = false) {
  const strip = track.value
  if (!strip) return
  const x = strip.scrollLeft
  const room = 44
  if (!page && tab.left >= x + room && tab.right <= x + width - room) return
  const smooth = page && animate.value
  strip.scrollTo({ left:tab.middle - width / 2, behavior:smooth ? 'smooth' : 'instant' })
}
function advance(side: Side, event: MouseEvent) {
  const count = edges[side].count
  const next = tabs[side === 'left' ? count - 1 : tabs.length - count]
  if (!next) return
  if (event.detail === 0) next.node.focus({ preventScroll:true })
  reveal(next, true)
}
function focus(event: FocusEvent) {
  const tab = tabs.find(item => item.node === event.target)
  if (tab?.node.matches(':focus-visible')) reveal(tab)
}

// Only geometry changes measure buttons. Scrolling needs one scrollLeft read,
// even for a library with hundreds of shelves.
function measure() {
  const strip = track.value
  if (!strip || !strip.clientWidth) return
  const previous = tabs.find(tab => tab.node === selected)
  const x = strip.scrollLeft
  const resized = width !== strip.clientWidth
  const wasVisible = previous && previous.middle >= x && previous.middle <= x + width
  const origin = strip.getBoundingClientRect().left + strip.clientLeft - x
  width = strip.clientWidth
  maxScroll = Math.max(0, strip.scrollWidth - width)
  tabs = Array.from(strip.querySelectorAll<HTMLElement>(':scope > button'), node => {
    const rect = node.getBoundingClientRect()
    const left = rect.left - origin
    return { node, left, right:left + rect.width, middle:left + rect.width / 2 }
  })
  const active = tabs.find(item => item.node.getAttribute('aria-pressed') === 'true')
  if (active && (active.node !== selected || (wasVisible && (resized || active.left !== previous?.left)))) reveal(active)
  selected = active?.node
  if (frame) cancelAnimationFrame(frame)
  updateEdges()
}
function observeTabs() {
  sizes.disconnect()
  measure()
  if (track.value) sizes.observe(track.value)
  for (const tab of tabs) sizes.observe(tab.node)
}
onMounted(() => {
  // Disable Vue's enter/leave frames too, so reduced motion never leaves
  // stale counts or an invisible jump target after a resize.
  motion = window.matchMedia('(prefers-reduced-motion: no-preference)')
  syncMotion()
  motion.addEventListener('change', syncMotion)
  sizes = new ResizeObserver(measure)
  changes = new MutationObserver(observeTabs)
  changes.observe(track.value!, { childList:true, subtree:true, attributes:true, attributeFilter:['aria-pressed'] })
  observeTabs()
})
onBeforeUnmount(() => {
  motion?.removeEventListener('change', syncMotion)
  sizes?.disconnect()
  changes?.disconnect()
  cancelAnimationFrame(frame)
})
</script>

<template>
  <div class="overflow-tabs">
    <div :id="id" ref="track" class="tab-track scrollbar-none" :class="stripClass" role="group" :aria-label="label"
      @scroll.passive="scrolled" @focusin="focus">
      <slot />
    </div>
    <template v-for="side in sides" :key="side">
      <Transition name="edge" :css="animate">
        <div v-if="edges[side].count" class="tab-edge" :class="side">
          <button type="button" class="edge-jump" :aria-controls="id"
            :aria-label="`Show more ${label.toLowerCase()}, ${edges[side].count} hidden on the ${side}`" @click="advance(side, $event)">
            <svg class="edge-chevron" viewBox="0 0 44 44" fill="none" stroke="currentColor" stroke-width="3.15" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
              <path d="M25 10 11 22 25 34" />
            </svg>
            <span class="edge-digits" aria-hidden="true">
              <Transition :css="animate" :name="edges[side].up ? 'count-up' : 'count-down'">
                <b :key="edges[side].count">{{ edges[side].count }}</b>
              </Transition>
            </span>
          </button>
        </div>
      </Transition>
    </template>
  </div>
</template>

<style scoped>
.overflow-tabs { position:relative; min-width:0; isolation:isolate; }
.overflow-tabs.queue-tabs { overflow:clip; border-radius:12px; }
.tab-track { overflow-x:auto; overscroll-behavior-inline:contain; scroll-padding-inline:44px; }
.tab-edge {
  position:absolute; inset-block:0; width:64px; pointer-events:none;
  display:flex; align-items:center;
  --edge-direction:to right; --glow:8px;
}
.tab-edge.left { left:0; }
.tab-edge.right { right:0; justify-content:flex-end; --edge-direction:to left; --glow:calc(100% - 8px); }
.tab-edge::before {
  content:''; position:absolute; inset:1px 0;
  background:
    radial-gradient(ellipse 39px 62% at var(--glow) 50%, #ef875367, #f5795835 54%, transparent),
    linear-gradient(var(--edge-direction), #482b33, #261c26 40%, #13111af5 57%, #13111a00);
}
.overflow-tabs:not(.queue-tabs) .tab-edge::before {
  mask-image:linear-gradient(transparent, black 23%, black 77%, transparent);
}
@media (max-width:639px), (max-width:959px) and (max-height:500px) {
  /* Let the shelf glow reach the edge of the phone, through the page gutter. */
  .overflow-tabs:not(.queue-tabs) .tab-edge.left::before { left:-12px; }
  .overflow-tabs:not(.queue-tabs) .tab-edge.right::before { right:-12px; }
  .overflow-tabs:not(.queue-tabs) .tab-edge.left .edge-jump { margin-left:-12px; }
  .overflow-tabs:not(.queue-tabs) .tab-edge.right .edge-jump { margin-right:-12px; }
}
.queue-tabs .tab-edge.left::before { border-radius:11px 0 0 11px; left:1px; }
.queue-tabs .tab-edge.right::before { border-radius:0 11px 11px 0; right:1px; }
.edge-jump {
  display:grid; place-items:center; position:relative; width:44px; height:100%;
  pointer-events:auto; outline-offset:-2px; background:none; border:0; padding:0;
}
.edge-chevron { position:absolute; inset:0; width:44px; height:100%; color:#ffba96; pointer-events:none; overflow:visible; }
.right .edge-chevron { transform:scaleX(-1); }
.edge-chevron path { opacity:.26; animation:nudge 2.1s ease-in-out infinite; }
/* The chevron and both digits share a center 18px from the outer edge. */
.edge-digits {
  position:relative; left:-4px; display:grid; width:32px; grid-template-columns:100%; place-items:center; line-height:24px; font-weight:650;
  color:#e7b39c; font-variant-numeric:tabular-nums; font-size:.875rem;
  text-shadow:0 1px 2px #20101a, 0 0 5px #1c121bcc, 0 0 2px #20101ab0;
}
.right .edge-digits { left:4px; }
.edge-digits b { grid-area:1/1; min-width:1ch; font-weight:inherit; }
@keyframes nudge {
  0%, 54%, 94%, 100% { transform:none; opacity:.26; }
  73% { transform:translateX(-2px); opacity:.38; }
}
.edge-enter-active, .edge-leave-active { transition:opacity .14s; }
.edge-leave-active .edge-jump { pointer-events:none; }
.edge-enter-from, .edge-leave-to { opacity:0; }
.count-up-enter-active, .count-down-enter-active { animation:roll-in .52s cubic-bezier(.33,.7,.33,1); }
.count-up-leave-active, .count-down-leave-active { animation:roll-out .14s ease-out; }
.count-up-enter-active, .count-up-leave-active { --step:1; --tint:#9de6cd; }
.count-down-enter-active, .count-down-leave-active { --step:-1; --tint:#d6baff; }
@keyframes roll-in {
  0% { transform:translateY(calc(var(--step) * 13px)) scale(.8); opacity:0; color:var(--tint); }
  29% { transform:translateY(calc(var(--step) * -1px)) scale(1.13); opacity:1; color:var(--tint); }
  52% { transform:none; color:var(--tint); }
  100% { transform:none; }
}
@keyframes roll-out {
  to { transform:translateY(calc(var(--step) * -12px)) scale(.65); opacity:0; }
}
@media (hover:hover) and (pointer:fine) { .edge-jump:hover .edge-chevron { color:#fff3ca; } }
@media (prefers-reduced-motion:reduce) {
  .tab-edge { transition:none; }
  .edge-chevron path, .edge-digits b { animation:none; }
}
@media (forced-colors:active) {
  .tab-edge::before { background:Canvas; }
  .edge-chevron, .edge-digits { color:ButtonText; text-shadow:none; }
}
</style>
