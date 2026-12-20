<script setup lang="ts">
import type { ProviderId } from '~/shared/utils/ai-agents'
defineProps<{ provider: ProviderId }>()
const uid = 'agent-' + useId().replace(/[^a-z0-9-]/ig,'')
</script>

<template>
  <svg class="agent-mark" :class="provider" aria-hidden="true" viewBox="0 0 48 48" width="42" height="42" fill="none">
    <defs>
      <linearGradient :id="uid" x1="0" y1="0" x2=".86" y2="1">
        <stop offset="0" stop-color="currentColor" stop-opacity=".2"/><stop offset="1" stop-color="currentColor" stop-opacity=".04"/>
      </linearGradient>
    </defs>
    <rect x="1" y="1" width="46" height="46" rx="14" :fill="'url(#'+uid+')'" stroke="currentColor" stroke-opacity=".2"/>
    <g v-if="provider==='codex'">
      <linearGradient :id="uid+'c'" x1="0" x2=".4" y2="1">
        <stop stop-color="#a4efff"/><stop offset=".5" stop-color="#52aeff"/><stop offset="1" stop-color="#5071ff"/>
      </linearGradient>
      <path :fill="'url(#'+uid+'c)'" d="M16 36.8a9.4 9.4 0 0 1-5-17.35A12 12 0 0 1 33.8 17 10 10 0 0 1 32 36.8Z"/>
      <path d="m17 20.5 5 4.5-5 4.5m8.3-.1h6.1" stroke="#0b2650" stroke-width="3.1" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M16 17a8 8 0 0 1 9-4" stroke="white" stroke-opacity=".72" stroke-width="1.5" stroke-linecap="round"/>
    </g>
    <g v-else-if="provider==='gemini'">
      <linearGradient :id="uid+'g'" x1=".9" y1=".24" x2=".08" y2=".68">
        <stop stop-color="#67aaff"/><stop offset=".45" stop-color="#508aff"/><stop offset=".73" stop-color="#69ddaf"/><stop offset="1" stop-color="#ffe07e"/>
      </linearGradient>
      <path :fill="'url(#'+uid+'g)'" d="M24 5C26.5 17 31 21.5 43 24 31 26.5 26.5 31 24 43 21.5 31 17 26.5 5 24 17 21.5 21.5 17 24 5Z"/>
      <path d="M24 5C21.5 17 17 21.5 5 24c10-1 16-4 21.1-11.6Z" fill="#ff8878"/>
      <path d="M34.5 29.8q.8 4.5 5.2 5.2-4.4.8-5.2 5.2-.8-4.4-5.2-5.2 4.4-.7 5.2-5.2" fill="#bbd9ff"/>
    </g>
    <g v-else-if="provider==='openrouter'">
      <path d="M7 24h6.5C22 24 21 13 30 13h5" stroke="#dfd3ff" stroke-width="4.6"/>
      <path d="M7 24h6.5C22 24 21 35 30 35h5" stroke="#b6a0ff" stroke-width="4.6"/>
      <path d="m30.5 6.2 10.8 6.9-10.8 6.8Z" fill="#dfd3ff"/>
      <path d="m30.5 28.1 10.8 6.9-10.8 6.8Z" fill="#b6a0ff"/>
      <path d="M7 21.7h6v4.6H7z" fill="#ecdefe"/>
    </g>
    <g v-else>
      <path fill="#b5acb4" d="M10 10h28v30H10z"/>
      <path fill="#fff3e9" fill-rule="evenodd" d="M10 8h28v29H10zM17 14v17h14V14z"/>
      <path fill="#201f2a" d="M17 14h14v17H17z"/>
      <path fill="#ac9e9d" d="M17 22h14v9H17z"/>
      <path fill="#ffbd94" d="M19 27h6v2h-6z"/>
    </g>
  </svg>
</template>

<style scoped>
.agent-mark { display:block; flex:none; color:#76c6ff; }
.gemini { color:#9fbcff; }
.openrouter { color:#bf9afe; }
.opencode { color:#ffcdab; }
</style>
