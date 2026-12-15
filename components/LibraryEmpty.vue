<script setup lang="ts">
const props = defineProps<{
  all: boolean
  fresh?: boolean
  filtered: boolean
  hidden: boolean
  displayLimited: boolean
}>()
defineEmits<{ filters: [], clear: [] }>()
const heading = computed(() => {
  if (props.fresh) return 'Your library starts here'
  if (props.filtered) return 'No matching titles'
  if (props.all) return 'No titles in All'
  return props.hidden ? 'No visible titles' : 'Nothing on this shelf yet'
})
const guidance = computed(() => {
  if (props.fresh) return 'Browse for a new read or bring your shelves over from a cloud backup.'
  if (props.filtered) return 'Try another search or check your filters.'
  if (props.all || props.hidden) return 'Filters may be hiding some titles.'
  return 'Open a title in Browse and add it to this library.'
})
</script>

<template>
  <section class="empty-shelf" aria-labelledby="empty-shelf-title">
    <svg class="shelf-search-art" viewBox="0 0 246 150" aria-hidden="true" focusable="false" fill="none" stroke-linejoin="round" stroke-linecap="round">
      <ellipse cx="121" cy="139" rx="106" ry="7" fill="#080713" opacity=".35" />
      <path d="M29 123C3 74 38 16 106 25c37 4 47-16 83 1 39 18 48 76 20 102Z" fill="#a188e5" opacity=".13"/>
      <g fill="#ffcf86">
        <circle cx="23" cy="80" r="2.3"/><circle cx="58" cy="21" r="2.5"/><circle cx="219" cy="67" r="2"/>
        <path d="m38 47 2 7 7 2-7 2-2 7-2-7-7-2 7-2z"/>
      </g>
      <use href="#ir-nav-glint" color="#91f2d8" x="197" y="33"/>
      <g stroke="#382039" stroke-width="3.4">
        <!-- Worn hardbacks and a ribbon bookmark. -->
        <path d="M77 121H23q-9 0-9 9t9 9h54" fill="#9c86e7"/>
        <path d="M76 125H29q-5 5 0 10h47" fill="#ffedcc" stroke-width="2"/>
        <path d="M71 106H29v15h42q8 0 8-8t-8-7Z" fill="#f59469"/>
        <path d="M29 110h27v7H29" fill="#fff2ce" stroke-width="1.8"/>
        <path d="M44 113v14l4-3 4 3v-14" fill="#ea5364" stroke-width="1.8"/>
        <path d="m68 83-42 8q-8 2-6 10 1 7 10 5l42-8Z" fill="#6ed4c1"/>
        <path d="m68 88-34 6q-3 4 1 7l34-6" stroke-width="1.8" fill="#fff6d9"/>
        <path d="M66 135q-9-46 45-51 63-9 76 47Z" fill="#9374db"/>
        <path d="M96 92q33-14 57-1l-24 20Z" fill="#ffe8c9"/>
      </g>
      <g transform="translate(64 8) scale(1.04)"><NavFace view="front" eyes="wide" /></g>
      <!-- A glass over the right eye, held at the end of the handle. -->
      <g class="shelf-lens">
        <path d="m160 84 20 22" stroke="#322039" stroke-width="15"/>
        <path d="m160 84 20 22" stroke="#62b8b3" stroke-width="8"/>
        <circle cx="143" cy="67" r="23" fill="#83edff" fill-opacity=".13" stroke="#382039" stroke-width="10"/>
        <circle cx="143" cy="67" r="23" stroke="#68dfcd" stroke-width="5"/>
        <path d="M128 61q3-8 12-10" stroke="#fff7e6" stroke-width="3.5"/>
        <circle cx="150" cy="78" r="2" fill="#fff4ce"/>
      </g>
      <g stroke="#382039" stroke-width="3.4">
        <!-- The bookshop cat looks over the edge of the desk. -->
        <path d="M199 136q-9-9-5-23-8-6-6-16l3-17q1-3 13 6 6-2 10 0l12-7q3 12 3 22 0 9-8 14l2 21Z" fill="#fff1d2"/>
        <path d="m192 82 13 6q-1 7-15 10Zm21 6 13-7 1 15q-13 0-14-8Z" stroke="none" fill="#ffad73"/>
        <path d="M199 103q3-5 6 0m9 0q3-5 6 0m-14 5q2 3 4 0 2 3 4 0" stroke-width="2.5"/>
        <path d="m190 117 33-2 1 20-34 1Z" fill="#d68dc8"/>
        <path d="M181 121h-21v15h36v-13" fill="#b699ed"/>
        <path d="M126 140q-21-11-58-9V96q30-3 58 9 26-11 57-8v34q-36-1-57 9Z" fill="#dc637c"/>
        <path d="M126 135q-18-10-53-10l1-33q34-2 52 11 22-13 52-10v32q-31 0-52 10Z" fill="#fff0d2"/>
        <path d="M126 105v27M80 102q23 0 38 8m-37 1q21-1 35 7m19-8q12-6 33-7m-32 15q10-6 31-6" stroke="#d99379" stroke-width="2.2"/>
        <path d="m151 96 9-2v23l-5-4-4 5Z" fill="#4ec2bd" stroke-width="1.8"/>
      </g>
      <use href="#ir-nav-paw" x="79" y="98"/>
      <use href="#ir-nav-paw" x="177" y="102"/>
      <use class="shelf-glint" href="#ir-nav-glint" x="173" y="49" color="#ffe0a8"/>
    </svg>
    <h2 id="empty-shelf-title">{{ heading }}</h2>
    <p>{{ guidance }}</p>
    <div v-if="fresh" class="empty-actions">
      <NuxtLink class="btn btn-primary" to="/sources"><ActionIcon name="browse" /> Browse sources</NuxtLink>
      <NuxtLink class="btn btn-quiet" to="/cloud-backup"><ActionIcon name="cloud" /> Restore from cloud</NuxtLink>
    </div>
    <div v-else class="empty-actions">
      <button v-if="all" class="btn btn-primary" aria-haspopup="dialog" @click="$emit('filters')"><ActionIcon name="filter" /> Check filters</button>
      <button v-if="filtered" class="btn" :class="all ? 'btn-quiet' : 'btn-primary'" @click="$emit('clear')">Clear filters</button>
      <NuxtLink v-else-if="hidden || (all && displayLimited)" class="btn btn-quiet" to="/settings#display"><ActionIcon name="settings" /> Display settings</NuxtLink>
      <NuxtLink v-else class="btn" :class="all ? 'btn-quiet' : 'btn-primary'" to="/sources"><ActionIcon name="browse" /> Browse sources</NuxtLink>
    </div>
  </section>
</template>

<style scoped>
.empty-shelf { padding:clamp(24px,6dvh,64px) 8px 12px; text-align:center; }
.shelf-search-art { display:block; width:clamp(160px,47vw,208px); margin:0 auto 16px; }
.empty-shelf h2 { font-size:1.27rem; line-height:1.25; font-weight:650; letter-spacing:-.025em; }
.empty-shelf p { margin:8px auto 20px; max-width:36ch; text-wrap:pretty; color:var(--muted); font-size:.89rem; line-height:1.52; }
.empty-actions { display:flex; align-items:center; gap:9px; flex-wrap:wrap; justify-content:center; }
.empty-actions .btn { padding-inline:14px; min-height:44px; font-size:.87rem; }
@media(max-width:359px) { .empty-actions .btn { width:100%; max-width:234px; } }
@media(prefers-reduced-motion:no-preference) {
  .shelf-lens { transform-origin:177px 102px; transition:transform 240ms cubic-bezier(.23,1,.32,1); }
  .shelf-glint { transition:opacity 180ms 60ms cubic-bezier(.23,1,.32,1); }
  @starting-style {
    .shelf-lens { transform:rotate(-13deg); }
    .shelf-glint { opacity:0; }
  }
}
</style>
