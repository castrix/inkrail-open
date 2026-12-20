<script setup lang="ts">
withDefaults(defineProps<{
  variant?: 'title' | 'books' | 'book-list' | 'rows' | 'settings' | 'cards' | 'jobs' | 'chapters' | 'strip' | 'reader' | 'media' | 'line' | 'source-results'
  titleKind?: 'novel' | 'manga' | 'source'
  count?: number
  label?: string
}>(), { variant: 'rows', count: 4, label: 'Loading' })
</script>

<template>
  <div role="status" class="loading-skeleton" :data-skeleton="variant">
    <span class="sr-only">{{ label }}</span>
    <template v-if="variant === 'title'">
      <div class="sk-panel" :class="titleKind" aria-hidden="true">
        <div class="sk-identity">
          <i class="sk-cover" />
          <div class="sk-lines"><i class="sk-heading" /><i class="sk-medium" /><i class="sk-short" /><i class="sk-medium" /></div>
        </div>
        <div v-if="titleKind !== 'source'" class="sk-actions"><i /><i /><i v-if="titleKind === 'novel'" /></div>
        <div class="sk-lines sk-synopsis"><i /><i class="sk-medium" /><i v-if="titleKind!=='novel'"/></div>
        <div class="sk-tags"><i v-for="tag in 5" :key="tag" /></div>
        <i class="sk-primary" />
      </div>
    </template>
    <template v-else-if="variant === 'books'">
      <div v-for="n in count" :key="n" aria-hidden="true" class="sk-lines"><i class="sk-cover" /><i class="sk-long" /><i class="sk-short" /></div>
    </template>
    <div v-else-if="variant === 'source-results'" class="sk-results" aria-hidden="true">
      <div class="sk-row"><i class="sk-icon" /><div class="sk-lines"><i class="sk-medium" /><i class="sk-short" /></div><i class="sk-filter" /></div>
      <div class="sk-result-grid">
        <div v-for="n in 12" :key="n" class="sk-row"><i class="sk-cover" /><div class="sk-lines"><i class="sk-medium" /><i class="sk-short" /></div></div>
      </div>
    </div>
    <template v-else-if="variant === 'reader'">
      <div class="sk-lines" aria-hidden="true"><i class="sk-heading" /><i class="sk-short" /></div>
      <div v-for="n in count" :key="n" class="sk-lines" aria-hidden="true"><i /><i class="sk-long" /><i /><i class="sk-medium" /></div>
    </template>
    <i v-else-if="variant === 'media'" class="sk-page" aria-hidden="true" />
    <i v-else-if="variant === 'line'" class="sk-line" aria-hidden="true" />
    <template v-else-if="variant === 'strip'">
      <i v-for="n in count" :key="n" aria-hidden="true" />
    </template>
    <template v-else>
      <div v-for="n in count" :key="n" class="sk-row" aria-hidden="true">
        <i v-if="variant === 'book-list'" class="sk-cover" />
        <i v-else-if="variant === 'rows'" class="sk-icon" />
        <div class="sk-lines">
          <i :class="n % 2 ? 'sk-medium' : 'sk-short'" />
          <i v-if="variant !== 'settings'" class="sk-short" />
          <i v-if="variant === 'cards' || variant === 'jobs' || variant === 'book-list'" class="sk-long" />
        </div>
        <i v-if="variant === 'settings' || variant === 'chapters'" class="sk-switch" />
      </div>
    </template>
  </div>
</template>

<style scoped>
.loading-skeleton { min-width:0; max-width:100%; pointer-events:none; }
i { display:block; height:.72rem; background:currentColor; border-radius:5px; opacity:.09; }
.sk-lines { display:grid; flex:1; min-width:0; gap:9px; align-content:center; }
.sk-short { width:40%; }
.sk-medium { width:68%; }
.sk-long { width:92%; }
.sk-heading { height:1.3rem; width:88%; }
.sk-cover { width:100%; height:auto; aspect-ratio:2/3; border-radius:9px; }
.sk-panel, .sk-row { background:var(--panel); border:1px solid var(--line); border-radius:14px; }
.sk-panel { display:grid; padding:1rem .875rem .875rem; gap:.65rem; border-radius:1rem; }
.sk-tags { display:flex; gap:6px; }
.sk-tags i { flex:1; height:29px; width:16%; border-radius:8px; }
.manga .sk-tags i { height:32px; border-radius:20px; }
.sk-synopsis { min-height:5.35rem; gap:13px; }
.sk-synopsis i:last-child { width:4rem; margin-top:8px; }
.sk-panel .sk-actions { display:flex; flex-wrap:wrap; }
.sk-panel .sk-actions i { flex:0 0 auto; }
.sk-panel .sk-actions i:first-child { width:7.7rem; }
.manga .sk-actions i { width:9.5rem; }
.sk-panel.novel .sk-synopsis { min-height:2.8rem; gap:0; }
.sk-panel.novel .sk-synopsis i:last-child { margin:0; width:72%; }
.sk-panel.novel .sk-actions { display:grid; grid-template-columns:1.16fr .92fr 1.1fr; max-width:19.375rem; }
.sk-panel.novel .sk-actions i { width:100%; }
.sk-identity { margin-bottom:1.6px; }
.sk-identity { display:grid; grid-template-columns:clamp(5rem,27%,7rem) minmax(0,1fr); gap:.85rem; }
.sk-actions, [data-skeleton="strip"] { display:flex; align-items:center; gap:6px; overflow:hidden; }
.sk-actions i, [data-skeleton="strip"] i { width:6.5rem; height:32px; border-radius:8px; }
[data-skeleton="strip"] i { flex:none; width:5rem; }
[data-skeleton="strip"] i:nth-child(2) { width:7rem; }
.sk-primary { height:44px; border-radius:2rem; opacity:.16; }
.sk-row { display:flex; align-items:center; gap:12px; padding:10px 12px; }
.sk-row .sk-cover { width:56px; }
.sk-icon { width:32px; height:32px; }
.sk-switch { width:44px; height:24px; border-radius:1rem; }
[data-skeleton="settings"], [data-skeleton="rows"], [data-skeleton="chapters"] { border:1px solid var(--line); border-radius:14px; overflow:hidden; }
:is([data-skeleton="settings"], [data-skeleton="rows"], [data-skeleton="chapters"]) .sk-row { border:none; border-radius:0; }
.sk-row + .sk-row { border-top:1px solid var(--line); }
[data-skeleton="chapters"] .sk-row { min-height:78px; }
[data-skeleton="book-list"], [data-skeleton="cards"], [data-skeleton="jobs"] { display:grid; gap:10px; }
[data-skeleton="book-list"] { gap:0 22px; }
[data-skeleton="book-list"] .sk-row { padding:8px 0; background:none; border:0; border-bottom:1px solid var(--line); border-radius:0; }
[data-skeleton="jobs"] .sk-row { min-height:88px; }
[data-skeleton="cards"] .sk-row { min-height:122px; }
[data-skeleton="books"] { display:grid; gap:14px 8px; grid-template-columns:repeat(2,minmax(0,1fr)); }
[data-skeleton="line"] { width:6rem; }
.sk-line { height:1em; }
[data-skeleton="reader"] { display:grid; gap:32px; max-width:760px; margin-inline:auto; padding:clamp(20px,5vw,56px) 20px; }
[data-skeleton="reader"] .sk-lines { gap:18px; }
[data-skeleton="media"] { display:grid; place-items:center; min-height:100dvh; background:#0e0e10; }
.sk-page { width:min(100%,58dvh); height:86dvh; }
@media(min-width:380px) { [data-skeleton="books"] { grid-template-columns:repeat(3,minmax(0,1fr)); } }
@media(min-width:640px) {
  .sk-identity { grid-template-columns:9rem minmax(0,1fr); gap:1.5rem; }
  .sk-primary { width:12rem; }
  .sk-panel { padding:1.5rem; }
  .sk-identity { margin-bottom:.85rem; }
  [data-skeleton="cards"] { grid-template-columns:repeat(2,minmax(0,1fr)); }
}
@media(min-width:1024px) {
  [data-skeleton="books"] { grid-template-columns:repeat(5,minmax(0,1fr)); }
  [data-skeleton="cards"] { grid-template-columns:repeat(3,minmax(0,1fr)); }
}
@media(min-width:1150px) { [data-skeleton="book-list"] { grid-template-columns:repeat(2,minmax(0,1fr)); } }
@media(min-width:1280px) { [data-skeleton="books"] { grid-template-columns:repeat(6,minmax(0,1fr)); } }
@media(prefers-reduced-motion:no-preference) {
  .loading-skeleton { animation:breathe 1.6s ease-in-out infinite alternate; }
  @keyframes breathe { from { opacity:.72; } to { opacity:1; } }
}

.shelf-loading .sk-row { padding-block:16px; gap:16px; }
.shelf-loading .sk-row .sk-cover { width:88px; }
@media(max-width:959px) {
  .shelf-loading .sk-row { padding-block:6px; gap:11px; }
  .shelf-loading .sk-row .sk-cover { width:54px; }
}
.shelf-loading[data-skeleton="books"] { margin-top:20px; grid-template-columns:repeat(auto-fill,minmax(165px,1fr)); gap:24px 18px; }
@media(max-width:959px) {
  .shelf-loading[data-skeleton="books"] { margin-top:9px; grid-template-columns:repeat(3,minmax(0,1fr)); gap:12px 8px; }
}
@media(max-width:359px) { .shelf-loading[data-skeleton="books"] { grid-template-columns:repeat(2,minmax(0,1fr)); } }
@media(max-width:959px) and (max-height:500px) and (min-width:640px) {
  .shelf-loading[data-skeleton="books"] { grid-template-columns:repeat(5,minmax(0,1fr)); }
  .shelf-loading[data-skeleton="book-list"] { grid-template-columns:repeat(2,minmax(0,1fr)); }
}
.sk-results { overflow:hidden; border:1px solid var(--line); border-radius:16px; }
.sk-results > .sk-row { height:59px; border:none; border-bottom:1px solid var(--line); border-radius:0; }
.sk-results .sk-icon { width:36px; height:36px; }
.sk-results .sk-filter { width:96px; height:36px; }
.sk-result-grid { display:grid; grid-auto-flow:column; grid-auto-columns:minmax(17rem,21rem); grid-template-rows:repeat(3,82px); gap:8px; padding:12px; }
.sk-result-grid .sk-cover { width:44px; height:60px; }
@media (min-width:640px) { .sk-result-grid { grid-auto-columns:minmax(20rem,24rem); padding:16px; } }
</style>
