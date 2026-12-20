<script setup lang="ts">
import { computed, inject, onBeforeUnmount, provide, ref } from 'vue'
import type { ForumMedia, ForumResponse } from '~/shared/utils/forum'
import { forumReader, type Photo } from '~/utils/forum-media'
import { forumArchiveKey } from '~/composables/useForumArchive'

const props=defineProps<{item:Extract<ForumMedia,{kind:'share'}>}>()
const reader=inject(forumReader)!
const archive=inject(forumArchiveKey)!
const host=computed(()=>new URL(props.item.href).hostname.replace(/^www\./,''))
const service=computed(()=>props.item.service)
const name=computed(()=>service.value || host.value)
const title=computed(()=>{
  const label=props.item.label
  const custom=label && !/^https?:\/\//.test(label) && label!==host.value && label.toLowerCase()!==service.value?.toLowerCase()
  return custom ? label : service.value || 'Shared media'
})
const busy=ref(false), error=ref(false), index=ref(-1), autoplay=ref(false)
const assets=computed(()=>reader.previews.get(props.item.token))
const state=computed(()=>archive.state(props.item)?.state)
const files=computed(()=>assets.value?.filter(item=>!!item.saveId) || [])
const single=computed(()=>assets.value?.length===1 && assets.value[0]?.kind!=='share'?assets.value[0]:undefined)
const kindName=computed(()=>{
  const file=single.value
  if(!file)return ''
  return file.kind==='image'?'Image':file.kind==='audio'?'Audio':file.kind==='archive'?'Archive':'Video'
})
const photos=computed(()=>assets.value?.filter((item):item is Photo=>item.kind==='image') || [])
provide(forumReader,{...reader,photo:image=>{index.value=photos.value.indexOf(image)}})
let pending:AbortController | undefined
async function preview(event?:MouseEvent,download=false) {
  if(busy.value)return
  const launch=download && event ? prepareFlight('workspace',event) : undefined
  const token=props.item.token
  pending=new AbortController()
  busy.value=true
  error.value=false
  autoplay.value=false
  try {
    const result:ForumResponse=await $fetch('/api/extensions/'+encodeURIComponent(reader.source)+'/threads',
      {method:'POST',body:{action:'preview',token},retry:0,signal:pending.signal})
    if(result.status!=='ok' || !result.preview?.length){error.value=true;return}
    if(pending.signal.aborted || token!==props.item.token)return
    autoplay.value=!!service.value && !download
    reader.previews.set(token,result.preview)
    if(launch && result.preview.length===1 && files.value.length)await archive.save(files.value,launch)
  } catch {if(!pending.signal.aborted)error.value=true}
  finally {busy.value=false}
}
function saveAll(event:MouseEvent) {
  if(files.value.length)void archive.save(files.value,prepareFlight('workspace',event))
}
const remaining=computed(()=>files.value.filter(item=>!archive.state(item) || archive.state(item)?.state==='failed').length)
onBeforeUnmount(()=>pending?.abort())
</script>

<template>
  <span class="share" :data-provider="service" :class="{ loaded:assets, resolving:busy }">
    <span class="line">
      <button v-if="!assets" class="inspect" :disabled="busy" :aria-label="service?'Play or browse '+service:'Preview media from '+name" @click="preview($event)">
        <ForumPicture v-if="item.poster" class="poster" :source="reader.source" :token="item.poster" />
        <span v-else class="art"><ActionIcon v-if="busy || error" name="retry" :class="{'motion-safe:animate-spin':busy}" />
          <svg v-else-if="service" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path v-if="service==='Filester'" d="M5 20V6a2 2 0 012-2h12l-2 4H9v3h6l-2 4H9v3z" fill="currentColor" stroke="none" />
            <path v-else-if="service==='Pixeldrain'" d="M12 2c-1.7 3.2-7 7.7-7 12a7 7 0 0014 0c0-4.3-5.3-8.8-7-12zM8 14c0 2 1.2 3.4 3 3.8" />
            <path v-else-if="service==='Gofile'" d="M3 18V6a2 2 0 012-2h5l3 3h6a2 2 0 012 2v1M3 18l2-7h17l-2.3 7.5a2 2 0 01-2 1.5H5a2 2 0 01-2-2z" />
            <path v-else d="M3 7l9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5" />
          </svg>
          <ActionIcon v-else name="grid" />
        </span>
        <span class="copy"><strong>{{ title }}</strong><span v-if="busy">Opening {{ name }}…</span><span v-else-if="error">Try again</span>
          <span v-else-if="service" class="hint"><ActionIcon name="play" /> {{ state==='saved'?'Stream · Saved':state==='failed'?'Try download again':'Stream or browse' }}</span><span v-else>{{ host }} · Preview</span></span>
      </button>
      <span v-else class="copy summary">
        <strong>{{ name }}</strong>
        <span>{{ single ? kindName : assets.length+(assets.length===1?' item':' items') }}{{ single?.bytes?' · '+(single.bytes/1048576).toFixed(1)+' MB':'' }}</span>
      </span>
      <ForumArchiveButton v-if="service && !assets && state && state!=='failed'" :item="item" />
      <button v-else-if="service && !assets" type="button" class="resolve-save" :disabled="busy" :aria-label="'Download from '+service" @click="preview($event,true)"><ActionIcon :name="state==='failed'?'retry':'download'" hint /></button>
      <ForumArchiveButton v-else-if="single && single.kind!=='archive'" :item="single" />
      <button v-else-if="files.length>1 && remaining" class="save-many" @click="saveAll">Save {{ remaining }}</button>
      <button v-if="assets && service" type="button" class="refresh" :disabled="busy" :aria-label="'Refresh '+service+' files'" @click="preview($event)"><ActionIcon name="retry" :class="{'motion-safe:animate-spin':busy}" /></button>
      <a :href="item.href" :aria-label="'Open on '+name" rel="noreferrer noopener nofollow" target="_blank"><ActionIcon name="external" /></a>
    </span>
    <span v-if="error" role="status">{{ service?'Couldn’t open this file here. Check the original link or try again.':'This host didn’t provide a playable preview.' }}</span>
    <span v-if="assets" class="content">
      <ForumMediaItem v-if="single" :key="single.token" :item="single" :autoplay="autoplay" in-share />
      <ForumParts v-else :parts="assets" />
    </span>
    <ForumLightbox v-if="index>=0" :source="reader.source" :photos="photos" :index="index" @move="index=$event" @close="index=-1" />
  </span>
</template>

<style scoped>
.share { --tint:var(--accent); display:block; margin:.48rem 0; border:1px solid var(--line); padding:0 .38rem 0 .63rem; background:var(--panel); border-radius:.9rem; overflow:hidden; position:relative; }
.share[data-provider=Filester] { --tint:#799ef2; }
.share[data-provider=Pixeldrain] { --tint:#57bad2; }
.share[data-provider=Gofile] { --tint:#e7ad54; }
.share[data-provider=Bunkr] { --tint:#aa8df3; }
.share.resolving:after { content:""; position:absolute; inset:auto 0 0; height:2px; background:linear-gradient(90deg,transparent,var(--tint),transparent); }
.line,.inspect,.line a,.art,.line>button:not(.inspect) { display:flex; align-items:center; }
.line { gap:.1rem; min-height:60px; }
.line a,.line button { flex:none; min-width:44px; min-height:44px; justify-content:center; touch-action:manipulation; -webkit-user-select:none; user-select:none; -webkit-tap-highlight-color:transparent; }
.line :is(button,a):active { opacity:.68; }
.line .inspect { flex:1; justify-content:flex-start; min-width:0; text-align:left; padding:.5rem 0; gap:.72rem; }
.art,.poster { width:38px; height:38px; flex:none; border-radius:.73rem; }
.art { color:var(--tint); background:color-mix(in srgb,var(--tint) 14%,transparent); justify-content:center; }
.line a svg,.refresh svg { width:17px; height:17px; }
.line a,.refresh { color:var(--muted); }
.line .resolve-save svg { width:32px; height:32px; padding:7px; color:var(--accent); background:var(--accent-soft); border-radius:50%; }
.save-many { padding:0 .36rem; font-weight:620; color:var(--accent); font-size:.81rem; }
.copy { flex:1; min-width:0; display:grid; gap:.1rem; font-size:.76rem; line-height:1.4; color:var(--muted); }
.copy strong { font-size:.91rem; color:var(--text); font-weight:620; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.copy .hint { display:flex; align-items:center; gap:.26rem; }
.hint svg { width:10px; height:10px; fill:currentColor; }
.summary { padding-left:.32rem; }
span[role=status] { font-size:.8rem; color:var(--muted); display:block; margin-bottom:.65rem; }
.content { display:block; margin:0 .2rem .35rem 0; }
.content :deep(.forum-player) { margin-top:0; }
@media (prefers-reduced-motion:no-preference) {
  .share.resolving:after { animation:opening 1.1s ease-in-out infinite; }
  @keyframes opening { from { transform:translateX(-84%); } to { transform:translateX(84%); } }
}
</style>
