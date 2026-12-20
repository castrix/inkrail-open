<script setup lang="ts">
import { forumArchiveKey } from '~/composables/useForumArchive'
import type { ForumMedia } from '~/shared/utils/forum'

const props=defineProps<{item:ForumMedia;overlay?:boolean;quiet?:boolean;caption?:string}>()
const archive=inject(forumArchiveKey)!
const row=computed(()=>archive.state(props.item))
const busy=computed(()=>!!props.item.saveId && archive.sending.has(props.item.saveId))
const state=computed(()=>busy.value?'starting':row.value?.state)
const saved=computed(()=>state.value==='saved' && archive.slug.value)
const job=computed(()=>['paused','queued','running'].includes(state.value || ''))
const progress=computed(()=>{
  const r=row.value
  if(r?.state!=='running' || !r.total)return
  return Math.min(100,Math.round(100*(r.progress || 0)/r.total))
})
const kind=computed(()=>props.item.kind==='embed'?'video':props.item.kind)
const title=computed(()=>{
  if(saved.value)return 'Open saved thread in library'
  if(job.value)return (row.value?.state==='paused'?'Paused':progress.value!=null?progress.value+'% downloaded':'Queued')+' · View Archive Collection'
  if(state.value==='failed')return 'Retry '+kind.value+' download'
  return 'Save '+kind.value+' to Archive Collection'
})
function start(event:MouseEvent) {
  if(!busy.value)void archive.save([props.item],prepareFlight('workspace',event))
}
</script>

<template>
  <span v-if="item.saveId || saved || job" class="archive-control" :class="{ overlay, saved:!!saved, problem:state==='failed', caption:!!caption }">
    <NuxtLink v-if="saved || job" :to="saved?'/manga/'+saved:'/sources/archive'" :aria-label="title" :title="title" :prefetch="false" @click.stop>
      <span class="ink" :style="progress!=null?{'--progress':progress+'%'}:undefined" :class="{meter:progress!=null}">
        <ActionIcon :name="saved?'check':state==='paused'?'waiting':'clock'" />
      </span>
      <span v-if="caption" class="control-text">{{ saved?'In library':progress!=null?progress+'%':'Queue' }}</span>
    </NuxtLink>
    <button v-else type="button" :disabled="busy" :aria-label="title" :title="title" @click.stop="start">
      <span class="ink"><ActionIcon :name="busy || state==='failed'?'retry':'download'" :hint="!quiet && !busy" :class="{'motion-safe:animate-spin':busy}" /></span>
      <span v-if="caption" class="control-text">{{ state==='failed'?'Retry':caption }}</span>
    </button>
  </span>
</template>

<style scoped>
.archive-control { display:inline-flex; flex:none; color:var(--accent); vertical-align:middle; }
.archive-control:is(.saved) { color:var(--success,#80d6bc); }
.archive-control.problem { color:#ff9787; }
.archive-control :is(button,a) { display:inline-flex; justify-content:center; align-items:center; min-width:44px; min-height:44px; touch-action:manipulation; user-select:none; -webkit-user-select:none; border-radius:50%; -webkit-tap-highlight-color:transparent; }
.ink { display:grid; place-items:center; width:32px; height:32px; border-radius:50%; background:var(--accent-soft); position:relative; }
.saved .ink { background:#73dcc21f; }
.ink svg { width:17px; height:17px; }
.meter:after { content:""; position:absolute; inset:0; border-radius:inherit; background:conic-gradient(currentColor var(--progress),transparent 0); mask:radial-gradient(transparent 58%,black 61%); }
.overlay { position:absolute; z-index:2; top:2px; left:2px; color:#ffba95; }
.overlay.saved { color:#95ebce; }
.overlay .ink { background:#0c0b14cd; box-shadow:inset 0 0 0 1px #ffffff1f; }
.caption :is(button,a) { border-radius:12px; font-size:.78rem; font-weight:640; gap:.35rem; }
.control-text { line-height:1; }
.archive-control :is(a,button):active .ink { transform:scale(.89); }
@media (hover:hover) and (pointer:fine) { .archive-control :is(a,button):hover .ink { box-shadow:inset 0 0 0 1px currentColor; } }
@media (prefers-reduced-motion:no-preference) { .ink { transition:transform 120ms; } }
</style>
