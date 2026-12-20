import { computed, ref, shallowReactive, shallowRef, type InjectionKey, type Ref } from 'vue'
import type { ForumManifest, ForumMedia, ThreadCollection, ThreadPage } from '~/shared/utils/forum'

export const forumArchiveKey:InjectionKey<ReturnType<typeof useForumArchive>>=Symbol('thread-archive')

const pendingSaves=()=>useState<Record<string,{source:string;thread:string;count:number}>>('pending-thread-archives',()=>({}))
const active=(data:ThreadCollection)=>Object.values(data.items).some(i=>i.state==='queued'||i.state==='running')

// A download can finish after the reader has unmounted. The normal library
// progress poll only knows about cards that were already on the page.
export function useThreadShelfUpdates(refresh:()=>Promise<void>) {
  const waiting=pendingSaves()
  let mounted=true
  onBeforeUnmount(()=>{mounted=false})
  useVisiblePolling(async()=>{
    let changed=false
    for(const [key,entry] of Object.entries(waiting.value)){
      if(!mounted)return
      try{
        const {collection}:{collection:ThreadCollection}=await $fetch('/api/extensions/'+encodeURIComponent(entry.source)+'/archives',
          {method:'POST',body:{action:'status',thread:entry.thread},retry:0})
        if(!mounted || waiting.value[key]!==entry)continue
        if(collection.count!==entry.count)changed=true
        entry.count=collection.count
        if(!active(collection))delete waiting.value[key]
      }catch(error:any){
        if([401,403,404].includes(error.statusCode))delete waiting.value[key]
      }
    }
    if(mounted && changed)await refresh()
  },3000)
}

export function useForumArchive(manifest:ForumManifest,thread:Ref<ThreadPage|undefined>) {
  const source=manifest.id
  const waiting=pendingSaves()
  const {adultTitles}=useLibraryVisibility()
  const collection=shallowRef<ThreadCollection>()
  const sending=shallowReactive(new Set<string>())
  const notice=ref('')
  const shelves=useState('library-pages-v2',()=>({}))
  const path='/api/extensions/'+encodeURIComponent(source)+'/archives'
  const busy=computed(()=>Object.values<ThreadCollection['items'][string]>(collection.value?.items || {}).filter(item=>item.state==='running'||item.state==='queued').length)
  const saved=computed(()=>collection.value?.count || 0)
  const slug=computed(()=>collection.value?.slug)
  let revision=0
  onBeforeUnmount(()=>{revision++})
  function reset(data?:ThreadCollection) {
    revision++
    collection.value=data
    sending.clear()
    notice.value=''
  }
  function state(item:ForumMedia) {
    const data=collection.value
    if(!item.fileId || !data)return
    return data.items[data.singles?.[item.fileId] || item.fileId]
  }
  function apply(data:ThreadCollection) {
    const previous=collection.value
    collection.value=data
    if(data.count!==previous?.count) {
      shelves.value={}
      if(data.slug)clearNuxtData(key=>key.includes('/api/manga/'+data.slug))
    }
    for(const [id,item] of Object.entries(data.items)){
      const before=previous?.items[id]?.state
      if(before!=='running' && before!=='queued')continue
      if(item.state==='failed')notice.value=item.error || 'Download failed. Tap the retry icon to try again.'
      else if(item.state==='saved' && !busy.value)notice.value='Saved to '+(data.shelf || 'library')+' · '+
        (manifest.contentRating==='ADULT' && !adultTitles.value?'Hidden by display settings':data.count+(data.count===1?' file':' files'))
    }
  }
  async function request(id:string,refs?:string[]) {
    const response:{added:number;collection:ThreadCollection}=await $fetch(path,{method:'POST',retry:0,
      body:refs?{action:'save',thread:id,refs}:{action:'status',thread:id}})
    return response
  }
  async function refresh(){
    const current=thread.value
    if(!current || sending.size)return
    const expected=revision
    const result=await request(current.id)
    if(expected===revision && current===thread.value && !sending.size) {
      apply(result.collection)
      if(!active(result.collection))delete waiting.value[source+':'+current.id]
    }
  }
  useVisiblePolling(async()=>{if(busy.value)await refresh()},2200)
  async function save(items:ForumMedia[],launch:()=>void) {
    const current=thread.value
    if(!current)return
    const pending=items.filter(item=>item.saveId && !sending.has(item.saveId) && (!state(item) || state(item)?.state==='failed'))
    if(!pending.length)return
    const refs=pending.map(item=>item.saveId!)
    for(const ref of refs)sending.add(ref)
    const seq=++revision
    try {
      const result=await request(current.id,refs)
      if(result.added){
        shelves.value={}
        waiting.value[source+':'+current.id]={source,thread:current.id,count:collection.value?.count || 0}
      }
      if(current!==thread.value)return
      if(result.added)launch()
      if(seq===revision)apply(result.collection)
      notice.value=result.added
        ? (result.added===1?'Queued':'Queued '+result.added+' files')+' · Archive Collection'
        : 'Already saved or in the queue.'
    } catch(error:any) {
      if(current===thread.value)notice.value=error?.statusCode===409?'Refresh this thread to renew the download link.':'Couldn’t queue this download. Try again.'
    } finally {
      for(const ref of refs)sending.delete(ref)
      if(!sending.size && current===thread.value && seq!==revision)void refresh().catch(()=>{})
    }
  }
  return {reset,state,save,sending,notice,saved,slug,busy}
}
