<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { idleMotionDelay } from '~/utils/actionFlight'

defineProps<{ name: string }>()
const header = ref<HTMLElement>()
const title = ref<HTMLElement>()
const bookmark = ref<HTMLAnchorElement>()
const flight = shallowRef<{ x: number, y: number, scale: number, distance: number, word: number }>()
let timer: ReturnType<typeof setTimeout>
let reduced: MediaQueryList
let resize: ResizeObserver

function schedule(delay: number) {
  clearTimeout(timer)
  flight.value = undefined
  if (!reduced.matches && !document.hidden) timer = setTimeout(replay, delay)
}

function replay() {
  const delay = idleMotionDelay()
  if (delay) return schedule(delay)
  play()
}

function play() {
  const mark = header.value?.querySelector('.inkrail-portrait')
  if (!mark || !header.value || !bookmark.value || !title.value || flight.value || reduced.matches || document.hidden) return
  if (document.querySelector('dialog[open], input:focus, textarea:focus, [contenteditable=true]:focus')) {
    schedule(2200)
    return
  }
  // One measurement per performance. SVG units follow the portrait size, so
  // the stroke starts at her nib and lands on the real Offline library button.
  const rect = header.value.getBoundingClientRect()
  const face = mark.getBoundingClientRect()
  const target = bookmark.value.getBoundingClientRect()
  const start = face.left + face.width * .949
  const scale = face.width / 34
  const distance = (target.left + target.width / 2 - start) / scale
  const word = (title.value.getBoundingClientRect().right - start) / scale
  if (distance - word < 54) return
  clearTimeout(timer)
  flight.value = {
    x: start - rect.left, y: face.top + face.height / 2 - rect.top,
    scale, distance, word
  }
  timer = setTimeout(() => schedule(6800), 3400)
}

function reset() { schedule(550) }
function hover(event: PointerEvent) { if (event.pointerType === 'mouse') play() }

onMounted(() => {
  reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
  reduced.addEventListener('change', reset)
  document.addEventListener('visibilitychange', reset)
  resize = new ResizeObserver(reset)
  resize.observe(header.value!)
  resize.observe(title.value!)
  reset()
})
onBeforeUnmount(() => {
  clearTimeout(timer)
  reduced?.removeEventListener('change', reset)
  document.removeEventListener('visibilitychange', reset)
  resize?.disconnect()
})
</script>

<template>
  <header ref="header" class="room-header" :class="{ performing:flight }">
    <NuxtLink to="/library" class="room-brand" :aria-label="name" @pointerenter="hover" @click="play">
      <InkrailPortrait />
      <span ref="title" class="ink-word" :data-word="name">{{ name }}</span>
    </NuxtLink>
    <div class="room-utilities">
      <a ref="bookmark" data-landing="offline" href="/offline.html" aria-label="Offline library" title="Offline library"><ActionIcon name="bookmark" hint /></a>
      <CdnSwitch />
    </div>
    <InkrailFlight v-if="flight" v-bind="flight" />
  </header>
</template>

<style scoped>
.room-brand { min-width:0; }
.ink-word { position:relative; white-space:nowrap; text-overflow:ellipsis; overflow:hidden; }
/* Keep the actual word, hit boxes and header stationary throughout the flourish. */
@media (prefers-reduced-motion:no-preference) {
  .performing { --spring:cubic-bezier(.23,1,.32,1); }
  .performing :deep(.inkrail-portrait) { overflow:visible; animation:flourish 3.2s var(--spring); }
  .performing :deep(.ink-pony) { transform-origin:34% 20%; animation:whip 3.2s ease-in-out; }
  .performing :deep(.ink-eye) { transform-origin:63% 41%; animation:wink 3.2s ease-in-out; }
  .performing :deep(.ink-cheek) { animation:blush 3.2s ease-in-out; }
  .performing :deep(.ink-clip) { transform-origin:34% 20%; animation:twinkle 3.2s ease-in-out; }
  .performing :deep(.ink-pen) { transform-origin:80% 66%; animation:flick 3.2s var(--spring); }
  .performing :deep(.ink-fringe) { transform-origin:51% 12%; animation:sway 3.2s ease-in-out; }
  .performing .ink-word::after {
    position:absolute; inset:0; content:attr(data-word); pointer-events:none;
    background:linear-gradient(108deg, #ffab89 12%, #ffed9f 35%, #fff 53%, #d9aaff 75%, #8bffe1);
    background-clip:text; -webkit-background-clip:text; color:transparent;
    animation:lettering 2.5s .42s ease-in-out both;
  }
  .performing .room-utilities a :deep(svg) { transform-origin:center; animation:catch-ink .86s 1.56s var(--spring); }
}
@keyframes flourish {
  0%, 28%, 77%, 100% { transform:none; }
  10% { transform:translate(-1px,1px) rotate(-9deg) scale(.94); }
  15% { transform:translate(1px,-1px) rotate(4deg) scale(1.09); }
  21% { transform:rotate(-2deg); }
  85% { transform:rotate(-7deg) scale(.93); }
  90% { transform:rotate(4deg) scale(1.12); }
  95% { transform:rotate(-1deg); }
}
@keyframes whip {
  0%, 35%, 77%, 100% { transform:none; }
  10% { transform:rotate(-14deg); }
  17%, 87% { transform:rotate(22deg) scaleY(.94); }
  23%, 94% { transform:rotate(-8deg); }
  29%, 98% { transform:rotate(3deg); }
}
@keyframes sway {
  0%, 33%, 77%, 100% { transform:none; }
  13%, 86% { transform:rotate(11deg); }
  21%, 93% { transform:rotate(-6deg); }
}
@keyframes wink {
  0%, 10%, 23%, 78%, 89%, 100% { transform:none; }
  13%, 18%, 82%, 85% { transform:rotate(-9deg) scale(1.07,.17); }
}
@keyframes blush { 0%, 9%, 36%, 74%, 100% { opacity:0; } 15%, 24%, 87% { opacity:1; } }
@keyframes twinkle {
  0% { transform:none; fill:#171620; }
  11% { transform:scale(.65); }
  17%, 88% { transform:rotate(180deg) scale(1.35); fill:#fff6bf; }
  30%, 77%, 100% { transform:rotate(360deg); fill:#171620; }
}
@keyframes flick {
  0%, 27%, 76%, 100% { transform:none; }
  10% { transform:rotate(-20deg); }
  14% { transform:rotate(15deg); fill:#ffecaa; }
  18% { transform:rotate(-6deg); }
  22% { transform:rotate(3deg); }
  85% { transform:rotate(9deg); fill:#fff; }
  89% { transform:rotate(-10deg); }
  94% { transform:rotate(4deg); }
}
@keyframes lettering {
  0%, 100% { clip-path:inset(0 100% 0 0); }
  17%, 82% { clip-path:inset(0); }
}
@keyframes catch-ink {
  0%, 100% { transform:none; }
  12% { transform:scale(.78) rotate(-16deg); color:#83ffe0; }
  32% { transform:translateY(-1px) scale(1.15) rotate(12deg); color:#ffde95; }
  55% { transform:rotate(-9deg); color:#ffab89; }
  76% { transform:rotate(4deg); }
}
</style>
