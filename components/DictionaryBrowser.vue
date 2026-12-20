<script setup lang="ts">
import type { ReaderEntity } from '~/shared/utils/encyclopedia'
import { dictionaryLabels, dictionaryTypes, orderDictionaryResults } from '~/shared/utils/dictionary'
import { displaySkinKey } from '~/shared/utils/encyclopedia'

type Entry = ReaderEntity & { firstPosition:number, lastPosition:number, nameCollision?:boolean, mentionedChapterCount?:number }
const props = defineProps<{ entries:Entry[], through:number, world?:{ setting?:string, attire?:string } | null }>()
const type = ref('ALL')
const search = ref('')
const view = ref<'list'|'grid'>('list')
const limit = ref(24)
const selectedId = ref('')
const remembered = ref<Record<string,string>>({})
watch(() => props.entries, (entries:Entry[]) => {
  if (!import.meta.client) return
  const keys:Record<string,string> = {}
  try {
    for (const entry of entries) if (entry.skinChoices?.length) {
      const key = displaySkinKey(entry)
      keys[key] = localStorage.getItem(key) || ''
    }
  } catch { /* Session only. */ }
  remembered.value = keys
}, { immediate:true })
function avatar(entry:Entry) {
  const id = remembered.value[displaySkinKey(entry)]
  return (id && entry.skinChoices?.find(s => s.id===id && s.position<=props.through)?.avatarUrl) || entry.avatarUrl
}
function remember(key:string, id:string) { remembered.value[key] = id }
const selected = computed(() => selectedId.value ? props.entries.find(e => e.id === selectedId.value) : undefined)
const viewKey = 'inkrail:dictionary:view'
onMounted(() => {
  try { if (localStorage.getItem(viewKey) === 'grid') view.value = 'grid' } catch { /* Session only. */ }
})
function changeView(value:'list'|'grid') {
  view.value = value
  try { localStorage.setItem(viewKey,value) } catch { /* Session only. */ }
}
const counts = computed(() => {
  const total:Record<string,number> = {}
  for (const e of props.entries) total[e.type] = (total[e.type] || 0) + 1
  return total
})
const normalize = (s:string) => s.normalize('NFD').replace(/\p{M}+/gu,'').toLocaleLowerCase().trim()
const index = computed(() => props.entries.map(entry => ({
  entry,
  name:normalize(entry.translatedName || entry.originalName),
  text:normalize([entry.originalName,entry.translatedName,entry.romanization,entry.fullDescription || entry.description,entry.introduction,
    entry.appearanceSummary,entry.physicalDescription,entry.currentDescription,entry.storyStatus?.text,
    ...(entry.displayAliases || []).flatMap(a => [a.name,a.originalName]),
    ...(entry.nameHistory || []).flatMap(a => [a.name,a.originalName]),...(entry.aliases || [])].filter(Boolean).join(' '))
})).sort((a,b) => b.entry.lastPosition - a.entry.lastPosition || a.entry.firstPosition - b.entry.firstPosition))
const results = computed(() => {
  const q = normalize(search.value)
  const matches = index.value.filter(({entry,text}:{entry:Entry,text:string}) => (type.value === 'ALL' || entry.type === type.value) && (!q || text.includes(q)))
  return orderDictionaryResults<{entry:Entry,name:string,text:string}>(matches,q)
})
watch([search,type], () => { limit.value = 24 })
function summary(entry:Entry) {
  return entry.storyStatus?.text || entry.currentDescription || entry.fullDescription || entry.description || entry.introduction ||
    entry.appearanceSummary || entry.physicalDescription || entry.firstIntroduction?.description || entry.romanization || entry.originalName
}
function reset() { search.value = ''; type.value = 'ALL' }
</script>

<template>
  <div class="wiki-tools">
    <label class="wiki-search">
      <ActionIcon name="search" />
      <input v-model="search" type="search" placeholder="Search names, aliases or descriptions" aria-label="Search dictionary" />
    </label>
    <label class="wiki-filter">
      <select v-model="type" aria-label="Filter dictionary by type">
        <option value="ALL">All types ({{ entries.length }})</option>
        <option v-for="kind in dictionaryTypes" :key="kind" :value="kind">{{ dictionaryLabels[kind] }}s ({{ counts[kind] || 0 }})</option>
      </select>
      <ActionIcon name="down" />
    </label>
    <div class="wiki-views" role="group" aria-label="Dictionary layout">
      <button type="button" aria-label="List view" title="List view" :aria-pressed="view==='list'" @click="changeView('list')"><ActionIcon name="list" /></button>
      <button type="button" aria-label="Grid view" title="Grid view" :aria-pressed="view==='grid'" @click="changeView('grid')"><ActionIcon name="grid" /></button>
    </div>
  </div>
  <div class="wiki-note">
    <span role="status">{{ results.length }} {{ results.length===1 ? 'entry' : 'entries' }} · {{ through ? 'Through Ch. ' + through : 'No chapters read' }}</span>
    <details>
      <summary><ActionIcon name="settings" /> Manage</summary>
      <div class="wiki-management"><slot /></div>
    </details>
  </div>
  <details v-if="world?.setting || world?.attire" class="wiki-world">
    <summary><ActionIcon name="book" /> Story setting <ActionIcon name="down" /></summary>
    <p v-if="world.setting">{{ world.setting }}</p>
    <p v-if="world.attire">{{ world.attire }}</p>
  </details>
  <div v-if="results.length" class="wiki-results" :data-view="view">
    <article v-for="{entry} in results.slice(0,limit)" :key="entry.id" :data-type="entry.type">
      <button class="wiki-card" type="button" aria-haspopup="dialog" :aria-label="(entry.translatedName || entry.originalName) + ' · ' + dictionaryLabels[entry.type] + (entry.lockedSkinCount ? ' · ' + entry.lockedSkinCount + ' locked skins' : '')" @click="selectedId=entry.id">
        <span class="wiki-art">
          <img v-if="avatar(entry)" :src="avatar(entry) || undefined" width="64" height="64" alt="" loading="lazy" decoding="async" />
          <span v-else aria-hidden="true">{{ (entry.translatedName || entry.originalName).trim().slice(0,1) }}</span>
        </span>
        <span class="wiki-copy">
          <span class="wiki-heading"><strong>{{ entry.translatedName || entry.originalName }}</strong><span>{{ dictionaryLabels[entry.type] }}{{ entry.nameCollision ? ' · same name' : '' }}</span></span>
          <span class="wiki-summary">{{ summary(entry) }}</span>
          <span v-if="entry.lockedSkinCount" class="wiki-locked"><ActionIcon name="lock" />{{ entry.lockedSkinCount }} locked {{ entry.lockedSkinCount === 1 ? 'skin' : 'skins' }}</span>
        </span>
      </button>
    </article>
  </div>
  <div v-else class="wiki-empty">
    <p>{{ entries.length ? 'No entries match these filters.' : 'Entries appear here as you finish chapters.' }}</p>
    <button v-if="search || type!=='ALL'" type="button" class="text-gold" @click="reset">Clear filters</button>
  </div>
  <button v-if="results.length>limit" class="btn btn-quiet mt-3 w-full" @click="limit+=24">Show more ({{ results.length-limit }} remaining)</button>
  <DictionaryIdentity v-if="selected" :entry="selected" @choose="remember" @close="selectedId=''" />
</template>

<style scoped>
.wiki-tools { display:grid; grid-template-columns:minmax(0,1fr) minmax(12rem,auto) auto; gap:.6rem; }
.wiki-search,.wiki-filter,.wiki-views { display:flex; align-items:center; min-width:0; height:44px; background:#ffffff06; border:1px solid #ffffff1f; border-radius:12px; }
.wiki-search { gap:.65rem; padding:0 .8rem; color:var(--muted); }
.wiki-search input { flex:1; min-width:0; background:transparent; color:var(--text,#f8f5fa); font-size:1rem; outline:none; height:100%; }
.wiki-filter { position:relative; }
.wiki-filter select { appearance:none; width:100%; height:100%; padding:0 2rem 0 .85rem; background:transparent; font-size:.9rem; cursor:pointer; color:inherit; }
.wiki-filter option { color:white; background:#22212c; }
.wiki-filter svg { position:absolute; right:.8rem; pointer-events:none; color:var(--muted); }
.wiki-search:focus-within,.wiki-filter:focus-within { border-color:var(--accent); }
.wiki-views { padding:3px; gap:2px; }
.wiki-views button { display:grid; place-items:center; width:42px; height:100%; border-radius:9px; color:var(--muted); font-size:1.15rem; }
.wiki-views button[aria-pressed=true] { background:#ffae8e20; color:var(--accent); }
.wiki-note { display:grid; grid-template-columns:1fr auto; align-items:center; font-size:.81rem; color:var(--muted); margin:.2rem 0; }
.wiki-note>span { grid-row:1; grid-column:1; pointer-events:none; }
.wiki-note details { grid-row:1; grid-column:1/-1; min-width:0; }
.wiki-note:has(details[open]) { display:block; }
.wiki-note:has(details[open])>span { float:left; line-height:40px; }
summary { display:flex; align-items:center; gap:.4rem; cursor:pointer; list-style:none; min-height:40px; }
summary::-webkit-details-marker { display:none; }
.wiki-note summary { width:fit-content; margin-left:auto; color:var(--accent); font-weight:600; }
.wiki-management { padding:.8rem 0; }
.wiki-world { font-size:.85rem; margin-bottom:.75rem; color:var(--muted); border-bottom:1px solid #ffffff14; }
.wiki-world summary { color:inherit; font-weight:600; }
.wiki-world summary svg:last-child { margin-left:auto; }
.wiki-world[open] summary svg:last-child { transform:rotate(180deg); }
.wiki-world p { line-height:1.6; margin-bottom:.75rem; }
.wiki-results { display:grid; gap:.65rem; grid-template-columns:minmax(0,1fr); }
.wiki-results article { min-width:0; --ink:#ffbf9a; }
.wiki-results [data-type=PLACE] { --ink:#91decc; }
.wiki-results [data-type=MONSTER] { --ink:#ffa5ad; }
.wiki-results [data-type=ORGANIZATION] { --ink:#a9c9ff; }
.wiki-results [data-type=SECT] { --ink:#dbc2ff; }
.wiki-results [data-type=TECHNIQUE] { --ink:#f1d492; }
.wiki-card { width:100%; height:100%; display:flex; gap:.9rem; align-items:center; text-align:left; padding:.85rem; background:#ffffff06; border:1px solid #ffffff12; border-radius:15px; }
.wiki-card:is(:hover,:focus-visible) { background:#ffffff0b; border-color:#ffffff35; }
.wiki-art { flex:none; width:56px; height:56px; display:grid; place-items:center; border-radius:13px; overflow:hidden; color:var(--ink); background:color-mix(in srgb,var(--ink) 10%,transparent); font:1.65rem Georgia,serif; }
.wiki-art img { width:100%; height:100%; object-fit:cover; min-width:0; min-height:0; }
.wiki-copy { display:grid; min-width:0; gap:.25rem; }
.wiki-heading { display:flex; align-items:baseline; flex-wrap:wrap; column-gap:.6rem; }
.wiki-heading strong { font:600 1.12rem/1.25 Georgia,serif; }
.wiki-heading>span { color:var(--ink); font-size:.72rem; }
.wiki-summary { color:var(--muted); font-size:.86rem; line-height:1.48; display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; overflow:hidden; }
[data-view=grid] { grid-template-columns:repeat(auto-fill,minmax(min(100%,13rem),1fr)); }
[data-view=grid] .wiki-card { flex-direction:column; align-items:flex-start; gap:.7rem; }
[data-view=grid] .wiki-heading { flex-direction:column; gap:.18rem; }
[data-view=grid] .wiki-art { width:64px; height:64px; }
[data-view=grid] .wiki-summary { -webkit-line-clamp:3; }
.wiki-locked { display:flex; align-items:center; gap:.3rem; margin-top:.3rem; color:#e2c7b6; font-size:.75rem; }
.wiki-empty { text-align:center; color:var(--muted); padding:2rem 1rem; }
.wiki-empty button { min-height:44px; }
@media(max-width:640px){
  .wiki-tools { grid-template-columns:minmax(0,1fr) auto; }
  .wiki-search { grid-column:1/-1; }
  .wiki-filter select { font-size:1rem; }
  .wiki-card { padding:.75rem; gap:.75rem; }
  .wiki-heading strong { font-size:1.03rem; }
  .wiki-summary { font-size:.82rem; }
  .wiki-art { width:48px; height:48px; }
  [data-view=grid] { grid-template-columns:repeat(2,minmax(0,1fr)); }
  [data-view=grid] .wiki-art { width:56px; height:56px; }
}
</style>
