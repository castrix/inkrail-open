<script setup lang="ts">
defineProps<{ scene: 'shelves' | 'rename' | 'move' | 'recycle' | 'bin' | 'cloud' | 'archive' }>()
</script>

<template>
  <svg class="shelf-art" :class="'scene-' + scene" viewBox="0 0 168 100" fill="none"
    xmlns="http://www.w3.org/2000/svg" focusable="false" aria-hidden="true">
    <ellipse cx="84" cy="89" rx="65" ry="5.5" fill="#0d0c16" opacity=".33" />
    <path d="M35 67C12 36 43 8 79 12c26 3 51-9 65 19 14 32-30 57-59 54Z" fill="#dca0cb" opacity=".09"/>
    <g fill="#ffcf95" class="glints">
      <path d="M29 22q1 9 8 10-7 1-8 10-1-9-8-10 7-1 8-10M141 55q1 6 6 7-5 1-6 7-1-6-6-7 5-1 6-7"/>
      <circle cx="130" cy="14" r="1.8"/><circle cx="37" cy="15" r="1.6"/><circle cx="14" cy="50" r="1.5"/>
    </g>
    <path d="M150 24q.5 6 5 7-4.5 1-5 7-.5-6-5-7 4.5-1 5-7" fill="#9ee1d0"/>
    <g stroke="#2e2538" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
      <g v-if="scene === 'shelves' || scene === 'rename'">
        <!-- Stitched spines, deckled pages and a ribbon bookmark. -->
        <path d="M38 71h86l-1 16H38c-10 0-10-16 0-16Z" fill="#9d8cca"/>
        <path d="M53 74h70q-3 5 0 10H53c-6 0-6-10 0-10Z" fill="#ffe6bf" stroke-width="1.7"/>
        <path d="M58 78h46m-24 3h37" stroke="#d7ab87" stroke-width="1.4"/>
        <path d="M40 75v8" stroke="#fdd49d"/>
        <path d="M41 56h76c10 0 10 16 0 16H41z" fill="#78bcae"/>
        <path d="M42 59h60c6 0 6 10 0 10H42q3-5 0-10Z" fill="#ffedd3" stroke-width="1.6"/>
        <path d="M48 65h41" stroke="#d7ab87" stroke-width="1.5"/>
        <path d="M84 63v16l5-3 5 3V63" fill="#f48667" stroke-width="1.6"/>
        <path d="M113 60v7m5-7v7" stroke="#ffdeb2" stroke-width="1.8"/>
      </g>
      <g v-else-if="scene === 'cloud'">
        <path d="M71 61q10-35 37-23 13 5 14 24" fill="#fff0d3"/>
        <g transform="rotate(12 115 49)">
          <rect x="94" y="19" width="15" height="41" rx="3" fill="#b19aea"/>
          <rect x="109" y="11" width="17" height="47" rx="3" fill="#f49876"/>
          <path d="M98 25h7m-7 5h7m8-12h9m-9 5h9m-8 13h7" stroke="#ffedc0"/>
          <path d="M110 12v32m-15-21v24" stroke="#42294f" opacity=".2"/>
        </g>
        <path d="M36 76c-19 0-22-25-3-28a19 19 0 0 1 23-14l32 8c13-10 30-4 33 9 22-2 26 25 9 29Z" fill="#9dbbe8"/>
      </g>
      <g v-else-if="scene === 'archive'">
        <path d="M35 50l10-15h73l12 15v29H35Z" fill="#735170"/>
        <g transform="rotate(13 109 37)">
          <rect x="95" y="9" width="32" height="44" rx="4" fill="#b79cee"/>
          <path d="M100 16h21m-21 5h21" stroke="#f8eaff" stroke-width="2"/>
        </g>
        <g transform="rotate(-8 103 42)">
          <rect x="80" y="22" width="46" height="38" rx="3.5" fill="#fff0d4"/>
          <path d="M85 27h36v24H85z" fill="#a4d9ed" stroke-width="1.4"/>
          <circle cx="111" cy="34" r="4" fill="#ffcd76" stroke="none"/>
          <path d="m85 45 10-10 9 10 6-5 11 8v3H85Z" fill="#6ab4a5" stroke-width="1.4"/>
        </g>
      </g>
      <g v-else>
        <path d="m41 50-16-8 10-13 20 8 57-1 18 13-15 33H45Z" fill="#a16e58"/>
        <path d="M37 50h91l-9-16H48Z" fill="#654355"/>
        <g v-if="scene === 'move' || scene === 'recycle'" class="packed-books">
          <path d="m87 52-1-34 15-1 2 35" fill="#a898e9"/>
          <path d="m103 54 4-41 14 2-4 41" fill="#8bd2bf"/>
          <path d="m90 23 7-.5M91 27l6-.5m13-7 7 .8m-8 4 7 .9" stroke="#fce4b2" stroke-width="2"/>
        </g>
      </g>
      <!-- The same little bookshop cat peeks over the edge of each scene. -->
      <g :transform="scene === 'shelves' || scene === 'rename' ? '' : 'translate(-3 -4)'">
        <g v-if="scene === 'shelves' || scene === 'rename'">
          <g class="tail">
            <path d="M97 54c28 10 41-14 30-25-9-9-20 4-10 10 4-3 5 8-17 4" fill="#f6b780"/>
            <path d="m118 33-5 1m15 5 4 1m-12 7 4 5" stroke="#c77a60" stroke-width="3"/>
          </g>
          <path d="M65 56c4-36 48-35 49 0Z" fill="#fff0d3"/>
          <path d="M87 33q20-8 25 16-18 3-25-16" fill="#ed9968" stroke="none"/>
        </g>
        <path d="M50 31Q48 21 51 12q2-3 14 8 8-2 15 1 11-11 13-8 3 6 0 20c10 23-15 27-24 26-26 0-30-14-19-28Z" fill="#fff0d3"/>
        <path d="M51 31q-2-10 1-18 1-1 13 9 6-2 10-1-3 11-11 12-8 1-18 9 1-7 5-11" fill="#f5aa71" stroke="none"/>
        <path d="M54 26v-8l7 6m24 0 6-6-1 9" fill="#f18f86" stroke="#b4675a" stroke-width="1.4"/>
        <path d="m67 21 1 5m-6-3 1 4" stroke="#c3755a" stroke-width="2"/>
        <g v-if="scene === 'shelves'">
          <path d="M53 39q4 5 8 0m16 0q4 5 8 0"/>
        </g>
        <g v-else class="cat-eyes" fill="#30263d" stroke="none">
          <ellipse cx="58" cy="39" rx="2.5" ry="3.6"/><ellipse cx="81" cy="39" rx="2.5" ry="3.6"/>
          <path d="M58 37h.4m22.6 0h.4" stroke="#fff" stroke-width="1.3"/>
        </g>
        <path d="M64 45q2 4 5-1 3 5 5 1" stroke-width="1.6"/>
        <path d="M67 42h4l-2 2Z" fill="#714059" stroke-width="1.2"/>
        <path d="M51 44h5m26 0h5" stroke="#f6a892" stroke-width="3"/>
        <path d="m48 41-9-2m9 6-10 2m52-6 9-2m-9 6 10 2" stroke-width="1.6"/>
      </g>
      <g v-if="scene === 'cloud'">
        <path d="M42 87c-20 0-25-30-2-32q13-10 26-2c7-3 14-4 24 0 10-15 32-9 34 4 24-3 25 30 3 30Z" fill="#83a4d9"/>
        <path d="M41 81c-15 0-22-21 1-25q10-10 24-1c9-4 16-3 25 0 11-16 30-7 32 4 20-2 21 21 3 22Z" fill="#b9e2f9" stroke="none"/>
        <path d="M30 69q0-8 10-9m52-2q3-7 11-7m-59 25h17m4 0h4" stroke="#f4ffff" stroke-width="3"/>
        <path d="M106 67h12" stroke="#8bbde2"/>
        <g class="cloud-clock">
          <circle cx="121" cy="70" r="20" fill="#ffab78"/>
          <circle cx="121" cy="70" r="15.4" fill="#ffefcb" stroke="#bc655f" stroke-width="1.7"/>
          <path d="M121 58v1m0 22v1m-12-12h1m22 0h1" stroke="#c77a60"/>
          <path d="M121 61v9l6 4" stroke-width="2.9"/>
          <circle cx="121" cy="70" r="1.5" fill="#4b3547"/>
        </g>
      </g>
      <g v-else-if="scene === 'archive'">
        <rect x="36" y="49" width="93" height="39" rx="6" fill="#d8795c"/>
        <path d="M37 53h72v34H43q-6 0-6-6Z" fill="#f8a572" stroke="none"/>
        <rect x="32" y="48" width="101" height="11" rx="3.5" fill="#ffd098"/>
        <path d="M114 50h15v7h-15z" fill="#ee9669" stroke="none"/>
        <rect x="55" y="65" width="34" height="15" rx="3" fill="#fff1d4" stroke-width="1.8"/>
        <path d="M64 72h16" stroke="#a26354"/>
        <circle cx="122" cy="73" r="17" fill="#98dec9"/>
        <path d="M122 64v12m-6-6 6 6 6-6m-13 11h14" stroke-width="2.8"/>
      </g>
      <g v-else-if="scene !== 'shelves' && scene !== 'rename'">
        <path d="M37 50h92l-5 37H42Z" fill="#db8962"/>
        <path d="M40 50h71l-4 37H43Z" fill="#efa573" stroke="none"/>
        <path d="M37 50h93l10 13h-28l-1-10-6 10H29Z" fill="#ffd09a"/>
        <rect x="60" y="68" width="29" height="13" rx="3" fill="#ffefd4" stroke-width="1.7"/>
        <path d="M66 74h16" stroke="#a86b5e" stroke-width="2"/>
        <path d="m116 77 3-4 3 4m-3-3v7" stroke="#673d49" stroke-width="1.8"/>
      </g>
      <g :transform="scene === 'shelves' || scene === 'rename' ? '' : 'translate(-3 -5)'">
        <path d="M48 58c-1-9 14-9 14 0s-14 9-14 0Zm31 0c-1-9 14-9 14 0s-14 9-14 0Z" fill="#fff0d3"/>
        <path d="M53 61v3m4-3v3m27-3v3m4-3v3" stroke="#c5876b" stroke-width="1.4"/>
      </g>
      <g v-if="scene === 'rename'" class="pen">
        <path d="m97 70 22-57q3-9 12-5 7 3 3 11l-23 57-15 11Z" fill="#ffb26e"/>
        <path d="m119 13 15 6-3 8-15-6Z" fill="#e08386"/>
        <path d="m97 70 14 6-15 11Z" fill="#ffebcb"/>
        <path d="m97 80 5 2-6 5Z" fill="#453857"/>
        <path d="m121 28-14 36" stroke="#ffe6b9" stroke-width="3"/>
      </g>
      <g v-if="scene === 'move'" class="arrow">
        <path d="M122 34q17 1 18-14l5 5 2-15-15 3 5 4q-2 10-15 10Z" fill="#9ee1d0" />
      </g>
    </g>
  </svg>
</template>

<style scoped>
.shelf-art { display:block; flex:none; overflow:visible; }
@media (prefers-reduced-motion: no-preference) {
  .glints, .cat-eyes, .tail, .pen { transform-box:fill-box; transform-origin:center; }
  .glints { animation:twinkle 2.8s ease-in-out infinite alternate; }
  .cat-eyes { animation:blink 4.6s ease-in-out infinite; }
  .tail { transform-origin:15% 90%; animation:curl 3.8s ease-in-out infinite; }
  .pen { transform-origin:5% 95%; animation:write .5s ease-in-out; }
  .packed-books { animation:pack .32s cubic-bezier(.23,1,.32,1); }
  .arrow { animation:lift .35s cubic-bezier(.23,1,.32,1); }
  .cloud-clock { transform-origin:121px 70px; animation:rock .44s ease-out; }
}
@keyframes rock { from { transform:rotate(-12deg); } 65% { transform:rotate(4deg); } }
@keyframes twinkle { from { opacity:.5; transform:scale(.94); } to { opacity:1; } }
@keyframes blink { 0%, 65%, 69%, 100% { transform:scaleY(1); } 67% { transform:scaleY(.12); } }
@keyframes curl { 0%, 70%, 100% { transform:rotate(0); } 83% { transform:rotate(-10deg); } }
@keyframes write { 25%, 75% { transform:rotate(-8deg); } 50% { transform:rotate(4deg); } }
@keyframes pack { from { opacity:.3; transform:translateY(-9px); } }
@keyframes lift { from { opacity:.3; transform:translate(-6px,6px); } }
</style>
