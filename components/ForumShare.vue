<script setup lang="ts">
import { computed, inject, onBeforeUnmount, provide, ref } from 'vue'
import type { ForumMedia, ForumResponse } from '~/shared/utils/forum'
import { forumReader, type Photo } from '~/utils/forum-media'

const props = defineProps<{item: Extract<ForumMedia,{kind:'share'}>}>()
const reader = inject(forumReader)!
const name = computed(() => new URL(props.item.href).hostname.replace(/^www\./,''))
const title = computed(() => props.item.label && !/^https?:\/\//.test(props.item.label) && props.item.label !== name.value ? props.item.label : 'Shared media')
const busy = ref(false), error = ref(false), index=ref(-1)
const assets = computed(() => reader.previews.get(props.item.token))
const photos = computed(() => assets.value?.filter((item):item is Photo => item.kind==='image') || [])
provide(forumReader,{...reader, photo: image=>{index.value=photos.value.indexOf(image)}})
let pending:AbortController | undefined
async function preview() {
  if (busy.value) return
  const token=props.item.token
  pending=new AbortController()
  busy.value=true
  error.value=false
  try {
    const result:ForumResponse = await $fetch('/api/extensions/'+encodeURIComponent(reader.source)+'/threads',
      {method:'POST',body:{action:'preview',token},retry:0,signal:pending.signal})
    if (result.status!=='ok' || !result.preview?.length) {error.value=true;return}
    if (!pending.signal.aborted) reader.previews.set(token,result.preview)
  } catch {error.value=true}
  finally {busy.value=false}
}
onBeforeUnmount(()=>pending?.abort())
</script>

<template>
  <span class="share">
    <span class="line">
      <button v-if="!assets" :disabled="busy" :aria-label="'Preview media from '+name" @click="preview">
        <ForumPicture v-if="item.poster" class="poster" :source="reader.source" :token="item.poster" />
        <span v-else class="art"><ActionIcon :name="busy?'retry':'grid'" :class="{'motion-safe:animate-spin':busy}" /></span>
        <span class="copy"><strong>{{ title }}</strong><span>{{ name }} · {{ busy ? 'Loading…' : error ? 'Retry' : 'Preview' }}</span></span>
      </button>
      <span v-else class="loaded">{{ name }} · {{ assets.length }} {{ assets.length===1?'item':'items' }}</span>
      <a :href="item.href" :aria-label="'Open on '+name" rel="noreferrer noopener nofollow" target="_blank"><ActionIcon name="external" /></a>
    </span>
    <span v-if="error" role="status">This host didn’t provide a playable preview.</span>
    <span v-if="assets" class="content"><ForumParts :parts="assets" /></span>
    <ForumLightbox v-if="index>=0" :source="reader.source" :photos="photos" :index="index" @move="index=$event" @close="index=-1" />
  </span>
</template>

<style scoped>
.share { display:block; margin:.7rem 0; border:1px solid var(--line); padding:0 .6rem; background:var(--panel); border-radius:.85rem; }
.line,.line button,.line a,.art { display:flex; gap:.62rem; align-items:center; }
.line button { min-width:0; flex:1; text-align:left; padding:.6rem 0; }
.art,.poster { width:50px; height:44px; flex:none; border-radius:.65rem; }
.art { color:var(--accent); background:var(--accent-soft); justify-content:center; }
.art svg,.line a svg { width:18px; height:18px; }
.copy,.loaded { min-width:0; display:grid; font-size:.8rem; color:var(--accent); }
.copy strong { font-size:.9rem; color:var(--text); font-weight:620; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.line a { margin-left:auto; min-height:44px; min-width:42px; justify-content:center; color:var(--muted); }
span[role=status] { font-size:.83rem; color:var(--muted); display:block; margin-bottom:.65rem; }
.content { display:block; }
</style>
