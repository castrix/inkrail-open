import { imageIssueLabel, type BrowserSession, type SessionSettings, type SessionSource } from '~/shared/utils/browser-sessions'
import { mediaPath } from '~/utils/forum-media'

// The Windows viewer has one tab. A new lightbox must wait for the previous
// one to release its selection, including a swipe during the initial open.
let previous = Promise.resolve()
function pause(ms:number, signal:AbortSignal) {
  return new Promise<void>(resolve=>{
    const done=()=>{clearTimeout(timer);signal.removeEventListener('abort',done);resolve()}
    const timer=setTimeout(done,ms)
    signal.addEventListener('abort',done,{once:true})
    if (signal.aborted) done()
  })
}

type Display = (blob:Blob, signal:AbortSignal)=>Promise<void>
type Check = {source:SessionSource; session:BrowserSession}
export function useSelectedOriginal() {
  const loading=ref(false), problem=ref('')
  const check=shallowRef<Check>()
  let current:AbortController|undefined
  // Only keep a few recently viewed originals in this open lightbox. No
  // prefetch, disk cache or persistence between threads or owner sessions.
  const photos=new Map<string,Blob>()
  function cancel() {
    current?.abort()
    current=undefined
    check.value=undefined
    loading.value=false
    problem.value=''
  }
  onBeforeUnmount(()=>{cancel();photos.clear()})

  async function read(source:string,token:string,signal:AbortSignal) {
    const settings=await $fetch('/api/browser/sessions',{signal,retry:0}) as SessionSettings
    if (signal.aborted) return
    const target=settings.sources.find(item=>item.parent===source && item.media && item.verificationView &&
      item.enabled && item.engine==='Windows WebView2')
    if (!target || !settings.canControl) {
      problem.value='Check the GoonBox viewer and remote controls in Settings.'
      return
    }
    const path='/api/sources/'+encodeURIComponent(target.id)+'/browser'
    const selection=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')
    const viewport={
      width:Math.min(720,Math.max(320,window.innerWidth-18)),
      height:Math.min(672,Math.max(160,window.innerHeight-174))
    }
    // Finish an in-flight open before releasing its tab. Aborting just the
    // HTTP request could otherwise leave a window behind on the PC.
    const send=(action:'open'|'status'|'close',acceptImage=false)=>$fetch(path,{
      method:'POST',retry:0,timeout:25000,
      body:{action,selection,...(action==='open' && {mediaToken:token,viewport}),...(acceptImage && {acceptImage})}
    }) as Promise<BrowserSession>
    let opened=false, waitingSince=0
    try {
      await pause(120,signal)
      if (signal.aborted || document.hidden) return
      let loadingSince=Date.now()
      let session=await send('open')
      opened=session.canClose
      while (!signal.aborted && opened && session.status!=='ERROR') {
        if (session.status==='READY' && session.imageWidth && session.imageHeight) {
          check.value=undefined
          const closed=await send('close',true)
          opened=closed.canClose
          if (signal.aborted || !closed.imageReady || closed.imageToken!==token || closed.status!=='CLOSED') return
          const response=await fetch(mediaPath(source,token),{signal,cache:'no-store',credentials:'same-origin'})
          if (!response.ok || !response.headers.get('content-type')?.startsWith('image/')) return
          return await response.blob()
        }
        const issue=session.imageIssue
        if (issue && !['loading','no_image','verification','stalled'].includes(issue)) {
          problem.value=imageIssueLabel[issue]+'.'
          return
        }
        // Some pages briefly show a check while loading. Only show the
        // interactive view if it persists. All gestures come from the owner.
        if (issue==='verification' || issue==='stalled') {
          loadingSince=Date.now()
          waitingSince ||= loadingSince
          if (issue==='stalled' || Date.now()-waitingSince>=5000) check.value={source:target,session}
        } else waitingSince=0
        if (check.value) check.value={source:target,session}
        if (!waitingSince && Date.now()-loadingSince>30000) return
        do {await pause(document.hidden ? 1000 : check.value ? 1000 : 550,signal)}
        while (!signal.aborted && document.hidden)
        if (signal.aborted) return
        session=await send('status')
        opened=session.canClose
      }
    } finally {
      if (opened) await send('close').catch(()=>{})
    }
  }
  function select(source:string,token:string,display:Display) {
    cancel()
    const controller=new AbortController()
    const {signal}=controller
    current=controller
    loading.value=true
    const key=mediaPath(source,token)
    async function load() {
      if (signal.aborted) return
      try {
        const blob=photos.get(key) || await read(source,token,signal)
        if (signal.aborted) return
        if (!blob) {
          problem.value ||= 'Couldn’t load the original.'
          return
        }
        await display(blob,signal)
        if (signal.aborted) return
        photos.delete(key)
        photos.set(key,blob)
        let bytes=0
        for (const [id,file] of [...photos].reverse()) {
          bytes+=file.size
          if (bytes>24*1024*1024) photos.delete(id)
        }
        while (photos.size>4) photos.delete(photos.keys().next().value!)
      } catch (error:any) {
        if (!signal.aborted) problem.value=error?.statusCode===409
          ? 'Another photo is open. Close it in Browser sessions to retry.'
          : 'Couldn’t load the original.'
      } finally {
        if (current===controller) {
          check.value=undefined
          loading.value=false
          current=undefined
        }
      }
    }
    previous=previous.then(load,load)
  }
  return {loading,problem,check,select,cancel}
}
