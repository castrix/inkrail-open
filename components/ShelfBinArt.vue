<script setup lang="ts">
defineProps<{ filled: boolean, motion?: '' | 'drop' | 'lift', cloud?: boolean }>()
</script>

<template>
  <svg class="bin-art" :class="[{ filled, cloud }, motion]" viewBox="0 0 64 64" aria-hidden="true" focusable="false" fill="none">
    <ellipse cx="31" cy="58" rx="23" ry="3.6" fill="#110e1b" opacity=".4" />
    <g stroke="#242131" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
      <path v-if="!cloud" d="M12 25q18-7 39 0l-2 9-34 1Z" fill="#397d76" />
      <g class="books">
        <g transform="rotate(-17 26 28)">
          <rect x="17" y="10" width="17" height="23" rx="2.6" fill="#ff9f76" />
          <path d="M21 11v20" stroke="#b45954" stroke-width="1.5" />
          <path d="M24 15h6m-6 4h4" stroke="#ffebc9" />
        </g>
        <g transform="rotate(15 37 28)">
          <rect x="33" y="12" width="11" height="24" rx="2" fill="#b6a0e8" />
          <path d="M36 17h5m-5 4h5" stroke="#ffead1" stroke-width="1.6"/>
        </g>
      </g>
      <g v-if="cloud" class="cloud-puff">
        <path d="M19 52C1 52 2 29 15 28c2-12 15-16 24-9 4 2 6 6 7 10 16-2 18 23 1 23Z" fill="#89b5e1" />
        <path d="M11 44c-5-7 1-14 6-14 1-12 16-17 24-5 2 3 2 6 4 6 8-1 12 6 9 12-6 6-37 7-43 1Z" fill="#b9e2f8" stroke="none"/>
        <path d="M20 29q3-9 12-8m-21 17q0-3 3-4" stroke="#efffff" stroke-width="2.7"/>
        <path d="M22 36v2m14-2v2m-10 2q3 4 6 0" stroke="#43354d" stroke-width="2.4"/>
        <path d="M17 40h3m18 0h3" stroke="#f29890" stroke-width="3" />
        <circle cx="48.5" cy="46" r="10" fill="#ffa978" />
        <circle cx="48.5" cy="46" r="7" fill="#fff2cd" stroke="none" />
        <path d="M48.5 41v5l3.5 2" stroke="#644353" stroke-width="2.2" />
      </g>
      <g v-else>
      <path d="M13 26h37l-3 26q-.4 5-5 5H21q-5 0-5-5Z" fill="#6dc6b2" />
      <path d="M43 31h6l-3 21q0 4-5 4h-4c6-4 5-17 6-25" fill="#419886" stroke="none"/>
      <path d="m18 33 2 17" stroke="#baf3d9" stroke-width="2.4"/>
      <path d="m43 34-1.4 15m-17 3h12" stroke="#409585" stroke-width="1.6" />
      <rect x="22.5" y="34" width="17" height="13" rx="3.5" fill="#ffebc8" stroke="#2d464d" stroke-width="1.5" />
      <path d="M27 39v1.5m8-1.5v1.5m-6 1.5q2 3 4 0" stroke="#54374a" stroke-width="1.85" />
      <g class="lid">
        <path d="M24 22v-3.5q0-3 3-3h9q3 0 3 3V22" fill="#69b4a4"/>
        <path d="M27 21v-2.4h9V21" fill="#254449" stroke-width="1" />
        <rect x="10" y="21" width="43" height="8" rx="3.5" fill="#96dfc9"/>
        <path d="M15 24h24m4 0h4" stroke="#d9ffe7" stroke-width="1.8"/>
      </g>
      </g>
    </g>
    <path class="spark" fill="#ffcd83" d="M8 9q.7 6.3 6 7-5.3.7-6 7-.7-6.3-6-7 5.3-.7 6-7M56 32q.6 5.5 5 6-4.4.5-5 6-.6-5.5-5-6 4.4-.5 5-6"/>
  </svg>
</template>

<style scoped>
.bin-art { display:block; flex:none; width:46px; height:46px; overflow:visible; pointer-events:none; }
.books { opacity:0; transform-origin:31px 27px; }
.lid { transform-origin:50px 25px; }
.filled .books { opacity:1; }
.cloud.filled .books { transform:translate(1px,-5px); }
.cloud.filled .cloud-puff { transform:translateY(2px); }
.cloud .spark { transform:translateY(-5px); }
.filled .lid { transform:translate(5px,-5px) rotate(20deg); }
@media (prefers-reduced-motion:no-preference) {
  .bin-art .lid { animation:peek 3.6s ease-in-out 1.1s infinite; }
  .cloud-puff, .cloud .books { transition:transform .2s ease-out,opacity .2s ease; }
  .filled .lid { animation-name:peek-full; }
  .spark { animation:sparkle 1.65s ease-in-out infinite alternate; transform-origin:center; }
  .drop .books { animation:drop-in .52s cubic-bezier(.23,1,.32,1) both; }
  .lift .books { animation:fly-up .5s cubic-bezier(.23,1,.32,1); }
  .bin-art:is(.drop,.lift) .lid { animation:cover .52s ease-in-out, peek 3.6s ease-in-out 1.2s infinite; }
  .bin-art.filled:is(.drop,.lift) .lid { animation-name:cover,peek-full; }
}
@keyframes peek { 0%,80%,100% { transform:none; } 89% { transform:rotate(11deg); } 96% { transform:rotate(-2deg); } }
@keyframes peek-full { 0%,80%,100% { transform:translate(5px,-5px) rotate(20deg); } 90% { transform:translate(5px,-7px) rotate(27deg); } }
@keyframes cover { 25%,65% { transform:translate(5px,-5px) rotate(47deg); } }
@keyframes sparkle { from { opacity:.43; transform:scale(.94); } to { opacity:1; } }
@keyframes drop-in { 0% { opacity:0; transform:translate(-8px,-21px) rotate(-12deg); } 62% { opacity:1; transform:translateY(3px); } 100% { transform:none; } }
@keyframes fly-up { 0%,20% { opacity:1; transform:translateY(8px); } 100% { opacity:0; transform:translate(8px,-22px) rotate(20deg); } }
</style>
