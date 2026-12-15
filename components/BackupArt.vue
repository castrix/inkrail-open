<script setup lang="ts">
defineProps<{ busy?: boolean, ready?: boolean }>()
</script>

<template>
  <svg viewBox="0 0 136 108" fill="none" aria-hidden="true" :class="{ busy }">
    <ellipse cx="70" cy="98" rx="48" ry="5" fill="#100d1b" opacity=".55" />
    <circle cx="85" cy="50" r="42" fill="#a795ff" opacity=".1" />
    <g stroke-linecap="round" stroke-linejoin="round" stroke="#37243c" stroke-width="2.4">
      <g class="float">
        <circle cx="90" cy="29" r="18" fill="#ffbb79"/>
        <circle cx="88" cy="26" r="14" fill="#ffe19d" stroke="none" />
        <path d="M41 65C17 67 14 36 37 34a25 25 0 0 1 48-4q16-3 21 12c18 0 20 23 1 23z" fill="#9986d1" />
        <path d="M40 58c-20 0-19-22-2-23a24 24 0 0 1 46-4q16-4 21 12c15-1 17 15 2 15z" stroke="none" fill="#dcd2ff"/>
        <path d="M44 34q6-15 21-13m27 15q6 1 8 6" stroke="#f8f3ff" stroke-width="4"/>
        <g v-if="ready">
          <circle cx="69" cy="49" r="14" fill="#83dcc5"/>
          <path d="m63 49 4 4 8-9" stroke-width="3.2"/>
        </g>
        <path v-else d="M69 34v22m-9-8 9 9 9-9" stroke="#6c52a0" stroke-width="4"/>
      </g>
      <path d="M18 70q28-7 51 6 20-12 49-6l-4 23q-26-3-45 5-23-9-47-5Z" fill="#ed815f"/>
      <path d="M22 67q22-7 47 6 18-13 45-6l-4 21q-27-3-41 6-17-9-43-6Z" fill="#ffbd89"/>
      <path d="M23 62q27-5 46 9 20-14 44-9l-4 21q-24-4-40 8-20-11-42-8Z" fill="#fff1cf"/>
      <path d="M69 71v20M32 68q17-1 30 7m-28 0q17 0 27 6m15-5q12-8 27-8" stroke="#cd896a" stroke-width="2"/>
      <path d="M86 67q6-4 12-4l-2 20-5-4-6 5Z" fill="#78ccbf" stroke-width="2"/>
    </g>
    <path class="glint" fill="#ffdc91" d="M17 14q1 9 8 10-7 1-8 10-1-9-8-10 7-1 8-10m104 7q1 7 6 8-5 1-6 8-1-7-6-8 5-1 6-8"/>
    <path fill="#91e4d2" d="M9 46q1 6 6 7-5 1-6 7-1-6-6-7 5-1 6-7m114 27q1 7 6 7-5 1-6 8-1-7-6-8 5 0 6-7"/>
  </svg>
</template>

<style scoped>
@media (prefers-reduced-motion:no-preference) {
  .float { animation:drift 4s ease-in-out infinite; }
  .busy .float { animation-duration:1.3s; }
  .glint { animation:twinkle 2.4s ease-in-out infinite; }
  @keyframes drift { 50% { transform:translateY(-4px); } }
  @keyframes twinkle { 50% { opacity:.35; } }
}
</style>
