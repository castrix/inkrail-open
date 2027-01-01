import { randomUUID } from 'node:crypto'
import prisma from '../lib/prisma'
import { threadKey, type PostOrigin, type ThreadOrigin } from '../../shared/utils/thread-archive'
import type { ForumMedia, ForumPart, ThreadCollection, ThreadPage } from '../../shared/utils/forum'

export type ThreadSave = ThreadOrigin & PostOrigin & {
  sourceName:string; title:string; rating:'SAFE'|'ADULT'
  file:string; parents:string[]; single?:string; kind:'image'|'video'|'audio'|'archive'; format?:string
}
type Location = Omit<ThreadSave,'file'|'kind'>
type Handle = { expires:number; token:string; target:ThreadSave }
const handles=new Map<string,Handle>()
const shares=new Map<string,Location & {expires:number}>()
const lifetime=60*60*1000
const busy=['PENDING','RUNNING','CANCEL_REQUESTED','WAITING_FOR_ACCESS','RATE_LIMITED','PAUSED']
function remember<T extends {expires:number}>(map:Map<string,T>,id:string,value:T) {
  map.delete(id)
  map.set(id,value)
  for(const [key,item] of map) {
    if(map.size<=5000 && item.expires>Date.now())break
    map.delete(key)
  }
}

// Bind the selection to a post while processing the validated source
// response. URLs, titles, file paths and playback tokens are never client input.
function attach(parts:ForumPart[],where:Location) {
  for(const part of parts) {
    if(part.kind==='element') {attach(part.children,where);continue}
    if(!('fileId' in part) || !part.fileId || !part.token)continue
    const expires=Date.now()+lifetime
    if(part.kind==='share') {
      if(where.parents.length>=3)continue
      part.downloadable=true
      remember(shares,part.token,{...where,parents:[...where.parents,part.fileId],expires})
      continue
    }
    const kind=part.kind==='embed'?'video':part.kind
    const token=part.kind==='image' && part.full ? part.full : part.token
    const format=kind==='archive'?part.label?.match(/\.(zip|cbz|7z|cb7|rar|cbr|tar)$/i)?.[1]?.toLowerCase():undefined
    part.saveId=randomUUID()
    remember(handles,part.saveId,{token,expires,target:{...where,kind,file:part.fileId,format}})
  }
}

export function offerThreadMedia(manifest:{id:string;name:string;contentRating:string},thread:ThreadPage) {
  for(const post of thread.posts)attach(post.parts,{
    source:manifest.id,sourceName:manifest.name,rating:manifest.contentRating==='ADULT'?'ADULT':'SAFE',
    id:thread.id,title:thread.title,page:thread.page,post:post.id,number:post.number,parents:[]
  })
}
export function offerPreviewMedia(source:string,parent:string,items:ForumMedia[]) {
  const location=shares.get(parent)
  if(!location || location.source!==source || location.expires<=Date.now())return
  const {expires,...where}=location
  // A single-file link can show the saved state before another provider
  // visit. Never imply that one item represents a whole multi-file album.
  attach(items,{...where,single:items.length===1?where.parents.at(-1):undefined})
}
export function forgetThreadMedia(source:string) {
  for(const [key,item] of handles)if(item.target.source===source)handles.delete(key)
  for(const [key,item] of shares)if(item.source===source)shares.delete(key)
}
function findHandle(source:string,ref:string) {
  const found=handles.get(ref)
  if(found && found.target.source===source && found.expires>Date.now())return found
}
// Accessible only through the authenticated worker bridge.
export function currentMediaToken(source:string,ref:string) {
  return findHandle(source,ref)?.token
}

export type ThreadPayload={ threadKey:string; forum:ThreadSave; ref:string; storedFile?:string }
export function threadPayload(data:string|null):ThreadPayload|undefined {
  try {
    const payload=JSON.parse(data || '{}')
    if(payload.forum && payload.threadKey===threadKey(payload.forum.source,payload.forum.id))return payload
  }catch { /* Older jobs only contain a URL. */ }
}
function jobFilter(key:string) {
  return {type:'DOWNLOAD_ARCHIVE',payload:{startsWith:'{"threadKey":'+JSON.stringify(key)+','}}
}
const bookFilter=(identity:string)=>({sourceSite_sourceNovelId:{sourceSite:'archive',sourceNovelId:identity}})

export async function queueThreadMedia(source:string,thread:string,refs:string[]) {
  const key=threadKey(source,thread)
  const targets=new Map<string,ThreadPayload>()
  for(const ref of refs) {
    const handle=findHandle(source,ref)
    if(!handle || handle.target.id!==thread)throw new Error('Refresh the thread and try again.')
    targets.set(handle.target.file,{threadKey:key,forum:handle.target,ref})
  }
  return prisma.$transaction(async tx=>{
    const existing=await tx.novel.findUnique({where:bookFilter(key),select:{id:true}})
    const jobs=await tx.scrapeJob.findMany({where:{...jobFilter(key),status:{in:[...busy,'COMPLETED','FAILED']}},select:{id:true,payload:true,status:true,novelId:true}})
    const failures=new Map<string,string>()
    for(const row of jobs) {
      const item=threadPayload(row.payload)
      if(!item)continue
      if(row.status==='FAILED')failures.set(item.forum.file,row.id)
      else if(row.status!=='COMPLETED' || (existing && existing.id===row.novelId))targets.delete(item.forum.file)
    }
    let added=0
    for(const job of targets.values()) {
      if(existing && await tx.mangaPage.findFirst({where:{novelId:existing.id,sourcePageId:{startsWith:'post-'+job.forum.file+'-'}},select:{id:true}}))continue
      const id=failures.get(job.forum.file)
      const data={payload:JSON.stringify(job),total:0,progress:0}
      if(id)await tx.scrapeJob.update({where:{id,status:'FAILED'},data:{...data,status:'PENDING',startedAt:null,completedAt:null,error:null}})
      else await tx.scrapeJob.create({data:{type:'DOWNLOAD_ARCHIVE',...data}})
      added++
    }
    return added
  },{timeout:15000})
}
export async function threadCollection(source:string,thread:string):Promise<ThreadCollection> {
  const key=threadKey(source,thread)
  const [book,jobs]=await Promise.all([
    prisma.novel.findUnique({where:bookFilter(key),select:{id:true,slug:true,_count:{select:{mangaPages:true}},libraryEntries:{take:1,select:{library:{select:{name:true}}}}}}),
    prisma.scrapeJob.findMany({where:jobFilter(key),orderBy:{createdAt:'desc'},select:{payload:true,novelId:true,status:true,progress:true,total:true,error:true}})
  ])
  const items:ThreadCollection['items']={}
  const singles:Record<string,string>={}
  for(const row of jobs) {
    const target=threadPayload(row.payload)?.forum
    if(!target || items[target.file])continue
    if(row.status==='COMPLETED') {
      if(book && book.id===row.novelId)items[target.file]={state:'saved'}
    } else if(row.status==='FAILED')items[target.file]={state:'failed',error:row.error || undefined}
    else if(busy.includes(row.status))items[target.file]={
      state:row.status==='RUNNING'?'running':row.status==='PENDING'?'queued':'paused',
      progress:row.progress,total:row.total
    }
    if(target.single && items[target.file])singles[target.single]??=target.file
  }
  return {slug:book?.slug,count:book?._count.mangaPages || 0,shelf:book?.libraryEntries[0]?.library.name,items,singles}
}
