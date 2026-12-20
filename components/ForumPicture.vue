<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { imageAccessReasons, type ImageAccess } from '~/shared/utils/forum'
import { loadPhoto, mediaPath } from '~/utils/forum-media'

const props = defineProps<{ source:string; token?:string; alt?:string; priority?:boolean; fallback?:string; initial?:string; backdrop?:boolean }>()
const emit = defineEmits<{loaded:[info:{width:number;height:number;preview:boolean}]; access:[reason:ImageAccess]; error:[]}>()
const frame = ref<HTMLElement>(), src = ref(''), failed = ref(false), ready = ref(false)
let preview = false
let observer: IntersectionObserver | undefined, active: AbortController | undefined
function reset() {
  if (src.value) URL.revokeObjectURL(src.value)
  active?.abort()
  active = undefined
  src.value = ''
  ready.value = false
  failed.value = false
  preview = false
}
function begin(fallbackOnly=false) {
  if (!props.token || active) return
  const request = new AbortController()
  active = request
  loadPhoto(request.signal, async () => {
    for (const token of fallbackOnly ? [props.fallback] : [props.token, props.fallback]) {
      if (!token || request.signal.aborted) break
      try {
        const res = await fetch(mediaPath(props.source,token), {signal:request.signal, cache:'no-store', credentials:'same-origin'})
        if (request.signal.aborted) return
        if (!res.ok || !res.headers.get('content-type')?.startsWith('image/')) {
          const reason=imageAccessReasons.find(value=>value===res.headers.get('x-inkrail-image-access'))
          if (reason && token===props.token) emit('access',reason)
          continue
        }
        const blob = await res.blob()
        if (!request.signal.aborted) {
          preview = token===props.fallback
          src.value = URL.createObjectURL(blob)
        }
        return
      } catch { /* A thumbnail may still be available when a full image has expired. */ }
    }
    if (!request.signal.aborted) { failed.value = true; emit('error') }
  }, props.priority)
}
function decoded(event:Event) {
  const image=event.currentTarget as HTMLImageElement
  if (image.src!==src.value) return
  ready.value=true
  emit('loaded',{width:image.naturalWidth,height:image.naturalHeight,preview})
}
// Leave the thumbnail (and the current zoom) in place through network and
// decode. An old response must never replace a photo selected by a swipe.
async function showOriginal(blob:Blob, signal:AbortSignal) {
  const token=props.token
  const url=URL.createObjectURL(blob)
  try {
    const original=new Image()
    original.src=url
    await original.decode()
    if (signal.aborted || token!==props.token) return
    const previous=src.value
    active?.abort()
    preview=false
    failed.value=false
    ready.value=true
    src.value=url
    emit('loaded',{width:original.naturalWidth,height:original.naturalHeight,preview:false})
    if (previous) URL.revokeObjectURL(previous)
  } finally {
    if (src.value!==url) URL.revokeObjectURL(url)
  }
}
defineExpose({showOriginal})
function invalid() {
  if (!preview && props.fallback) {reset();begin(true);return}
  failed.value=true
  emit('error')
}
function observe() {
  observer?.disconnect()
  if (!props.token || !frame.value) return
  if (props.priority || !('IntersectionObserver' in window)) return begin()
  observer = new IntersectionObserver(([entry]) => {
    if (entry?.isIntersecting) begin()
    else if (active && !src.value && !failed.value) reset()
  }, {rootMargin:'125px 0px'})
  observer.observe(frame.value)
}
onMounted(observe)
watch(() => [props.source,props.token,props.fallback], () => {reset(); observe()})
onBeforeUnmount(() => { observer?.disconnect(); reset() })
</script>

<template>
  <span ref="frame" class="forum-picture" :class="{ pending: token && !failed && !ready, blank: failed || !token }">
    <span v-if="backdrop && src && ready && !failed" class="backdrop" aria-hidden="true" :style="{backgroundImage:'url('+src+')'}" />
    <img v-if="src && !failed" :src="src" :alt="alt || ''" draggable="false" decoding="async" @load="decoded" @error="invalid" />
    <span v-else-if="failed || !token" class="placeholder" aria-hidden="true">
      <template v-if="initial">{{ initial }}</template>
      <template v-else><ActionIcon name="grid" /><span v-if="priority">Image unavailable</span></template>
    </span>
  </span>
</template>

<style scoped>
.forum-picture { display:grid; position:relative; overflow:hidden; min-width:0; place-items:center; isolation:isolate; background:var(--panel-soft); color:var(--muted); }
.forum-picture img { position:absolute; inset:0; height:100%; width:100%; object-fit: var(--picture-fit,cover); }
.backdrop { position:absolute; inset:-24px; background-size:cover; background-position:center; filter:blur(15px) brightness(.55) saturate(.86); pointer-events:none; }
.placeholder { display:grid; justify-items:center; gap:.45rem; }
.placeholder svg { width:18px; height:18px; }
.forum-picture.blank { background:var(--accent-soft); color:var(--accent); font-weight:650; }
@media (prefers-reduced-motion:no-preference) {
 .pending::after { position:absolute; content:""; inset:0; background:linear-gradient(112deg,transparent 25%,#ffffff10 50%,transparent 75%); animation:waiting 1.45s ease-in-out infinite; }
}
@keyframes waiting { from {transform:translateX(-100%)} to {transform:translateX(100%)} }
</style>
