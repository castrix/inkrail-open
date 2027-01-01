// node --import tsx --test tests/forum-archive.mjs
// Exercise the actual worker against a loopback source and a disposable shelf.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { once } from 'node:events'

test('archive saves append and deduplicate by forum thread and preserve the post', async t => {
  const root = await mkdtemp(resolve(tmpdir(),'inkrail-forum-'))
  const database=resolve(root,'test.db')
  await writeFile(database,'')
  process.env.DATA_DIR=root
  process.env.DATABASE_URL='file:'+database.replaceAll('\\','/')
  // Prisma can load the host's .env. Keep this disposable shelf local.
  process.env.INKRAIL_R2_PROFILE=''
  process.env.INKRAIL_R2_ENDPOINT=''
  execFileSync(process.execPath,['node_modules/prisma/build/index.js','db','push','--skip-generate'],{windowsHide:true})
  const {default:db}=await import('../server/lib/prisma.ts')
  const {archiveCommand,storedMediaReference}=await import('../server/services/archive-files.ts')
  const {deleteThreadFile}=await import('../server/services/forum-removal.ts')
  const {extractedMediaPath,thumbnailPath}=await import('../server/services/archive-cache-paths.ts')
  const {queueThreadMedia,threadCollection,offerThreadMedia,offerPreviewMedia,currentMediaToken,forgetThreadMedia}=await import('../server/services/forum-collection.ts')
  const {processArchiveDownloadJob,reindexArchiveCollection}=await import('../server/services/archive-download.ts')
  const {threadOrigin,threadMember,threadPath}=await import('../shared/utils/thread-archive.ts')
  const manifest={id:'mock',mediaType:'FORUM',baseUrl:'https://forum.example',name:'Forum',capabilities:['threads'],contentRating:'ADULT'}
  const fileId=name=>createHash('sha256').update(name).digest('hex')
  const handles=new Map()
  const make=(kind,name,buffer,type)=>{
    const part={kind,label:name,token:randomUUID(),fileId:fileId(name)}
    handles.set(part.token,{buffer,type,kind})
    return part
  }
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64')
  const mp4=Buffer.concat([Buffer.from('\x00\x00\x00\x18ftypisom'),Buffer.alloc(2100000)])
  const audio=Buffer.from('ID3----audio')
  const image=make('image','photo.png',Buffer.from('thumbnail'))
  const full=make('image','original.png',png)
  image.full=full.token
  const song=make('audio','track.mp3',audio,'audio/mpeg')
  const movie=make('video','movie.mp4',mp4,'video/mp4')
  const mirror=make('video','alias.mp4',mp4,'video/mp4')
  const bad=make('video','invalid.mp4',Buffer.from('<html>Oops</html>'),'video/mp4')
  const share={kind:'share',token:randomUUID(),fileId:fileId('share'),href:'https://host.example/d/file'}
  const zipPath=resolve(root,'pack.zip')
  await writeFile(resolve(root,'1.png'),png)
  await writeFile(resolve(root,'2.mp3'),audio)
  await archiveCommand(['a','-tzip',zipPath,resolve(root,'1.png'),resolve(root,'2.mp3')],65536)
  const archive=make('archive','album.zip',await readFile(zipPath),'application/octet-stream')
  const thread={title:'Thread fixture',id:'17',path:'/threads/example.17/',page:2,pages:2,posts:[
    {author:'A',id:'24',number:21,parts:[archive,image]},
    {author:'B',id:'38',number:22,parts:[song,mirror,bad,{kind:'element',format:'p',children:[share]}]}
  ]}
  const part={...movie}
  const calls=[]
  let movieTailRequests=0
  const server=createServer(async(req,res)=>{
    const chunks=[];for await(const data of req)chunks.push(data)
    const {method,params,source}=JSON.parse(Buffer.concat(chunks))
    const send=value=>{res.setHeader('content-type','application/json');res.end(JSON.stringify(value))}
    if(method==='list')return send([manifest])
    if(method==='forum-archive-handle')return send({token:currentMediaToken(source,params.ref)})
    if(params.action==='thread'){calls.push('thread');return send({status:'ok',thread})}
    if(params.action==='preview'){calls.push('preview');return send({status:'ok',preview:[bad,part]})}
    const file=handles.get(params.token)
    if(!file)return send({status:'expired'})
    const {kind,buffer,type}=file
    if(kind==='image')return send({status:'ok',media:{kind,base64:buffer.toString('base64')}})
    const {start,end}=params
    calls.push([kind,start])
    if(params.token===movie.token && start===2097152 && movieTailRequests++===0)return send({status:'unavailable'})
    return send({status:'ok',media:{kind,type,start,total:buffer.length,base64:buffer.subarray(start,end+1).toString('base64')}})
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  process.env.INKRAIL_CORE_URL='http://127.0.0.1:'+server.address().port
  t.after(async()=>{
    server.closeAllConnections();server.close()
    await db.$disconnect()
    await rm(root,{recursive:true,force:true,maxRetries:4})
  })
  const offer=()=>{
    offerThreadMedia(manifest,thread)
    offerPreviewMedia('mock',share.token,[movie])
  }
  offer()
  const queue=(...files)=>queueThreadMedia('mock','17',files.map(f=>f.saveId))
  const processNext=async()=>{
    const job=await db.scrapeJob.findFirstOrThrow({where:{status:'PENDING'},orderBy:{createdAt:'asc'}})
    assert.equal(job.payload.includes('https:'),false)
    assert.equal(job.payload.includes(movie.token),false)
    return processArchiveDownloadJob(job.id)
  }
  await assert.rejects(queueThreadMedia('other','17',[image.saveId]))
  await assert.rejects(queueThreadMedia('mock','15',[image.saveId]))
  assert.equal(await queue(archive,archive),1)
  await processNext()
  assert.equal(await queue(archive),0)
  assert.equal(await queue(image,song),2)
  const pair=await db.scrapeJob.findMany({where:{status:'PENDING'}})
  await Promise.all(pair.map(j=>processArchiveDownloadJob(j.id)))
  const library=await db.library.findFirstOrThrow()
  assert.equal(library.isPrivate,true)
  await db.library.update({where:{id:library.id},data:{name:'Moved collection'}})
  assert.equal(await queue(movie),1)
  forgetThreadMedia('mock')
  await processNext()
  assert.ok(calls.includes('thread') && calls.includes('preview'))
  assert.equal(movieTailRequests,2)
  assert.equal(calls.filter(c=>c[0]==='video' && c[1]===0).length,1)
  offer()
  assert.equal(await queue(mirror),1)
  await processNext()
  const book=await db.novel.findFirstOrThrow()
  assert.equal(await db.novel.count(),1)
  assert.equal(book.titleOriginal,'Thread fixture')
  assert.equal(book.contentRating,'ADULT')
  assert.equal(await db.library.count(),1)
  assert.equal(await db.libraryNovel.count(),1)
  const list=()=>db.mangaPage.findMany({where:{novelId:book.id},orderBy:{position:'asc'}})
  const pages=await list()
  assert.deepEqual(pages.map(p=>p.position),[1,2,3,4,5])
  const entry=pages[4]
  assert.equal(threadPath(threadOrigin(book.sourceNovelId),threadMember(entry.sourcePageId)),'/sources/mock#thread-17-2-post-38')
  assert.equal(entry.sourceUrl,'https://forum.example/threads/17/post-38')
  assert.ok((await readFile(entry.imagePath)).equals(mp4))
  assert.ok((await readFile(pages.find(p=>threadMember(p.sourcePageId).file===image.fileId).imagePath)).equals(png))
  assert.equal((await reindexArchiveCollection()).length,0)
  assert.deepEqual(await list(),pages)
  assert.equal((await readdir(resolve(root,'archives'))).length,4)
  const summary=await threadCollection('mock','17')
  assert.equal(summary.count,5)
  assert.equal(summary.shelf,'Moved collection')
  assert.equal(summary.items[mirror.fileId].state,'saved')
  assert.equal(summary.singles[share.fileId],movie.fileId)
  assert.equal(await queue(bad),1)
  await assert.rejects(processNext(),/incomplete/)
  assert.equal((await threadCollection('mock','17')).items[bad.fileId].state,'failed')
  assert.equal((await readdir(resolve(root,'archives'))).length,4)
  const failureCount=await db.scrapeJob.count()
  assert.equal(await queue(bad),1)
  assert.equal(await db.scrapeJob.count(),failureCount)
  await assert.rejects(processNext(),/incomplete/)
  assert.equal(await queueThreadMediaAfterNewPost(),1)
  const other=await db.novel.findFirstOrThrow({where:{sourceNovelId:'forum:mock:22'}})
  const otherPage=await db.mangaPage.findFirstOrThrow({where:{novelId:other.id}})
  const selection=(row,expectedTotal,expectedItems=1)=>({
    novelId:book.id,pageId:row.id,sourcePageId:row.sourcePageId,expectedTotal,expectedItems
  })
  const pack=selection(pages[1],5,2)
  const status=code=>error=>error.statusCode===code
  await assert.rejects(deleteThreadFile(selection(otherPage,5)),status(409))
  await assert.rejects(deleteThreadFile({...pack,expectedItems:1}),status(409))
  await assert.rejects(deleteThreadFile({...pack,expectedTotal:2}),status(409))
  await assert.rejects(deleteThreadFile({...pack,sourcePageId:entry.sourcePageId}),status(409))
  await db.novel.update({where:{id:book.id},data:{sourceSite:'other'}})
  await assert.rejects(deleteThreadFile(pack),status(404))
  await db.novel.update({where:{id:book.id},data:{sourceSite:'archive'}})
  await db.mangaPage.update({where:{id:entry.id},data:{imagePath:zipPath}})
  await assert.rejects(deleteThreadFile(selection(entry,5)),status(409))
  await db.mangaPage.update({where:{id:entry.id},data:{imagePath:entry.imagePath}})
  await db.novel.update({where:{id:other.id},data:{coverPath:entry.imagePath}})
  await assert.rejects(deleteThreadFile(selection(entry,5)),status(409))
  await db.novel.update({where:{id:other.id},data:{coverPath:other.coverPath}})
  const original=storedMediaReference(pages[1].imagePath)
  const cache=extractedMediaPath(pages[1].imagePath,await stat(original.path),original.entry)
  const thumbnail=thumbnailPath(entry.imagePath,await stat(entry.imagePath))
  for(const target of [cache,thumbnail]) {
    await mkdir(resolve(target,'..'),{recursive:true})
    await writeFile(target,'derived')
  }
  // Force an error after the staged rename. The original, derived file
  // and all records must still be usable for a retry.
  await db.$executeRawUnsafe("CREATE TRIGGER abort_delete BEFORE DELETE ON MangaPage BEGIN SELECT RAISE(ABORT, 'fixture'); END")
  await assert.rejects(deleteThreadFile(pack),status(409))
  await db.$executeRawUnsafe('DROP TRIGGER abort_delete')
  assert.ok((await readFile(original.path)).equals(await readFile(zipPath)))
  assert.equal(await readFile(cache,'utf8'),'derived')
  assert.equal((await list()).length,5)
  assert.deepEqual(await deleteThreadFile(pack),{removed:2,remaining:3,cleanupFailed:0})
  await assert.rejects(stat(original.path),{code:'ENOENT'})
  await assert.rejects(stat(cache),{code:'ENOENT'})
  await assert.rejects(deleteThreadFile(pack),status(409))
  const remaining=await list()
  assert.deepEqual(remaining.map(p=>p.position),[1,2,3])
  const photo=remaining.find(p=>threadMember(p.sourcePageId).file===image.fileId)
  const track=remaining.find(p=>threadMember(p.sourcePageId).file===song.fileId)
  const current=()=>db.novel.findUnique({where:{id:book.id}})
  assert.equal((await current()).coverPath,photo.imagePath)
  assert.equal((await threadCollection('mock','17')).items[archive.fileId],undefined)
  assert.equal((await deleteThreadFile(selection(photo,3))).remaining,2)
  assert.equal((await current()).coverPath,entry.imagePath)
  assert.equal((await deleteThreadFile(selection(entry,2))).remaining,1)
  assert.equal((await current()).coverPath,null)
  await assert.rejects(stat(entry.imagePath),{code:'ENOENT'})
  await assert.rejects(stat(thumbnail),{code:'ENOENT'})
  const after=await threadCollection('mock','17')
  assert.equal(after.items[movie.fileId],undefined)
  assert.equal(after.items[mirror.fileId],undefined)
  assert.equal(after.singles[share.fileId],undefined)
  assert.equal(after.items[song.fileId].state,'saved')
  assert.equal(after.items[bad.fileId].state,'failed')
  assert.equal(await queue(movie),1)
  await processNext()
  assert.equal((await list()).length,2)
  await deleteThreadFile(selection(track,2))
  const last=(await list())[0]
  assert.equal((await deleteThreadFile(selection(last,1))).remaining,0)
  assert.equal(await current(),null)
  assert.equal((await threadCollection('mock','17')).slug,undefined)
  assert.equal((await threadCollection('mock','22')).count,1)
  assert.equal(await db.libraryNovel.count(),1)
  assert.ok((await readFile(otherPage.imagePath)).equals(png))
  assert.equal((await readdir(resolve(root,'archives'))).filter(name=>name.includes('.removing-')).length,0)
  console.log('PASS thread file deletion, rollback, mirrors, re-save and isolated final cleanup')
  async function queueThreadMediaAfterNewPost(){
    offerThreadMedia(manifest,{...thread,id:'22',title:'Other topic',posts:[{...thread.posts[0],parts:[image]}]})
    const added=await queueThreadMedia('mock','22',[image.saveId])
    await processNext()
    assert.equal(await db.novel.count(),2)
    assert.equal((await threadCollection('mock','22')).count,1)
    return added
  }
})
