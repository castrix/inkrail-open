<script setup lang="ts">
defineProps<{ step?: number }>()
</script>

<template>
  <svg class="journey" viewBox="0 0 360 84" width="360" height="84" preserveAspectRatio="xMidYMid slice" fill="none" aria-hidden="true">
    <defs>
      <linearGradient :id="step ? 'rail-sky' : 'rail-night'" x2="0" y2="1">
        <stop stop-color="#292440"/><stop offset=".64" stop-color="#805075"/><stop offset="1" stop-color="#ffa777"/>
      </linearGradient>
    </defs>
    <path :fill="step ? 'url(#rail-sky)' : 'url(#rail-night)'" d="M0 0H360V84H0z"/>
    <circle fill="#ffb584" opacity=".17" cx="273" cy="39" r="33"/>
    <circle fill="#ffcf98" cx="273" cy="39" r="21"/>
    <g fill="#ffe0b1">
      <path v-for="(p,i) in ['34 23','104 13','191 31','230 10','320 16']" :key="p" :transform="'translate('+p+') scale('+(i%2?'.55':'.88')+')'" d="M0-5 1-1 5 0 1 1 0 5-1 1-5 0-1-1Z"/>
      <circle v-for="i in 16" :key="i" :cx="(i*83)%355" :cy="(i*13)%34+4" r=".8"/>
    </g>
    <path d="M0 41 42 27 93 54 152 32 189 51 207 42 243 51 283 37 321 49 360 34V84H0Z" fill="#664565"/>
    <path d="m0 36 69 22 53-13 83 15 36-6 24 6 95-29v53H0Z" fill="#3c3556"/>
    <path d="M0 57 26 45 53 56 72 58 103 69 144 60 198 69 242 64 284 66 360 47V84H0Z" fill="#23243c"/>
    <g fill="#191a30">
      <path v-for="x in [8,17,27,54,310,326,352]" :key="x" :transform="'translate('+x+' 66) scale('+(x%3+3)*.32+')'" d="M0-28-6-14-3-15-9-6-5-7-12 3H12L5-7 9-6 3-15 6-14Z"/>
      <path d="M0 65H360V69H0zM49 69H56V84H49zM167 69H174V84H167zM285 69H292V84H285z"/>
    </g>
    <path d="M0 64H360" stroke="#ffa878" stroke-width="1.5"/>
    <g :transform="'translate('+([0,78,154,230][step || 2])+',0)'">
      <path d="M47 57 97 48V62L47 60Z" fill="#ffdd94" opacity=".25"/>
      <g fill="#171728"><circle v-for="x in [-42,-12,9,39]" :key="x" :cx="x" cy="62" r="3"/></g>
      <path d="M-49 47H-3V61H-49Z M0 47H34Q40 47 43 52L51 58Q52 61 47 61H0Z" fill="#ffe1b4"/>
      <path d="M-49 57H-3V61H-49Z M0 57H50L51 60 48 62H0Z" fill="#f47f69"/>
      <path d="M32 49H37L45 55H32Z" fill="#42375a"/>
      <rect v-for="x in [-45,-36,-27,-18,-9,3,12,21]" :key="x" :x="x" y="49" width="6" height="6" rx="1" fill="#3d3658"/>
      <path d="M4 46 9 42H18L14 46M-43 46h15" stroke="#24223b" stroke-width="1.5"/>
      <circle cx="48" cy="58" r="2" fill="#fffbd4"/>
    </g>
    <path d="M0 74 58 81 112 76 152 83 210 78 277 80 360 68V84H0Z" fill="#171727"/>
  </svg>
</template>
<style scoped>.journey{display:block;width:100%;height:100%}</style>
