import { createHash } from 'node:crypto'
import { open, rename, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import prisma from '../lib/prisma'
import { type ForumMedia, type ForumPart } from '../../shared/utils/forum'
import { rasterFormat } from '../../shared/utils/raster-format'
import { memberKey, threadMember } from '../../shared/utils/thread-archive'
import { readerMedia } from '../../shared/utils/reader-media'
import { readForumPage, readForumPreview } from '../utils/forum-page'
import { invokeSource, sourceManifest } from './extensions'
import { currentMediaToken, type ThreadPayload, type ThreadSave } from './forum-collection'
import { archiveImagePath, listArchiveImages, MAX_MEDIA, storedMediaReference } from './archive-files'
import { checkCancellation, withCancellation } from './job-cancellation'

const chunk=2*1024*1024
const capPhoto=25*1024*1024
const badFile='This file is incomplete or has an unsupported format.'
class ArchiveIssue extends Error {}
const unavailable='The source did not return this file. Open its post and check access before retrying.'

function locate(parts:ForumPart[],id:string):ForumMedia|undefined {
  for(const part of parts) {
    if(part.kind==='element') {
      const found=locate(part.children,id)
      if(found)return found
    } else if('fileId' in part && part.fileId===id)return part
  }
}

// A delayed or retried job can outlive its source runner. Re-open only the
// original post and match stable identities, never a mutable array position.
export async function refreshThreadToken(item:ThreadSave,signal:AbortSignal) {
  async function read(params:unknown) {
    signal.throwIfAborted()
    const result=await invokeSource(item.source,'threads',params)
    if(result?.status==='signed_out' || result?.status==='verification')throw new ArchiveIssue('Check this source in Browser sessions, then retry.')
    if(result?.status!=='ok')throw new ArchiveIssue(unavailable)
    return result
  }
  const data=await read({action:'thread',id:item.id,page:item.page,post:item.post})
  const thread=readForumPage(data.thread,item.id)
  let parts=thread?.posts.find(post=>post.id===item.post)?.parts || []
  for(const parent of item.parents) {
    const share=locate(parts,parent)
    if(share?.kind!=='share')throw new ArchiveIssue(unavailable)
    const response=await read({action:'preview',token:share.token})
    parts=readForumPreview(response.preview) || []
  }
  const file=locate(parts,item.file)
  if(!file || !file.token || (file.kind==='embed'?'video':file.kind)!==item.kind)throw new ArchiveIssue(unavailable)
  return file.kind==='image' && file.full ? file.full : file.token
}

function extension(item:ThreadSave,type:string,head:Buffer) {
  if(item.kind==='image')return rasterFormat(head)
  const tag=head.subarray(0,12).toString('latin1')
  if(item.kind==='archive') {
    if(/^PK(?:\x03\x04|\x05\x06|\x07\x08)/.test(tag))return item.format==='cbz'?'cbz':'zip'
    if(tag.startsWith('Rar!\x1a\x07'))return item.format==='cbr'?'cbr':'rar'
    if(tag.startsWith('7z\xbc\xaf\x27\x1c'))return item.format==='cb7'?'cb7':'7z'
    if(head.toString('latin1',257,262)==='ustar')return 'tar'
    return
  }
  if(item.kind==='video'){
    if(/^video\/(?:mp4|quicktime)$/.test(type) && /^(ftyp|moov|mdat|free|wide)$/.test(tag.slice(4,8)))return type==='video/quicktime'?'mov':'mp4'
    if(type==='video/webm' && tag.startsWith('\x1a\x45\xdf\xa3'))return 'webm'
    if(type==='video/ogg' && tag.startsWith('OggS'))return 'ogv'
    return
  }
  if(!type.startsWith('audio/'))return
  if(tag.startsWith('OggS'))return 'ogg'
  if(tag.startsWith('RIFF') && tag.endsWith('WAVE'))return 'wav'
  if(tag.startsWith('fLaC'))return 'flac'
  if(tag.slice(4,8)==='ftyp')return 'm4a'
  if(tag.startsWith('ID3') || (head[0]===255 && (head[1]! & 224)===224))return type==='audio/aac'?'aac':'mp3'
}

export async function writeThreadFile(jobId:string,payload:ThreadPayload,path:string,signal:AbortSignal) {
  const item=payload.forum
  let token:string|undefined=process.env.INKRAIL_CORE_URL
    ? (await invokeSource(item.source,'forum-archive-handle',{ref:payload.ref}))?.token
    : currentMediaToken(item.source,payload.ref)
  let refreshed=false
  const renew=async()=>{
    if(refreshed)throw new ArchiveIssue(unavailable)
    refreshed=true
    token=await refreshThreadToken(item,signal)
  }
  if(!token)await renew()
  const handle=await open(path,'w')
  const hash=createHash('sha256')
  const image=item.kind==='image'
  const max=image?capPhoto:item.kind==='archive'?10*1024*1024*1024:MAX_MEDIA
  let offset=0,total=0,ext='',mime='',lastUpdate=0
  try {
    do {
      signal.throwIfAborted()
      const end=Math.min(offset+chunk-1,(total||max)-1)
      const readRange=()=>invokeSource(item.source,'threads',{action:'media',token,start:offset,end,purpose:'download'}).catch(()=>undefined)
      let result=await readRange()
      // Large archives require thousands of ranges. A transient failure can
      // repeat the same range on the same handle before any bytes are written.
      for(let retry=0;offset>0 && retry<2 && !result?.imageAccess &&
        (!result || result.status==='unavailable' || result.status==='busy');retry++) {
        await delay(750 * 2**retry,undefined,{signal})
        result=await readRange()
      }
      const part=result?.status==='ok' && result.media
      if(!part) {
        if(result?.imageAccess)throw new ArchiveIssue('Open the original image in this post and try again.')
        // Only renew before the first byte so different revisions cannot mix.
        if(offset>0 || refreshed)throw new ArchiveIssue(unavailable)
        await renew()
        continue
      }
      if(part.kind!==item.kind || typeof part.base64!=='string' || part.base64.length>4*Math.ceil((image?capPhoto:chunk)/3))
        throw new ArchiveIssue(badFile)
      const bytes=Buffer.from(part.base64,'base64')
      if(!bytes.length || bytes.length>(image?capPhoto:end-offset+1))throw new ArchiveIssue(badFile)
      if(!offset) {
        total=image?bytes.length:part.total
        if(!Number.isSafeInteger(total) || total<1 || total>max)throw new ArchiveIssue('File size is unsupported.')
        mime=part.type || ''
        ext=extension(item,mime,bytes) || ''
        if(!ext)throw new ArchiveIssue(badFile)
      }
      if(offset+bytes.length>total || (!image && (part.start!==offset || part.total!==total || part.type!==mime)))throw new ArchiveIssue(badFile)
      signal.throwIfAborted()
      await handle.writeFile(bytes)
      hash.update(bytes)
      offset+=bytes.length
      if(Date.now()-lastUpdate>900 || offset===total) {
        await prisma.scrapeJob.update({where:{id:jobId,status:'RUNNING'},data:{progress:Math.ceil(offset/1024),total:Math.ceil(total/1024)}})
        lastUpdate=Date.now()
      }
    }while(!total || offset<total)
    return {ext,digest:hash.digest('hex')}
  }finally{await handle.close()}
}

// Use the existing private Archive Collection shelf only for a new title.
// Later saves follow library moves and never silently recreate a moved shelf.
async function appendThreadFile(jobId:string,payload:ThreadPayload,path:string,digest:string,origin:string,members:string[]) {
  const {forum:item,threadKey:key}=payload
  const slug='archive-'+createHash('sha256').update(key).digest('hex').slice(0,24)
  const sourceUrl=new URL('/threads/'+item.id+'/',origin).href
  const permalink=new URL('post-'+item.post,sourceUrl).href
  return prisma.$transaction(async tx=>{
    const book=await tx.novel.upsert({where:{sourceSite_sourceNovelId:{sourceSite:'archive',sourceNovelId:key}},
      create:{slug,sourceSite:'archive',sourceNovelId:key,sourceUrl,indexUrl:sourceUrl,
        titleOriginal:item.title,category:item.sourceName+' · Thread',contentRating:item.rating,
        mediaType:'MANGA',sourceLanguage:'und',tagsJson:'[]'},
      update:{titleOriginal:item.title,...(item.rating==='ADULT' && {contentRating:'ADULT'})},
      select:{id:true,slug:true,coverPath:true,libraryEntries:{take:1,select:{libraryId:true}}}
    })
    const duplicate=await tx.mangaPage.findFirst({where:{novelId:book.id,OR:[
      {sourcePageId:{startsWith:'post-'+item.file+'-'}},{sourcePageId:{contains:'-'+digest+'-'}}
    ]},select:{sourcePageId:true}})
    if(!duplicate) {
      const stats=await tx.mangaPage.aggregate({where:{novelId:book.id},_max:{position:true},_count:true})
      const first=stats._max.position || 0
      const rows=members.map((name,index)=>{
        const ext=name.split('.').at(-1)!.toLowerCase()
        const imagePath=item.kind==='archive'?archiveImagePath(path,name):path
        return {novelId:book.id,position:first+index+1,imagePath,sourceUrl:permalink,downloadStatus:'COMPLETED',
          sourcePageId:memberKey(item.file,digest,item,index+1,ext,item.kind==='archive'),downloadedAt:new Date()}
      })
      for(let i=0;i<rows.length;i+=500)await tx.mangaPage.createMany({data:rows.slice(i,i+500)})
      const photo=rows.find(row=>readerMedia(row.sourcePageId)?.mediaType==='image')
      const previous=book.coverPath && storedMediaReference(book.coverPath)
      const photoCover=previous && readerMedia(previous.entry || previous.path)?.mediaType==='image'
      const coverPath=photoCover ? book.coverPath : photo?.imagePath || book.coverPath || rows.find(row=>readerMedia(row.sourcePageId)?.mediaType==='video')?.imagePath
      await tx.novel.update({where:{id:book.id},data:{
        coverPath:coverPath || null,wordCountLabel:(stats._count+rows.length)+' items',
        sourceStatus:'COMPLETED',lastScrapedAt:new Date()
      }})
    }
    if(!book.libraryEntries.length) {
      const standard=await tx.library.findUnique({where:{name:'ZIP Library'}})
      const name=standard && !standard.isPrivate?'Thread Library':'ZIP Library'
      const shelf=await tx.library.upsert({where:{name},create:{name,isPrivate:true},update:{}})
      if(!shelf.isPrivate)throw new ArchiveIssue('Choose a private archive library before saving.')
      await tx.libraryNovel.create({data:{libraryId:shelf.id,novelId:book.id}})
    }
    // Keep the original file identity for mirrors that share the same bytes.
    // Removing the download should re-enable saving from either link.
    const storedFile=duplicate && threadMember(duplicate.sourcePageId)?.file
    await tx.scrapeJob.update({where:{id:jobId,status:'RUNNING'},data:{
      ...(storedFile && {payload:JSON.stringify({...payload,storedFile})}),
      novelId:book.id,status:'COMPLETED',completedAt:new Date(),error:null
    }})
    return {id:book.id,slug:book.slug,duplicate:!!duplicate}
  },{maxWait:15000,timeout:60000})
}

export async function processThreadArchive(jobId:string,payload:ThreadPayload,directory:string) {
  const partial=resolve(directory,jobId+'.thread.part')
  let output:string|undefined
  try {
    const source=await sourceManifest(payload.forum.source)
    if(source.mediaType!=='FORUM' || !source.capabilities.includes('threads'))throw new ArchiveIssue(unavailable)
    const {ext,digest}=await withCancellation(jobId,signal=>writeThreadFile(jobId,payload,partial,signal))
    const members=payload.forum.kind==='archive'
      ? await listArchiveImages(partial).then(files=>files.map(f=>f.name)).catch(()=>{throw new ArchiveIssue('This archive has no supported media, is encrypted, or could not be read.')})
      : ['original.'+ext]
    await checkCancellation(jobId)
    output=resolve(directory,jobId+'.'+ext)
    await rename(partial,output)
    const saved=await appendThreadFile(jobId,payload,output,digest,source.baseUrl,members)
    if(!saved.duplicate)output=undefined
    return saved
  }catch(error) {
    // Do not copy a runner error, a host URL or a filesystem path to the UI.
    if(error instanceof ArchiveIssue)throw error
    throw new ArchiveIssue('The thread download stopped. Check access and free space, then retry.')
  }finally{
    await rm(partial,{force:true}).catch(()=>{})
    if(output)await rm(output,{force:true}).catch(()=>{})
  }
}
