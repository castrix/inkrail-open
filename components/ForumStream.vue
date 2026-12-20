<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { streamAddress } from '~/utils/forum-player'

const props=defineProps<{url:string}>()
const emit=defineEmits<{ready:[];failed:[]}>()
const video=ref<HTMLVideoElement>()
let disposed=false
let stop:(()=>Promise<unknown>)|undefined
function fail() {
  if(!disposed)emit('failed')
}
onMounted(async()=>{
  const el=video.value
  if(!el || !streamAddress(props.url,location.origin))return fail()
  const hls=/\.m3u8$/i.test(new URL(props.url).pathname)
  // Prefer the platform's own playlist support on iPhone. Ordinary thread
  // pages and file playback never load the adaptive streaming library.
  if(hls && el.canPlayType('application/vnd.apple.mpegurl')) {
    el.src=props.url
    return
  }
  try {
    const {default:shaka}=await import('shaka-player')
    if(disposed)return
    if(!shaka.Player.isBrowserSupported())return fail()
    const player=new shaka.Player()
    stop=()=>player.destroy()
    player.addEventListener('error',fail)
    const net=player.getNetworkingEngine()
    if(!net)return fail()
    const {MANIFEST,PLAYLIST,SEGMENT,KEY}=shaka.net.NetworkingEngine.RequestType
    net.registerRequestFilter((kind,request)=>{
      // The device fetches public media directly. No account, license,
      // telemetry, custom method or local-server requests.
      if(![MANIFEST,PLAYLIST,SEGMENT,KEY].includes(kind) || !['GET','HEAD'].includes(request.method) ||
         !request.uris.every(url=>streamAddress(url,location.origin)))throw Error('Unsupported stream resource')
      request.allowCrossSiteCredentials=false
    })
    player.configure({
      manifest:{retryParameters:{maxAttempts:2,timeout:14000}},
      streaming:{bufferingGoal:12,bufferBehind:16,retryParameters:{maxAttempts:2,timeout:14000}}
    })
    await player.attach(el)
    if(disposed)return
    await player.load(props.url,null,hls?'application/x-mpegURL':'application/dash+xml')
  } catch {fail()}
})
onBeforeUnmount(()=>{
  disposed=true
  const el=video.value
  el?.pause()
  if(stop)void stop().catch(()=>{})
  else if(el?.hasAttribute('src')){
    el.removeAttribute('src')
    el.load()
  }
})
</script>

<template>
  <video ref="video" aria-label="Streaming video" controls playsinline preload="metadata" crossorigin="anonymous"
    @loadedmetadata="emit('ready')" @error="fail" />
</template>
