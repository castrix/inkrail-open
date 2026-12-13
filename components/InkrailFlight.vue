<script setup lang="ts">
import { useId } from 'vue'

// The header mounts a fresh, short-lived SVG for each replay. All coordinates
// below are local to the pen tip, with the bookmark at (distance, 0).
const { x, y, scale, distance: end, word } = defineProps<{
  x: number, y: number, scale: number, distance: number, word: number
}>()
const gradient = 'ink-' + useId()
const gap = end - word
const mid = word + gap * .47
const r = Math.min(14, gap * .17)
const stroke = `M0 -5.7 C9 -3 -5 13 10 13
  C${word * .4} 16 ${word * .7} 10 ${word} 12
  C${word + gap * .2} 15 ${mid - r * 1.25} 18 ${mid} 10
  C${mid + r * 2} -4 ${mid + r * .66} -20 ${mid} -7
  C${mid - r * .66} -20 ${mid - r * 2} -4 ${mid} 10
  C${mid + r} 18 ${end - gap * .18} -14 ${end} 0`
const home = `M${end} 0 C${end - gap * .2} -19 ${mid + r} 17 ${mid} 5
  S${word + 18} -14 ${word - 4} -14 Q${word * .3} -18 0 -5.7`
const star = 'M0 -5Q.6 -.6 4.2 0Q.6 .6 0 5Q-.6 .6 -4.2 0Q-.6 -.6 0 -5'
const palette = ['#ffc198', '#adffec', '#ffeaab', '#e5b4ff']
// Lagging strokes follow the same curve as the comet, even around the
// tight turn in the heart. Cap their physical length on wide displays.
const trails = [3, 5.5, 8].map(percent => Math.min(percent, percent * 320 / end))
const glints = Math.min(16, Math.ceil(gap / 28))
const bursts = [
  { x:0, y:-5.7, delay:.38, size:.72 },
  { x:mid, y:0, delay:1.18, size:.84 },
  { x:end, y:0, delay:1.61, size:1 },
  { x:0, y:-5.7, delay:2.69, size:.82 }
]
</script>

<template>
  <svg class="ink-flight" aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient :id="gradient" gradientUnits="userSpaceOnUse" x1="0" :x2="end">
        <stop stop-color="#ff996f" />
        <stop offset=".27" stop-color="#ffe2a3" />
        <stop offset=".57" stop-color="#ff92b6" />
        <stop offset=".72" stop-color="#cca6ff" />
        <stop offset="1" stop-color="#88ffdc" />
      </linearGradient>
    </defs>
    <g :transform="`translate(${x} ${y}) scale(${scale})`">
      <!-- A luminous ribbon, a crisp core, and the nib's trailing hairline. -->
      <g fill="none" stroke-linecap="round" :stroke="`url(#${gradient})`">
        <path v-for="(width, i) in [5, 1.6, .65]" :key="i" :d="stroke" pathLength="100"
          :stroke-width="width" :opacity="[.14, 1, .62][i]" :transform="i === 2 ? 'translate(0 3)' : undefined"
          stroke-dasharray="100 101" stroke-dashoffset="100">
          <animate attributeName="stroke-dashoffset" :begin="i === 2 ? '.51s' : '.43s'" dur="1.98s"
            values="100;0;0;-101" keyTimes="0;.606;.67;1" fill="freeze" />
        </path>
      </g>
      <g stroke="#fff4c7" fill="none" opacity="0" stroke-linecap="round">
        <animate attributeName="opacity" values="0;.88;.88;0" keyTimes="0;.07;.92;1" begin=".43s" dur="1.3s" />
        <path v-for="(tail, i) in trails" :key="i" :d="stroke" :stroke-width="[3.8, 2.6, 1.1][i]"
          pathLength="100" :stroke-dasharray="tail + ' 105'" :stroke-dashoffset="tail">
          <animate attributeName="stroke-dashoffset" :from="tail" to="-100" begin=".43s" :dur="(100 + tail) * 12 + 'ms'" fill="freeze" />
        </path>
      </g>
      <g class="ink-comet" opacity="0">
        <animateMotion :path="stroke" begin=".43s" dur="1.2s" rotate="auto" fill="freeze" />
        <animate attributeName="opacity" values="0;1;1;0" keyTimes="0;.05;.95;1" begin=".42s" dur="1.24s" />
        <circle r="5.5" fill="#ffd288" opacity=".32" />
        <path :d="star" fill="white" transform="scale(1.3)" />
      </g>
      <!-- A shower of little stars unfurls from the signature on both sides. -->
      <g v-for="i in glints" :key="i" :transform="`translate(${word + gap * (i - .5) / glints} ${[3,-7,8,-12,10,-3][i % 6]})`">
        <path class="glint" :d="star" :fill="palette[i % 4]" :style="{animationDelay:(.94 + .64 * i / glints) + 's'}" />
      </g>
      <g v-for="burst in bursts" :key="burst.delay" :transform="`translate(${burst.x} ${burst.y}) scale(${burst.size})`">
        <circle class="halo" r="19" stroke="#ffeabc" stroke-width="1" fill="none" :style="{animationDelay:burst.delay + 's'}" />
        <g v-for="i in 8" :key="i" :transform="`rotate(${i * 45 + 14})`">
          <path class="spark" :d="star" :fill="palette[i % 4]" :style="{animationDelay:burst.delay + (i % 3) * .045 + 's'}" />
        </g>
      </g>
      <!-- The bookmark folds into a paper plane and flies back to the pen. -->
      <path :d="home" pathLength="100" stroke-dasharray="10 105" stroke-dashoffset="10" fill="none" stroke="#aae5ff" opacity="0">
        <animate attributeName="stroke-dashoffset" from="10" to="-100" begin="1.89s" dur=".913s" />
        <animate attributeName="opacity" values="0;.7;.7;0" keyTimes="0;.1;.8;1" begin="1.89s" dur=".93s" />
      </path>
      <g class="ink-plane" opacity="0">
        <animateMotion :path="home" begin="1.89s" dur=".83s" rotate="auto-reverse" fill="freeze" />
        <animate attributeName="opacity" values="0;1;1;0" keyTimes="0;.08;.91;1" begin="1.88s" dur=".88s" />
        <g>
          <animateTransform attributeName="transform" type="scale" values=".1;1.15;1;1 .12;1 -1;1 .12;.8;.1" keyTimes="0;.17;.3;.385;.47;.555;.78;1" begin="1.88s" dur=".88s" />
          <path d="M-11 0L10 -7L6 0L10 7Z" fill="#c6beff" />
          <path d="M-11 0L10 -7L6 0Z" fill="#eaffff" />
          <path d="M-11 0L4 -1L6 3Z" fill="#9287de" />
        </g>
      </g>
    </g>
  </svg>
</template>

<style scoped>
.ink-flight { position:absolute; inset:0; width:100%; height:100%; overflow:hidden; pointer-events:none; }
.spark, .halo, .glint { opacity:0; transform-origin:0 0; animation:scatter .56s cubic-bezier(.22,.7,.3,1) both; }
.halo { animation-name:ring; animation-duration:.44s; }
.glint { animation-name:twirl; animation-duration:.73s; }
@keyframes twirl {
  0% { transform:scale(0); opacity:0; }
  28% { transform:translateY(-2px) scale(.7) rotate(75deg); opacity:.93; }
  100% { transform:translateY(-6px) scale(0) rotate(150deg); opacity:0; }
}
@keyframes ring {
  from { transform:scale(.2); opacity:0; }
  14% { opacity:1; }
  to { transform:scale(1.16); opacity:0; }
}
@keyframes scatter {
  0% { transform:translateX(4px) scale(.2); opacity:0; }
  25% { transform:translateX(13px) scale(.83); opacity:1; }
  100% { transform:translateX(24px) scale(.08) rotate(75deg); opacity:0; }
}
@media (prefers-reduced-motion:reduce) { .ink-flight { display:none; } }
</style>
