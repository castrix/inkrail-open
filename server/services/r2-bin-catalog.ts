import prisma from '../lib/prisma'
import { Prisma } from '@prisma/client'
import { basename, relative, sep } from 'node:path'
import { createHash } from 'node:crypto'
import { savedMangaDirectory } from './library-manga-chapters'
import { deferredPageParts } from './manga-job-scope'
import { ensureR2DeleteQueue } from './r2-delete-queue'
import { binGroupPath, noBinCopy, verifiedBinRows, type BinClient } from './r2-bin-availability'
import { chapterDirectory, novelDirectory, dataRoot } from './storage'
import { r2ObjectKey } from './r2-key'
import { cloudFileKind, cloudGallerySize, type CloudAction, type CloudSort } from '../../shared/utils/cloud-bin'

const opaque = (path:string) => Buffer.from(path).toString('base64url')
function decoded(id:string) {
  const v=Buffer.from(id,'base64url').toString('utf8')
  return v && opaque(v)===id ? v : ''
}
const fallback=(v:string) => v.split('/').filter(Boolean).at(-1)?.replace(/--[\w.-]+$/,'').replace(/-/g,' ') || 'R2 file'
const imagePattern=/\.(?:png|jpe?g|gif|webp|avif)$/i
type Row={bucketGroup:string; firstFile:string; n:number; due:number; novelId:string|null; cover:string|null; failed:number; deleting:number}
const view = (r:Row, title?:string, mediaType?:string, author?:string|null) => ({
  id:opaque(r.bucketGroup), title:title||fallback(r.bucketGroup), mediaType:mediaType || 'FILE',
  kind: cloudFileKind(r.firstFile),
  author:author||null, count:r.n, deleteAt:r.due, coverId:r.cover?opaque(r.cover):null, failed:r.failed, deleting:r.deleting
})
type TitleMeta = {title:string;media:string;author:string|null;id:string;slug:string;sourceSite:string;sourceNovelId:string}
async function metadata(ids:string[],groups:string[]){
  const lookup=new Map<string,TitleMeta>()
  if(!ids.length && !groups.length) return lookup
  const fields={ id:true,slug:true,sourceSite:true,sourceNovelId:true,mediaType:true,
    titleTranslated:true,titleOriginal:true,author:true } as const
  // Restrict lookups to candidates. A matching slug alone does not prove ownership.
  const slugs = groups.map(group => basename(group).replace(/--[^/]+-[a-f0-9]{20}$/, ''))
  const select = await prisma.novel.findMany({
    where: { OR: [{ id: { in: ids } }, { slug: { in: slugs } }] }, select: fields
  })
  const needed=new Set(groups)
  const byId=new Set(ids)
  for(const r of select) {
    const group=relative(dataRoot(),novelDirectory(r)).split(sep).join('/')+'/'
    const value={...r,title:r.titleTranslated||r.titleOriginal,media:r.mediaType,author:r.author}
    if(byId.has(r.id))lookup.set(r.id,value)
    if(needed.has(group))lookup.set(group,value)
  }
  return lookup
}

export async function r2BinCatalog(client: BinClient, offset: number, limit: number, query = '', sort: CloudSort = 'soonest') {
  await ensureR2DeleteQueue(prisma)
  const pending = await groupRows(prisma, client.identity)
  const files = await verifiedBinRows(client, pending)
  const search = query.trim().toLowerCase()
  const unavailable = search ? 0 : pending.length - files.length
  if (!limit && !search) {
    return { items: [], total: new Set(files.map(file => binGroupPath(file.path))).size, files: files.length, unavailable, offset }
  }

  // Verify before grouping, sorting and pagination. A missing first page must
  // neither become the cover nor push a readable title onto the next page.
  const now = Date.now()
  const groups = new Map<string, Row>()
  for (const file of files) {
    const bucketGroup = binGroupPath(file.path)
    const entry = groups.get(bucketGroup) || {
      bucketGroup, firstFile: file.path, n: 0, due: Number(file.next), novelId: null,
      cover: null, failed: 0, deleting: 0
    }
    entry.n++
    entry.due = Math.min(entry.due, Number(file.next))
    entry.novelId ||= file.novelId
    if (!entry.cover && imagePattern.test(file.path)) entry.cover = file.path
    if (file.issue) entry.failed++
    else if (Number(file.next) <= now) entry.deleting++
    groups.set(bucketGroup, entry)
  }
  const byName = !!search || sort === 'title'
  const ordered = [...groups.values()].sort((a, b) =>
    (sort === 'files' ? b.n - a.n : 0) || (sort === 'latest' ? b.due - a.due : a.due - b.due))
  const rows = byName ? ordered : ordered.slice(offset, offset + limit)
  const m = await metadata(rows.flatMap(r => r.novelId ? [r.novelId] : []), rows.flatMap(r => !r.novelId && r.bucketGroup.endsWith('/') ? [r.bucketGroup] : []))
  const matches = rows.map(r => {
    const info = m.get(r.novelId || r.bucketGroup)
    return view(r, info?.title, info?.media, info?.author)
  }).filter(item => !search || item.title.toLowerCase().includes(search) || item.author?.toLowerCase().includes(search))
  if (sort === 'title') matches.sort((a,b) => a.title.localeCompare(b.title, undefined, { numeric:true, sensitivity:'base' }))
  return {
    items: byName ? matches.slice(offset,offset+limit) : matches,
    total: search ? matches.length : groups.size,
    files: search ? matches.reduce((n, item) => n + item.count, 0) : files.length,
    unavailable, offset
  }
}

type BinRow = {path:string;next:string;issue:string;novelId:string|null}
type Chapter = {label:string;order:number;rows:{record:BinRow;position:number}[]}
const positionOf=(name:string)=>Number(basename(name).match(/^0*(\d+)\./)?.[1]||0)
const revisionOf=(rows:Chapter["rows"])=>createHash("sha256").update(JSON.stringify(rows.map(({record})=>[record.path,record.next]))).digest("hex")

function binGroup(id:string) {
  const group=decoded(id)
  if(!group) return null
  const folder=/^library\/[^/]+\/$/.test(group)
  try {r2ObjectKey(folder ? group+'file' : group)} catch{return null}
  const params=folder ? {prefix:group,len:Array.from(group).length} : {prefix:'',len:0}
  return {group,folder,...params}
}

type BinGroup=NonNullable<ReturnType<typeof binGroup>>
function groupRows(db:Prisma.TransactionClient,target:string,scope?:BinGroup){
  const filter = !scope ? Prisma.empty : scope.folder
    ? Prisma.sql`AND substr(d.path,1,${scope.len})=${scope.prefix}`
    : Prisma.sql`AND d.path=${scope.group}`
  return db.$queryRaw<BinRow[]>`
    SELECT d.path,CAST(d.next AS TEXT) next,d.issue,p.novelId FROM InkrailR2Deletion d
    LEFT JOIN InkrailR2DeleteProof p ON p.target=d.target AND p.path=d.path WHERE d.target=${target}
    ${filter}
    ORDER BY d.path`
}

async function catalogDetail(client: BinClient, id: string, fresh = false) {
  const scope=binGroup(id)
  if(!scope)return null
  const {group,folder}=scope
  await ensureR2DeleteQueue(prisma)
  const pending = await groupRows(prisma, client.identity, scope)
  if (!pending.length) return null
  const rows = await verifiedBinRows(client, pending, fresh)
  if (!rows.length) throw noBinCopy()
  const unavailable = pending.length - rows.length
  const novelId=pending.find(r=>r.novelId)?.novelId
  const summaries=await metadata(novelId?[novelId]:[],!novelId&&folder?[group]:[])
  const summary=summaries.get(novelId||group)

  const manga=summary?.media==='MANGA' && folder
  // Reuse the saved Library directory, not a fresh request to the source.
  const directory=manga && summary ? await savedMangaDirectory(summary).catch(()=>null) : null
  const byPageId=new Map<string,string>()
  const known=new Map<string,{label:string;order:number}>()
  for(const [i,ch] of (directory?.mangaChapters||[]).entries()){
    const key=String(ch.sourceChapterId)
    known.set(key,{label:ch.titleOriginal,order:i})
    for(const pageId of ch.sourcePageIds||[])byPageId.set(String(pageId),key)
  }
  if (folder && summary?.media === 'NOVEL') {
    const chapters = await prisma.chapter.findMany({
      where: { novelId: summary.id },
      select: { sourceChapterId: true, position: true, titleOriginal: true, titleTranslated: true }
    })
    for (const chapter of chapters) {
      const key = basename(chapterDirectory(summary, chapter))
      known.set(key, { label: chapter.titleTranslated || chapter.titleOriginal, order: chapter.position })
    }
  }
  const pageByPosition=new Map<number,string|null>()
  if(manga && summary && (known.size || directory?.deferredChapters || summary.sourceSite.startsWith('tachi-'))){
    const pageRows=await prisma.mangaPage.findMany({where:{novelId:summary.id},select:{position:true,sourcePageId:true}})
    for(const page of pageRows) {
      if(pageByPosition.has(page.position) && pageByPosition.get(page.position)!==page.sourcePageId)pageByPosition.set(page.position,null)
      else pageByPosition.set(page.position,page.sourcePageId)
    }
  }
  const chapters=new Map<string,Chapter>()
  const available = new Set(rows)
  const missingChapters = new Set<string>()
  const files=pending.flatMap(record=>{
    const rel=folder?record.path.slice(group.length):''
    let prefix=rel.startsWith('chapters/') ? rel.split('/')[1]||null : null
    let position=positionOf(record.path)
    if(!prefix && rel.startsWith('pages/')){
      const sourcePageId=pageByPosition.get(position)
      if(sourcePageId){
        const matched=deferredPageParts(sourcePageId)
        prefix=byPageId.get(sourcePageId) || matched?.[1] || null
        if(prefix && matched && matched[1]===prefix)position=Number(matched[2])||position
      }
    }
    if (!available.has(record)) {
      if (prefix) missingChapters.add(prefix)
      return []
    }
    if(prefix){
      let ch=chapters.get(prefix)
      if(!ch){
        const metadata=known.get(prefix)
        // For bridge IDs, do not present the long opaque source ID as an episode number.
        const shortNumber=prefix.match(/^[0-9]{1,6}(?=--|$)/)?.[0]
        ch={label:metadata?.label || (shortNumber ? 'Chapter '+Number(shortNumber) : 'Chapter '+(chapters.size+1)),order:metadata?.order??(known.size+chapters.size),rows:[]}
        chapters.set(prefix,ch)
      }
      ch.rows.push({record,position})
    }
    return [{record,position,prefix}]
  })
  // Covers or files whose chapter metadata was removed must remain reachable.
  if (chapters.size && files.some(file => !file.prefix)) {
    const loose = files.filter(file => !file.prefix)
    const key = '\0other'
    for (const file of loose) file.prefix = key
    chapters.set(key, { label: 'Other files', order: Infinity, rows: loose })
  }
  for(const group of chapters.values())group.rows.sort((a,b)=>a.position-b.position||a.record.path.localeCompare(b.record.path))
  return {
    files, unavailable, pending, missingChapters, chapters: new Map([...chapters].sort((a,b) => a[1].order - b[1].order)),
    title:summary?.title||fallback(group), author:summary?.author || null, mediaType:summary?.media || 'FILE'
  }
}

export async function r2BinIndex(client:BinClient,id:string,offset:number,chapterId?:string,gallery=false) {
  const detail=await catalogDetail(client,id)
  if(!detail)return null
  const {files,chapters,title}=detail
  const selected=chapterId ? decoded(chapterId) : ''
  const chapter=selected ? chapters.get(selected) : undefined
  if (!chapter && detail.missingChapters.has(selected)) throw noBinCopy()
  if(chapterId && !chapter)return null
  const chosen=chapter ? chapter.rows.map(r=>({...r,prefix:selected})) : files
  const cover=files.find(r=>imagePattern.test(r.record.path))
  const now=Date.now()
  return {title,unavailable:detail.unavailable,author:detail.author,mediaType:detail.mediaType,coverId:cover?opaque(cover.record.path):null,count:files.length,
    deleting:files.filter(({record})=>!record.issue&&Number(record.next)<=now).length,
    failed:files.filter(({record})=>!!record.issue).length,
    indexRevision:revisionOf(files),canPurgeIndex:files.every(({record})=>Number(record.next)>now),
    deleteAt:files.reduce((n,r)=>Math.min(n,Number(r.record.next)),Infinity),offset,total:chosen.length,
    chapters:[...chapters].map(([key,ch])=>{
      const canAct=ch.rows.every(({record})=>Number(record.next)>now)
      return {id:opaque(key),label:ch.label,count:ch.rows.length,firstPageId:opaque(ch.rows[0]!.record.path),
        kind:cloudFileKind(ch.rows[0]!.record.path),
        canKeep:canAct,canPurge:canAct,revision:revisionOf(ch.rows)}
    }),
    items:chosen.slice(offset,offset+(gallery&&!chapters.size?cloudGallerySize:60)).map(({record,position,prefix},i)=>({
      id:opaque(record.path),name:basename(record.path),label:position?'Page '+position:basename(record.path),chapterId:prefix?opaque(prefix):null,deleteAt:Number(record.next),
      canKeep:Number(record.next)>now,canOpen:true,canPurge:Number(record.next)>now,issue:record.issue,position:position||offset+i+1
    }))}
}

// Start from the exact pending object, including old ?id= links from Settings.
// Only the active chapter needs a page list. Media is fetched by the reader on demand.
export async function r2BinManifest(client: BinClient, selection: { titleId?: string; id?: string; chapter?: string }) {
  const path = selection.id ? decoded(selection.id) : ''
  if (selection.id && !path) return null
  const titleId = selection.titleId || opaque(binGroupPath(path))
  const detail = await catalogDetail(client, titleId, true)
  if (!detail) return null
  const { files, chapters, title } = detail
  const picked = path ? files.find(file => file.record.path === path) : undefined
  if (path && !picked) {
    if (detail.pending.some(record => record.path === path)) throw noBinCopy()
    return null
  }
  const key = selection.chapter ? decoded(selection.chapter) : picked?.prefix || chapters.keys().next().value
  const active = key ? chapters.get(key) : undefined
  if (key && !active && detail.missingChapters.has(key)) throw noBinCopy()
  if (selection.chapter && (!active || (picked && picked.prefix !== key))) return null
  const rows = active?.rows || files
  return {
    titleId, title, activeChapter: key ? opaque(key) : undefined,
    chapters: [...chapters].map(([key, ch]) => ({ id: opaque(key), label: ch.label })),
    items: rows.map(({ record, position }, index) => ({
      id: opaque(record.path), name: basename(record.path), position: position || index + 1
    }))
  }
}

export async function r2BinChapterAction(client:BinClient,id:string,chapterId:string,revision:string,action:'keep'|'purge') {
  const target = client.identity
  const detail = await catalogDetail(client,id,true)
  const chapter=detail?.chapters.get(decoded(chapterId))
  if(!chapter || revisionOf(chapter.rows)!==revision)return false
  const conflict=Symbol('changed Cloud Bin chapter')
  try{
    await prisma.$transaction(async tx=>{
      const now=Date.now()
      for(const {record:{path,next}} of chapter.rows){
        const expected=Number(next)
        if(expected<=now)throw conflict
        const matched=action==='keep'
          ? await tx.$executeRaw`DELETE FROM InkrailR2Deletion WHERE target=${target} AND path=${path} AND next=${expected}`
          : await tx.$executeRaw`UPDATE InkrailR2Deletion SET next=${now},issue='' WHERE target=${target} AND path=${path} AND next=${expected}`
        if(matched!==1)throw conflict
        if(action==='keep')await tx.$executeRaw`DELETE FROM InkrailR2DeleteProof WHERE target=${target} AND path=${path}`
      }
    },{timeout:20000})
    return true
  }catch(error){if(error===conflict)return false;throw error}
}

export async function r2BinIndexAction(client:BinClient,id:string,revision:string,action: CloudAction) {
  const scope=binGroup(id)
  if(!scope)return false
  await ensureR2DeleteQueue(prisma)
  const target = client.identity
  // Check the remote selection before taking the database write lock.
  const pending = await groupRows(prisma, target, scope)
  const verified = await verifiedBinRows(client, pending, true)
  if (!verified.length || revisionOf(verified.map(record => ({ record, position: 0 }))) !== revision) return false
  const conflict=Symbol('changed Cloud Bin index')
  try {
    await prisma.$transaction(async tx=>{
      const rows=await groupRows(tx,target,scope)
      const now=Date.now()
      if (rows.length !== pending.length || rows.some((r, i) => r.path !== pending[i]?.path || r.next !== pending[i]?.next)
        || verified.some(r => Number(r.next) <= now)) throw conflict
      const paths = JSON.stringify(verified.map(r => r.path))
      const match = Prisma.sql`target=${target} AND path IN (SELECT value FROM json_each(${paths}))`
      // Remove only proofs belonging to the pending paths being kept.
      if (action === 'keep') await tx.$executeRaw`
        DELETE FROM InkrailR2DeleteProof WHERE target=${target}
        AND path IN (SELECT path FROM InkrailR2Deletion WHERE ${match})`
      const changed = action === 'keep'
        ? await tx.$executeRaw`DELETE FROM InkrailR2Deletion WHERE ${match} AND next>${now}`
        : await tx.$executeRaw`UPDATE InkrailR2Deletion SET next=${now},issue='' WHERE ${match} AND next>${now}`
      if(changed!==verified.length)throw conflict
    },{timeout:20000})
    return true
  }catch(error){if(error===conflict)return false;throw error}
}

export function r2BinIndexPurge(client: BinClient, id: string, revision: string) {
  return r2BinIndexAction(client, id, revision, 'purge')
}
