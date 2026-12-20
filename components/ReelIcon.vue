<script setup lang="ts">
const strokes = {
  deleteDownload: 'M3 5.5h18 M8.5 5.5V4a1.5 1.5 0 0 1 1.5-1.5h4A1.5 1.5 0 0 1 15.5 4v1.5 M5 8.5l.9 11a2 2 0 0 0 2 1.8h8.2a2 2 0 0 0 2-1.8l.9-11 M12 9v8m-3.4-3.4L12 17l3.4-3.4',
  rotate: 'M7 3h10v18H7z M2 10a7 7 0 0 1 3-6 M1 4h4v4 M22 14a7 7 0 0 1-3 6 M23 20h-4v-4 M11 18h2',
  block: 'M14 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M2 21v-1a7 7 0 0 1 8-7 M22 16.5a5 5 0 1 1-10 0 5 5 0 1 1 10 0 M13.5 13l7 7',
  unblock: 'M14 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M2 21v-1a7 7 0 0 1 8-7 M13 17l3 3 6-7',
  grid: 'M3 3h18v18H3z M9 3v18 M15 3v18 M3 9h18 M3 15h18',
  reels: 'M6 3h12a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3Z M3 9h18 M8 3l3 6m3-6 3 6 M10 12l5 3-5 3Z',
  muted: 'M3 9h4l5-4v14l-5-4H3z M16 10l5 5m0-5-5 5',
  sound: 'M3 9h4l5-4v14l-5-4H3z M16 9q2.5 3 0 6 M19 6q5 6 0 12',
  fit: 'M3 5h6v5M3 10h6 M21 5h-6v5h6 M3 19h6v-5H3 M21 19h-6v-5h6',
  fill: 'M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6 M4 4l5 5m11-5-5 5M4 20l5-5m11 5-5-5',
  exit: 'M9 3v6H3m12-6v6h6M9 21v-6H3m12 6v-6h6',
  heart: 'M12 20S3 14.5 3 8.5a5 5 0 0 1 9-3 5 5 0 0 1 9 3c0 6-9 11.5-9 11.5Z',
  eye: 'M1.5 12S5 5 12 5s10.5 7 10.5 7S19 19 12 19 1.5 12 1.5 12Zm14 0a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0Z',
  stack: 'M4 7h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2ZM6 3h12 M10 11l5 3-5 3Z',
  check: 'M4 12.5 9.5 18 20 6',
  tag: 'M10 3 6 21M18 3l-4 18M4 9h17M3 15h17',
  at: 'M16 8v6c0 4 6 2 6-2A10 10 0 1 0 17 21 M16 12a4 4 0 1 0-8 0 4 4 0 0 0 8 0',
  up: 'm6 15 6-6 6 6',
  down: 'm6 9 6 6 6-6'
}
const solids = {
  play: 'M6 4a1 1 0 0 1 1.6-.8l13 8a1 1 0 0 1 0 1.6l-13 8A1 1 0 0 1 6 20Z',
  pause: 'M5 4h5v16H5zM14 4h5v16h-5z',
  saved: 'M5 3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v19l-7-4.8L5 22Z'
}
const props = defineProps<{ name: keyof typeof strokes | keyof typeof solids | 'videoGrid' }>()
const stroke = computed(() => strokes[props.name as keyof typeof strokes])
</script>
<template>
  <svg viewBox="0 0 24 24" aria-hidden="true" stroke-linecap="round" stroke-linejoin="round">
    <g v-if="name === 'videoGrid'" fill="currentColor">
      <rect x="2" y="2" width="7" height="7" rx="1.5" />
      <rect x="11.5" y="2" width="7" height="7" rx="1.5" />
      <rect x="2" y="11.5" width="7" height="7" rx="1.5" />
      <path fill-rule="evenodd" d="M10.25 16.5a6.25 6.25 0 1 1 12.5 0 6.25 6.25 0 1 1-12.5 0Z M14.75 13.3v6.4l5-3.2Z" />
    </g>
    <path v-else-if="stroke" :d="stroke" fill="none" stroke="currentColor" stroke-width="1.9" />
    <path v-else :d="solids[name as keyof typeof solids]" fill="currentColor" />
  </svg>
</template>
