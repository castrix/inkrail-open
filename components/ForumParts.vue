<script setup lang="ts">
import { computed, inject } from 'vue'
import { forumFormats, type ForumPart } from '~/shared/utils/forum'
import { forumReader, groupedParts } from '~/utils/forum-media'

const props = defineProps<{ parts:ForumPart[] }>()
const reader = inject(forumReader)!
const groups = computed(() => groupedParts(props.parts))
</script>

<template>
  <template v-for="(part, i) in groups" :key="i">
    <template v-if="part.kind==='text'">{{ part.text }}</template>
    <button v-else-if="part.kind==='thread'" class="thread-link" @click="reader.open(part)"><ActionIcon name="book" /> {{ part.text }}</button>
    <a v-else-if="part.kind==='link'" class="outside" :href="part.href" rel="noopener noreferrer nofollow" target="_blank">{{ part.text }} <ActionIcon name="external" /></a>
    <span v-else-if="part.kind==='gallery'" class="grid-photos" :class="{pair:part.items.length===2 || part.items.length===4}">
      <ForumMediaItem v-for="(item,j) in part.items" :key="j" :item="item" tile />
    </span>
    <template v-else-if="part.kind==='element'">
      <span v-if="part.format==='spoiler'" class="spoiler">
        <button :aria-expanded="!reader.hidden(part)" @click="reader.toggle(part)">
          <ActionIcon name="down" /> {{ part.label || 'Spoiler' }}
        </button>
        <span v-if="!reader.hidden(part)" class="reveal"><ForumParts :parts="part.children" /></span>
      </span>
      <blockquote v-else-if="part.format==='blockquote'">
        <button v-if="part.post" class="citation" @click="reader.quote(part.post)">
          {{ part.label || 'Quoted post' }} <ActionIcon name="next" />
        </button>
        <span v-else-if="part.label" class="citation">{{ part.label }}</span>
        <ForumParts :parts="part.children" />
      </blockquote>
      <div v-else-if="part.format==='table'" class="table-scroll"><table><ForumParts :parts="part.children" /></table></div>
      <br v-else-if="part.format==='br'" />
      <hr v-else-if="part.format==='hr'" />
      <component :is="part.format" v-else-if="forumFormats.includes(part.format)" :class="part.size"
        :style="{textAlign:part.align, color:part.color ? 'color-mix(in srgb, '+part.color+' 65%, var(--text))' : undefined}">
        <ForumParts :parts="part.children" />
      </component>
    </template>
    <ForumMediaItem v-else :item="part" />
  </template>
</template>

<style scoped>
p,ol,ul,pre,hr,.table-scroll { margin-block:.6rem; }
ul,ol { padding-left:1.35em; }
ul { list-style:disc; }
ol { list-style:decimal; }
li + li { margin-top:.22em; }
strong { font-weight:700; }
h2,h3,h4 { font-weight:680; line-height:1.32; margin:.75rem 0 .4rem; }
h2 { font-size:1.28rem; }
h3 { font-size:1.13rem; }
h4 { font-size:1rem; }
mark { background:var(--accent-soft); color:var(--accent); }
hr,td,th { border-color:var(--line); }
.table-scroll,pre { max-width:100%; overflow-x:auto; background:var(--panel); border-radius:9px; }
table { width:100%; font-size:.88rem; text-align:left; }
td,th { border:1px solid var(--line); padding:.4rem .6rem; min-width:4rem; }
pre,code { background:var(--panel-soft); font-size:.87rem; font-family:ui-monospace,monospace; }
code { padding:2px 4px; border-radius:.25rem; }
pre { padding:.7rem; line-height:1.5; }
.small { font-size:.86rem; }
.large { font-size:1.15rem; }
.larger { font-size:1.32rem; }
.thread-link,.outside { color:var(--accent); overflow-wrap:anywhere; text-align:left; }
.thread-link { display:inline; text-decoration:underline; text-underline-offset:3px; }
.thread-link svg,.outside svg { width:.85em; height:.85em; }
.outside { text-decoration:underline; text-decoration-color:color-mix(in srgb, currentColor 50%, transparent); text-underline-offset:3px; }
/* A row already has spacing. Ignore the text line breaks between the
   original inline download links without collapsing ordinary paragraphs. */
br:has(+ .share[data-provider]),.share[data-provider] + br,br:has(+ span > .share[data-provider]) { display:none; }
blockquote,.spoiler { display:block; min-width:0; margin-block:.65rem; background:var(--panel); border:1px solid var(--line); border-radius:.72rem; }
blockquote { padding:.6rem .8rem; border-left:3px solid var(--accent); color:var(--muted); font-size:.91rem; }
blockquote blockquote { margin-left:0; border-left-color:var(--muted); }
.citation { display:block; color:var(--accent); font-weight:650; font-size:.83rem; margin-bottom:.12rem; }
button.citation { text-align:left; min-height:36px; margin-top:-.42rem; }
.spoiler > button { color:var(--accent); display:flex; align-items:center; width:100%; min-height:44px; padding:.4rem .72rem; gap:.55rem; text-align:left; font-weight:600; font-size:.89rem; }
.spoiler > button[aria-expanded=true] svg { transform:rotate(180deg); }
.reveal { display:block; border-top:1px solid var(--line); padding:.72rem; }
.grid-photos { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:5px; margin:.6rem 0; }
.grid-photos.pair { grid-template-columns:repeat(2,minmax(0,1fr)); }
@media (prefers-reduced-motion:no-preference) { .spoiler svg { transition:transform .14s; } }
</style>
