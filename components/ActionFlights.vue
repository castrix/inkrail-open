<script setup lang="ts">
import type { ObjectDirective } from 'vue'
import { flightDuration, flightEvent, prioritizeFlight, type FlightLaunch } from '~/utils/actionFlight'

const colors = {
  offline: ['#ff977e', '#ffde84', '#89ffe6'],
  library: ['#ffa06f', '#ffb8e2', '#ffe18f'],
  search: ['#89daff', '#fff6b2', '#bd9bff'],
  browse: ['#72efce', '#ffdf9c', '#a0ceff'],
  more: ['#ffca72', '#ff97ab', '#99fff4'],
  workspace: ['#b991ff', '#77eaff', '#ffb4da']
} as const

function trajectory(detail: FlightLaunch, icon: SVGSVGElement, id: number) {
  const { x, y, destination } = detail
  const rect = icon.getBoundingClientRect()
  const tx = rect.left + rect.width / 2, ty = rect.top + rect.height / 2
  const dx = tx - x, dy = ty - y
  const length = Math.hypot(dx, dy) || 1
  // Bow toward open space so even a launch against a screen edge stays visible.
  const mx = (x + tx) / 2, my = (y + ty) / 2
  const side = Math.sign((innerHeight/2 - my) * dx - (innerWidth/2 - mx) * dy) || 1
  const bend = Math.min(210, length * .42) * side
  const cx = Math.max(15, Math.min(innerWidth - 15, mx - dy / length * bend))
  const cy = Math.max(15, Math.min(innerHeight - 15, my + dx / length * bend))
  const [primary, secondary, glint] = colors[destination]
  return { id, destination, icon, x, y, cx, cy, tx, ty, primary, secondary, glint }
}
type Shot = ReturnType<typeof trajectory>
const shots = shallowRef<Shot[]>([])
const timers = new Map<number, { hit: Animation, timeout: number }>()
let sequence = 0
let reduced: MediaQueryList
function remove(id: number) {
  const timer = timers.get(id)
  if (timer) {
    clearTimeout(timer.timeout)
    timer.hit.cancel()
    timers.delete(id)
  }
  shots.value = shots.value.filter((shot: Shot) => shot.id !== id)
}
function clear() {
  for (const id of timers.keys()) remove(id)
}
function receive(event: Event) {
  const launch = (event as CustomEvent<FlightLaunch>).detail
  if (reduced.matches || document.hidden || typeof Element.prototype.animate !== 'function') return
  // More is a tab on phones and the Daily sync branch in the desktop rail.
  const icon = [...document.querySelectorAll<SVGSVGElement>(`[data-landing="${launch.destination}"] svg`)]
    .find(el => el.getClientRects().length)
  if (!icon) return
  prioritizeFlight()
  if (shots.value.length >= 3) remove(shots.value[0]!.id)
  const shot = trajectory(launch, icon, ++sequence)
  shots.value = [...shots.value, shot]
}
onMounted(() => {
  reduced = matchMedia('(prefers-reduced-motion: reduce)')
  reduced.addEventListener('change', clear)
  window.addEventListener(flightEvent, receive)
  window.addEventListener('resize', clear)
  document.addEventListener('visibilitychange', clear)
})
onBeforeUnmount(() => {
  reduced.removeEventListener('change', clear)
  window.removeEventListener(flightEvent, receive)
  window.removeEventListener('resize', clear)
  document.removeEventListener('visibilitychange', clear)
  clear()
})

const turns = {
  offline: [-35, 16, 385, 360], library: [23, -18, 12, -9, 0],
  browse: [-125, 372, 346, 360], more: [-26, 15, -9, 7, -5, 4, 0],
  search: [-40, 30, -20, 0], workspace: [-15, 345]
}
const travel = 335
const arrival = { delay: travel - 30, duration: 275 }
const translate = (x: number, y: number) => `translate3d(${x}px,${y}px,0)`

// Sample the same quadratic once at launch. Animate small layers using only
// transform and opacity so painting a new route can't stall a JS frame loop.
function fly(el: HTMLElement, s: Shot) {
  const { x, y, cx, cy, tx, ty } = s
  const course = Math.atan2(ty - y, tx - x)
  const points = Array.from({ length: 25 }, (_, i) => {
    const t = i / 24, u = 1 - t
    const px = u*u*x + 2*t*u*cx + t*t*tx
    const py = u*u*y + 2*t*u*cy + t*t*ty
    const dx = 2 * (u*(cx-x) + t*(tx-cx)), dy = 2 * (u*(cy-y) + t*(ty-cy))
    // Measure relative to the chord so crossing ±180° never flips the tail.
    const delta = Math.atan2(dy, dx) - course
    const angle = course + Math.atan2(Math.sin(delta), Math.cos(delta))
    return { t, px, py, angle, speed: Math.hypot(dx, dy), at: translate(px, py) }
  })
  const part = (name: string) => el.querySelector('.' + name)!
  part('payload').animate(points.map(({ t, at }) => ({
    transform: at, opacity: Math.min(1, t*12, (1-t)*18)
  })), travel)
  part('spin').animate(turns[s.destination].map(deg => ({ transform: `rotate(${deg}deg)` })), travel)
  part('symbol').animate([
    { transform:'scale(.4)' }, { transform:'scale(1.14)', offset:.19 },
    { transform:'scale(1)', offset:.76 }, { transform:'scale(.6)' }
  ], travel)
  if (s.destination === 'more') {
    part('minute').animate({ transform:['rotate(0deg)', 'rotate(720deg)'] }, travel)
    part('hour').animate({ transform:['rotate(45deg)', 'rotate(180deg)'] }, travel)
  }

  // A tapered three-colour ribbon follows the tangent. Grow it out of the
  // tap and let the tail catch up after the payload lands.
  const side = Math.sign((tx-x)*(y-cy) - (ty-y)*(x-cx)) || 1
  const tail = points.map(({ at, angle, speed, t }) => {
    const reach = Math.min(1, t*3.2)
    const width = Math.min(1.6, speed / 500) * reach
    return {
      offset: t * .78, opacity: Math.min(1, t*9),
      transform: `${at} rotate(${angle}rad) scale(${width},${side*(.4+.6*reach)})`
    }
  })
  tail.push({ offset:1, opacity:0, transform: `${translate(tx,ty)} rotate(${points.at(-1)!.angle}rad) scale(0,${side*.2})` })
  part('trail').animate(tail, travel / .78)
  el.querySelectorAll('.spark').forEach((star, i) => {
    const rail = i % 2 ? 17 : -22
    star.animate(points.map(({ t, px, py, angle }) => {
      const drift = rail * 2 * t * (1-t)
      return { transform: translate(px - drift * Math.sin(angle), py + drift * Math.cos(angle)),
        opacity: Math.min(1, t*4, (1-t)*3) }
    }), { delay: (i+1) * 17.5, duration: travel })
  })
  const pulse = (at: string, start: number) => [
    { transform:`${at} scale(${start})`, opacity:.95 },
    { transform:`${at} scale(.7)`, opacity:.55 },
    { transform:`${at} scale(1)`, opacity:0 }
  ]
  part('flash').animate(pulse(translate(x,y), .1), 155)
  const end = translate(tx,ty)
  part('impact').animate([
    { transform:`${end} scale(.08)`, opacity:0 },
    { transform:`${end} scale(.53)`, opacity:1, offset:.27 },
    { transform:`${end} scale(.78)`, opacity:.98, offset:.55 },
    { transform:`${end} scale(1)`, opacity:0 }
  ], arrival)
  if (s.destination === 'more') {
    part('dial').animate([
      { transform:`${end} rotate(-120deg)`, opacity:0 },
      { transform:`${end} rotate(0deg)`, opacity:1 },
      { transform:`${end} rotate(30deg)`, opacity:0 }
    ], arrival)
  }
  el.querySelectorAll('.ring').forEach((circle, i) =>
    circle.animate(pulse(end, .17), { delay: travel - 10 + i*22.5, duration: 190 }))
  const hit = s.icon.animate([
    { transform:'scale(1)' },
    { transform:'scale(.74) rotate(-12deg)', offset:.15 },
    { transform:'scale(1.25) rotate(10deg)', offset:.38 },
    { transform:'scale(.97) rotate(-6deg)', offset:.7 },
    { transform:'scale(1)' }
  ], { delay: travel - 32.5, duration: 225, easing:'ease-out' })
  timers.set(s.id, { hit, timeout:window.setTimeout(() => remove(s.id), flightDuration) })
}

const vFlight: ObjectDirective<HTMLElement, Shot> = {
  mounted(el, { value }) { fly(el, value) }
}
</script>

<template>
  <Teleport to="body">
    <div v-for="s in shots" :key="s.id" v-flight="s" :data-flight="s.destination" class="action-flight"
      aria-hidden="true" :style="{ '--glow':s.primary, '--shine':s.secondary }">
      <div class="flash" />
      <div class="trail">
        <svg viewBox="-160 -42 160 84" fill="none">
          <path d="M-160 25Q-80 0 0 0" :stroke="s.primary" opacity=".24" stroke-width="9" />
          <path d="M-160 25Q-80 0 0 0" stroke="#fff8de" stroke-width="2.2" />
          <path d="M-160 15Q-80 -12 0 0" :stroke="s.primary" stroke-width="1.6" />
          <path d="M-160 37Q-80 10 0 0" :stroke="s.glint" stroke-width="1.6" />
        </svg>
      </div>
      <div v-for="i in 5" :key="i" class="spark">
        <svg viewBox="-8 -8 16 16" :fill="i%2 ? s.secondary : '#fff'">
          <path :transform="`scale(${1 - i * .12})`" d="M0 -8Q1 -1 6 0Q1 1 0 8Q-1 1 -6 0Q-1 -1 0 -8" />
        </svg>
      </div>
      <div class="payload">
        <div class="spin">
          <svg class="symbol" viewBox="-18 -18 36 36" stroke="#271d32" stroke-width="1.7" :fill="s.primary">
            <g v-if="s.destination === 'offline'">
              <path d="M-8-11H8V12L0 7-8 12Z" />
              <path d="M-4-3 -1 0 4-5" fill="none" stroke="#fff" stroke-width="2.6" />
            </g>
            <g v-else-if="s.destination === 'library'">
              <path d="M0-5Q-6-10-14-8V8Q-6 6 0 11Q6 6 14 8V-8Q6-10 0-5Z" />
              <path d="M0-7Q-3-11-11-11V5Q-6 4 0 9Q6 4 11 5V-11Q3-11 0-7Z" fill="#fff4cf" />
              <path d="M0-6V9M-7-6 -4-5M4-5 7-6" />
            </g>
            <g v-else-if="s.destination === 'browse'">
              <circle r="13" />
              <circle r="10" fill="#19333c" />
              <g>
                <path fill="#ffe2a3" d="M6-7 3 3-6 7-3-3Z" stroke-width="1" />
                <path fill="#ff987d" d="M6-7 3 3-3-3Z" stroke-width="1" />
              </g>
            </g>
            <g v-else-if="s.destination === 'more'">
              <!-- Twin bells wobble as the hands race through a full day. -->
              <path d="M-8 9-11 13M8 9 11 13M0-10V-14M-3-14H3" stroke-width="2.4" />
              <path d="M-15-7Q-15-16-6-14ZM15-7Q15-16 6-14Z" :fill="s.secondary" />
              <circle cy="1" r="12" />
              <circle cy="1" r="9.5" fill="#fff6de" stroke-width="1.1" />
              <path class="minute" d="M0 1V-6" />
              <path class="hour" d="M0 1V-4" stroke="#b0445f" stroke-width="2.6" />
              <circle cy="1" r="1" />
            </g>
            <g v-else-if="s.destination === 'search'">
              <path d="M1 4 9 13Q14 14 13 9L4 1Z" fill="#fff6b2" />
              <circle cx="-3" cy="-3" r="10" />
              <path d="M-3-10Q-2-4 3-3Q-2-2-3 4Q-4-2-9-3Q-4-4-3-10" fill="#fff" stroke="none" />
            </g>
            <g v-else>
              <path d="M0-15 13-7V7L0 15-13 7V-7Z" />
              <path d="M2-10 -7 2H0L-2 10 7-2H0Z" fill="#fff" />
            </g>
          </svg>
        </div>
      </div>
      <div class="impact">
        <svg viewBox="-70 -70 140 140">
          <g v-for="i in 11" :key="i" :transform="`rotate(${i*360/11}) translate(0 ${i%2 ? 60 : 43})`">
            <path v-if="i%2" :fill="i%3 ? s.secondary : s.glint" d="M0 -8Q1 -1 6 0Q1 1 0 8Q-1 1 -6 0Q-1 -1 0 -8" />
            <path v-else d="M0-5V6" :stroke="s.primary" stroke-width="2" />
          </g>
        </svg>
      </div>
      <div v-if="s.destination === 'more'" class="dial">
        <svg viewBox="-34 -34 68 68" :stroke="s.secondary" stroke-width="2.5">
          <path v-for="hour in 12" :key="hour" :transform="`rotate(${hour * 30})`" :d="hour % 3 ? 'M0-24V-27' : 'M0-21V-30'" />
        </svg>
      </div>
      <div class="ring glow" /><div class="ring" :style="{ borderColor:s.glint }" />
    </div>
  </Teleport>
</template>

<style scoped>
.action-flight { position:fixed; inset:0; z-index:1200; pointer-events:none; overflow:hidden; contain:layout paint; }
.action-flight > div {
  position:absolute; opacity:0; width:var(--size); height:var(--size);
  left:calc(var(--size) / -2); top:calc(var(--size) / -2);
}
.action-flight svg { width:100%; height:100%; stroke-linecap:round; stroke-linejoin:round; }
.payload, .glow, .flash { background:radial-gradient(#fff7cdf5, color-mix(in srgb, var(--glow) 42%, transparent) 25%, transparent 70%); }
.flash { --size:68px; border:2px solid var(--shine); border-radius:50%; }
.trail svg { mask-image:linear-gradient(90deg, transparent, #000 33%); }
.action-flight > .trail { width:160px; height:84px; left:-160px; top:-42px; transform-origin:right center; }
.spark { --size:16px; }
.payload { --size:70px; display:grid; place-items:center; }
.spin { width:36px; height:36px; }
.minute, .hour { transform-origin:18px 19px; }
.impact { --size:140px; }
.dial { --size:68px; }
.ring { --size:90px; border:2px solid var(--glow); border-radius:50%; }
@media (prefers-reduced-motion:reduce) { .action-flight { display:none; } }
</style>
