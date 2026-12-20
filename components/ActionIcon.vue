<script setup lang="ts">
import { vIdleHint } from '~/utils/actionHints'

const paths = {
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 6.5V12l3.5 2',
  cloud: 'M8 18H6a5 5 0 1 1 .3-10A6.5 6.5 0 0 1 19 9.5a4.3 4.3 0 0 1-1 8.5h-2M12 11v10m-3-3 3 3 3-3',
  pin: 'M7 3h10M8 3v7l-3 3v1h14v-1l-3-3V3M12 14v7',
  language: 'M2 5h12M8 2v3M4 8c1 3 3 5 7 7M12 5c0 4-4 9-9 11M12 21l5-12 5 12M14 17h6',
  settings: 'M9 3l.5-1h5l.5 2 2.1 1.1 2-.5 2.4 4.2L20 10v4l1.5 1.3-2.4 4.1-2-.5L15 20l-.5 2h-5L9 20l-2.1-1.1-2 .5-2.4-4.1L4 14v-4L2.5 8.8l2.4-4.2 2 .5L9 4z M15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0',
  info: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v6M12 7v.5',
  browse: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M16 8l-2.5 5.5L8 16l2.5-5.5z',
  workspace: 'M3 5h18v14H3z M3 10h18 M9 10v9',
  more: 'M6 12a1 1 0 1 1-2 0 1 1 0 1 1 2 0',
  browser: 'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z M2 9h20M6 6.5h.1M9 6.5h.1',
  fullscreen: 'M3 9V4a1 1 0 0 1 1-1h5 M15 3h5a1 1 0 0 1 1 1v5 M21 15v5a1 1 0 0 1-1 1h-5 M9 21H4a1 1 0 0 1-1-1v-5',
  external: 'M14 4h6v6M10 14 20 4 M9 5H5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-4',
  audio: 'M9 17V6l11-3v12M9 10l11-3 M9 17a3 3 0 1 1-6 0 3 3 0 0 1 6 0 M20 15a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  qr: 'M3 3h6v6H3z M15 3h6v6h-6z M3 15h6v6H3z M13 13h4v4h-4z M21 13v4 M13 21h3 M20 20h1v1h-1z',
  play: 'M6 4v16l14-8z',
  stop: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M8.5 8.5l7 7m0-7-7 7',
  folder: 'M3 5h7l2 2h9v12H3z',
  cloudCheck: 'M7 18H6a5 5 0 0 1 0-10 6 6 0 0 1 11.5 1 4.5 4.5 0 0 1 .5 9h-1m-8-3 2 2 4-4',
  device: 'M3 4h18v12H3zM8 20h8m-4-4v4',
  extension: 'M4 4h6a2 2 0 1 1 4 0h6v6a2 2 0 1 0 0 4v6h-6a2 2 0 1 0-4 0H4v-6a2 2 0 1 1 0-4z',
  lock: 'M5 10h14v11H5z M8 10V7a4 4 0 1 1 8 0v3 M12 15v2',
  key: 'M14 14a6 6 0 1 0-4-4l-7 7v4h4v-3h3v-2z M16 8h.01',
  speed: 'M3 18a10 10 0 1 1 18 0H3z M12 15l5-6',
  bookmark: 'M6 3h12v18l-6-4-6 4z',
  library: 'M4 4h4v16H4z M10 4h3v16h-3z M15 6l3-1 4 14-3 1z',
  down: 'm6 9 6 6 6-6',
  plus: 'M12 5v14 M5 12h14',
  waiting: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0 M12 6v6l4 2',
  download: 'M12 3v12 m-5-5 5 5 5-5',
  book: 'M12 6c-3-2-6-2-9-1v14c3-1 6-1 9 1 3-2 6-2 9-1V5c-3-1-6-1-9 1v14',
  sort: 'M3 6h16 M3 12h11 M3 18h6',
  check: 'm4 12 5 5L20 6',
  copy: 'M9 9h12v12H9z M5 15H3V3h12v2',
  first: 'M5 5v14 M18 5l-7 7 7 7',
  last: 'M19 5v14 M6 5l7 7-7 7',
  back: 'm15 5-7 7 7 7',
  next: 'm9 5 7 7-7 7',
  filter: 'M3 7h9m4 0h5 M14 4v6',
  clear: 'm6 6 12 12 M18 6 6 18',
  retry: 'M3 10a9 9 0 1 1 1 7 M3 4v6h6',
  grid: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  list: 'M3 6h2m3 0h13 M3 12h2m3 0h13 M3 18h2m3 0h13',
  remove: 'M3 6h18 M9 6V3h6v3 M6 6l1 15h10l1-15',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0z m-2 5 6 6',
  sparkle: 'M10 4q1 9 8 9-7 0-8 9-1-9-8-9 7 0 8-9zM19 2v6m-3-3h6',
  repair: 'M14 5a5 5 0 0 0-1 5L4 19a1.5 1.5 0 0 0 2 2l9-9a5 5 0 0 0 6-6l-3 3-3-3 3-3a5 5 0 0 0-4 2z',
  rename: 'M4 15.5 15.7 3.8a2.5 2.5 0 0 1 3.5 3.5L7.5 19 3 20z M13.5 6l3.5 3.5',
  trash: 'M4 6h16 M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2',
  restore: 'M3.5 5v5h5 M4 10a8 8 0 1 1 .5 6',
  calendar: 'M4 5h16v16H4z M4 10h16 M8 3v5 M16 3v5',
} as const
defineProps<{ name: keyof typeof paths; hint?: boolean }>()
</script>

<template>
  <svg v-idle-hint="hint ? name : undefined" aria-hidden="true" focusable="false" viewBox="0 0 24 24" class="inline-block h-[1em] w-[1em] shrink-0 align-[-.1em]" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
    <path :d="paths[name]">
      <template v-if="hint">
        <!-- The arrow dips into the stationary tray, then settles. -->
        <animateTransform v-if="name === 'download'" attributeName="transform" type="translate" begin="indefinite"
          dur="560ms" values="0 0;0 -1;0 3;0 -.4;0 1;0 0" keyTimes="0;.14;.4;.66;.82;1"
          calcMode="spline" keySplines=".25 0 .4 1;.46 0 .64 1;.2 .74 .3 1;.4 0 .6 1;.3 0 .3 1" />
        <animate v-else-if="name === 'plus'" attributeName="d" begin="indefinite" dur="360ms"
          values="M12 5v14 M5 12h14;M12 3v18 M3 12h18;M12 5v14 M5 12h14"
          calcMode="spline" keySplines=".2 .75 .35 1;.4 0 .35 1" />
        <animateTransform v-else-if="name === 'down' || name === 'bookmark'" attributeName="transform" type="translate"
          begin="indefinite" dur="360ms" values="0 0;0 2.5;0 0" calcMode="spline" keySplines=".2 .75 .35 1;.4 0 .35 1" />
        <animateTransform v-else-if="name === 'pin'" attributeName="transform" type="rotate"
          begin="indefinite" dur="420ms" values="0 12 21;12 12 21;0 12 21" calcMode="spline" keySplines=".2 .75 .35 1;.4 0 .35 1" />
        <animateTransform v-else-if="name === 'language'" attributeName="transform" type="rotate"
          begin="indefinite" dur="420ms" values="0 12 12;-11 12 12;0 12 12" calcMode="spline" keySplines=".2 .75 .35 1;.4 0 .35 1" />
        <animate v-else-if="name === 'filter'" attributeName="d" begin="indefinite" dur="440ms"
          values="M3 7h9m4 0h5 M14 4v6;M3 7h5m4 0h9 M10 4v6;M3 7h9m4 0h5 M14 4v6"
          calcMode="spline" keySplines=".2 .75 .35 1;.4 0 .35 1" />
        <animateTransform v-else-if="name === 'rename'" attributeName="transform" type="translate" begin="indefinite"
          dur="430ms" values="0 0;2 -2;1 0;3 -1;0 0" />
        <animateTransform v-else-if="name === 'trash'" attributeName="transform" type="rotate" begin="indefinite"
          dur="410ms" values="0 5 6;-13 5 6;3 5 6;0 5 6" calcMode="spline" keySplines=".2 .75 .35 1;.4 0 .35 1;.2 .75 .35 1" />
        <animateTransform v-else-if="name === 'restore'" attributeName="transform" type="rotate" begin="indefinite"
          dur="460ms" values="0 12 12;26 12 12;-13 12 12;0 12 12" calcMode="spline" keySplines=".2 .75 .35 1;.4 0 .35 1;.2 .75 .35 1" />
        <animateTransform v-else-if="name === 'more'" attributeName="transform" type="translate" begin="indefinite"
          dur="420ms" values="0 0;0 -2.5;0 0;0 0" keyTimes="0;.33;.66;1" />
      </template>
    </path>
    <path v-if="name === 'trash'" d="m6 9 .7 10a2 2 0 0 0 2 2h6.6a2 2 0 0 0 2-2L18 9 M10 10v7 M14 10v7" />
    <path v-else-if="name === 'rename'" d="M12 20h9" />
    <path v-else-if="name === 'download'" d="M4 16v5h16v-5" />
    <path v-else-if="name === 'filter'" d="M3 17h3m4 0h11 M8 14v6">
      <animate v-if="hint" attributeName="d" begin="indefinite" dur="440ms"
        values="M3 17h3m4 0h11 M8 14v6;M3 17h7m4 0h7 M12 14v6;M3 17h3m4 0h11 M8 14v6"
        calcMode="spline" keySplines=".2 .75 .35 1;.4 0 .35 1" />
    </path>
    <template v-else-if="name === 'more'">
      <path d="M13 12a1 1 0 1 1-2 0 1 1 0 1 1 2 0">
        <animateTransform v-if="hint" attributeName="transform" type="translate" begin="indefinite"
          dur="420ms" values="0 0;0 0;0 -2.5;0 0;0 0" keyTimes="0;.17;.5;.83;1" />
      </path>
      <path d="M20 12a1 1 0 1 1-2 0 1 1 0 1 1 2 0">
        <animateTransform v-if="hint" attributeName="transform" type="translate" begin="indefinite"
          dur="420ms" values="0 0;0 0;0 -2.5;0 0" keyTimes="0;.34;.67;1" />
      </path>
    </template>
    <circle v-if="hint" pointer-events="none" cx="12" cy="12" r="6" stroke-width="1.25" opacity="0">
      <animate attributeName="r" begin="indefinite" dur="400ms" values="6;13" calcMode="spline" keySplines=".2 .7 .35 1" />
      <animate attributeName="opacity" begin="indefinite" dur="400ms" values="0;.6;0" keyTimes="0;.35;1" />
    </circle>
  </svg>
</template>

<style scoped>
svg[data-hint] { overflow:visible; }
</style>
