<script setup lang="ts">
import { isBridgeSource } from '~/shared/utils/tachiyomi'
const props = defineProps<{ source: string, item: any, icon?: string, list?: boolean, novel?: boolean }>()
const href = computed(() => `/sources/${props.source}/books/${encodeURIComponent(props.item.sourceNovelId)}`)
const cover = computed(() => {
  if (!props.item.coverUrl) return null
  const url = `/api/sources/${props.source}/cover/${encodeURIComponent(props.item.sourceNovelId)}`
  return isBridgeSource(props.source) ? url : url + '?thumb=1'
})
const chapters = computed(() => props.item.chapterCount
  ? props.item.chapterCount.toLocaleString('en-US') + ' ch.'
  : props.item.latestChapter ? 'Ch. ' + props.item.latestChapter : null)
const details = computed(() => props.novel
  ? [props.item.sourceStatus || (!chapters.value && props.item.language), chapters.value || props.item.category].filter(Boolean)
  : [props.item.language, props.item.category, props.item.sourceStatus].filter(Boolean).slice(0, 2))
const creator = computed(() => props.item.author || props.item.publisher || (props.novel ? 'Unknown author' : 'Unknown creator'))
const tags = computed(() => props.item.tags?.length ? props.item.tags : (props.novel && chapters.value && props.item.category ? [props.item.category] : []))
</script>

<template>
  <article v-if="list" class="source-list-row">
    <NuxtLink :to="href">
      <BookCover :src="cover" :title="item.titleOriginal" class="h-[84px] w-14 shrink-0 rounded-lg" />
      <div class="row-copy">
        <div class="row-meta">
          <span v-if="item.localStatus" :class="item.localStatus === 'Downloaded' ? 'text-sage' : 'text-gold'">{{ item.localStatus }}</span>
          <span>{{ details.join(' · ') }}</span>
        </div>
        <h2 class="line-clamp-2">{{ item.titleOriginal }}</h2>
        <p v-if="!item.deferred" class="truncate">{{ [creator, ...tags.slice(0, 2)].join(' · ') }}</p>
        <span v-else class="sr-only">Loading title details</span>
      </div>
      <ActionIcon name="next" />
    </NuxtLink>
  </article>
  <article v-else class="source-manga-card group" :class="{ 'novel-card': novel }">
    <NuxtLink :to="href" class="block h-full">
      <div class="relative aspect-[2/3] overflow-hidden bg-gradient-to-br from-[#28211b] to-ink">
        <span v-if="item.localStatus" class="badge absolute right-2.5 top-2.5 z-10 shadow-lg backdrop-blur" :class="item.localStatus === 'Downloaded' ? 'badge-good' : 'badge-warn'">{{ item.localStatus }}</span>
        <BookCover v-if="cover" :src="cover" :title="item.titleOriginal" class="h-full w-full transition duration-500 group-hover:scale-[1.035]" />
        <div v-else class="grid h-full place-items-center font-serif text-4xl text-gold" :class="item.deferred && 'animate-pulse'">{{ icon || 'I' }}</div>
        <div class="absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-black/85 via-black/35 to-transparent" />
        <div class="cover-details absolute bottom-1.5 left-1.5 right-1.5 flex flex-wrap gap-1.5">
          <span v-for="detail in details" :key="detail" class="source-card-badge">{{ detail }}</span>
        </div>
      </div>
      <div class="flex flex-col p-2 sm:min-h-[7.5rem] sm:p-4">
        <template v-if="item.deferred"><div class="h-4 w-4/5 animate-pulse rounded bg-white/10" /><div class="mt-2 h-3 w-2/5 animate-pulse rounded bg-white/[.06]" /><span class="sr-only">Loading title details</span></template>
        <template v-else><h2 class="line-clamp-2 text-sm font-semibold leading-snug sm:text-base">{{ item.titleOriginal }}</h2><p class="mt-1 line-clamp-1 text-xs leading-4 text-muted">{{ creator }}</p></template>
        <div v-if="tags.length" class="cover-tags mt-auto flex gap-1.5 overflow-hidden pt-1.5">
          <span v-for="tag in tags.slice(0, 2)" :key="tag" class="max-w-full shrink-0 truncate rounded-full bg-white/[.055] px-2 py-1 text-[9px] uppercase tracking-wide text-white/55">{{ tag }}</span>
        </div>
      </div>
    </NuxtLink>
  </article>
</template>

<style scoped>
.novel-card .cover-details { gap:3px; }
.novel-card .cover-details span { text-transform:none; }
.novel-card .cover-tags span { text-transform:none; font-size:.71rem; letter-spacing:0; color:var(--muted); }
@media(max-width:639px) {
  .source-manga-card h2 { font-size:.86rem; line-height:1.26; min-height:2.52em; }
  .novel-card .cover-tags { padding-top:4px; }
  .novel-card .cover-tags span { padding:2px 6px; }
  .novel-card .cover-tags span + span { display:none; }
}
.source-list-row { border-bottom:1px solid var(--line); min-width:0; }
.source-list-row a { display:flex; align-items:center; gap:12px; padding:8px 0; }
.source-list-row a > :last-child { flex-shrink:0; color:var(--muted); }
.row-copy { flex:1; min-width:0; display:grid; gap:3px; font-size:.81rem; line-height:1.28; color:var(--muted); }
.row-copy h2 { color:var(--text); font-size:.95rem; font-weight:600; overflow-wrap:anywhere; }
.row-meta { display:flex; align-items:center; gap:8px; font-size:.77rem; font-variant-numeric:tabular-nums; }
.row-meta span { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.row-meta span:first-child { flex-shrink:0; max-width:100%; color:var(--accent); }
.row-meta .text-sage:first-child { color:#97d4bd; }
</style>
