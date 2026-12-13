<script setup lang="ts">
defineProps<{ kind: 'move' | 'delete', active: boolean }>()
</script>

<template>
  <svg class="choice-art" :class="{ active }" viewBox="0 0 44 44" fill="none" stroke-linecap="round" stroke-linejoin="round" focusable="false" aria-hidden="true">
    <template v-if="kind === 'move'">
      <g class="star">
        <path d="m20 7 5 10 11 1.6c1.5.3 2.1 2 .9 3.1l-8.1 7.6 1.9 9.4c.2 1.5-1.2 2.4-2.6 1.7l-9.7-5-9.3 5c-1.4.7-2.8-.3-2.5-1.8l1.9-10L2 21.2c-1-1.2-.6-2.9 1-3l10-1.5 4.1-9.6c.6-1.4 2.3-1.4 2.9-.1Z" fill="#4a836f" stroke="#242432" stroke-width="1.4"/>
        <path d="m21 4.5 5.1 10.4 11.1 1.8c1.5.2 2 1.8.9 2.9l-8 7.7 1.8 9.3c.3 1.6-1.2 2.5-2.5 1.8l-9.7-5.1-9.3 5c-1.4.8-2.9-.2-2.6-1.8l1.9-10-6.6-7.3c-1-1.1-.6-2.8 1-3l10-1.6 4.1-10c.5-1.4 2.1-1.4 2.8-.1Z" fill="#ffcf78" stroke="#ffe6a9" stroke-width="1.7"/>
        <path d="m10 26-3-4q9 4 14 3 8 0 16-7l-8 9 2 10-11-5-11 5Z" fill="#f1a65c"/>
        <path d="m17 15 2.4-6M8 19l4-.6" stroke="#fff7cf" stroke-width="2.2"/>
        <path d="M15 21v2m9-2v2m-6 2q1.5 2.4 3 0" stroke="#543044" stroke-width="1.95"/>
      </g>
      <path class="spark" d="M35 1q.5 5.9 6 6.5Q35.5 8 35 14q-.4-6-6-6.5Q34.6 7 35 1M41 27q.3 3.8 3 4-2.7.4-3 4-.4-3.6-3-4 2.6-.2 3-4" fill="#a6edd5"/>
    </template>
    <g v-else>
      <g class="warning">
        <path d="M19 9q3-5 6 0l16 27q1 4-4 4H7q-5 0-4-4Z" fill="#aa4e56" stroke="#2d2230" stroke-width="1.5"/>
        <path d="M19 6.5q3-5 6 0l15.7 26.9q1.7 3.9-3.2 3.9h-31q-5 0-3.2-3.9Z" fill="#ff9c86" stroke="#ffd2ae" stroke-width="1.6"/>
        <path d="M5 35q20-5 25-17l9 17Z" fill="#f57c70"/>
        <path d="m11 26 6-10" stroke="#ffe9c4" stroke-width="2.3"/>
        <path d="M22 15v9" stroke="#612f42" stroke-width="4"/>
        <circle cx="22" cy="30" r="2.1" fill="#612f42"/>
      </g>
      <path class="spark" d="m32 9 3-5m1 11 5-2M11 10 7 6" stroke="#ffbf99" stroke-width="2.3"/>
    </g>
  </svg>
</template>

<style scoped>
.choice-art { width:33px; height:33px; flex:none; overflow:visible; opacity:.64; }
.choice-art.active { opacity:1; }
@media (prefers-reduced-motion:no-preference) {
  .choice-art { transition:opacity .18s ease; }
  .active :is(.star,.warning,.spark) { transform-origin:center; transform-box:fill-box; }
  .active .star { animation:star-pop .43s cubic-bezier(.23,1,.32,1); }
  .active .warning { animation:alert-tip .42s cubic-bezier(.23,1,.32,1); }
  .active .spark { animation:glimmer 1.65s ease-in-out infinite alternate; }
}
@keyframes star-pop { 0% { transform:scale(.82) rotate(-24deg); } 52% { transform:scale(1.12) rotate(8deg); } }
@keyframes alert-tip { 0%,65% { transform:rotate(-7deg); } 35% { transform:rotate(8deg); } }
@keyframes glimmer { from { opacity:.5; transform:scale(.9); } to { opacity:1; } }
</style>
