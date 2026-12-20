// Run the actual handlers against an isolated database. No agent, publisher
// or external download client is contacted.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'

test('Worker cancellation protects related state and honors active requests',async t=>{
  const dir = await mkdtemp(join(tmpdir(),'inkrail-cancel-'))
  const file = join(dir,'test.db')
  Object.assign(process.env,{
    DATA_DIR:dir, DATABASE_URL:'file:'+file.replaceAll('\\','/'),
    INKRAIL_DISABLE_BACKGROUND_JOBS:'true', DICTIONARY_BATCH_SIZE:'3'
  })
  await writeFile(file,'')
  execFileSync(process.execPath,['node_modules/prisma/build/index.js','db','push','--skip-generate'],{windowsHide:true,stdio:'pipe'})
  const {default:db}=await import('../server/lib/prisma.ts')
  const {cancelKey,cancelGroups,cancelJobs,beginJob,finishCancellation,recoverCancellations}=await import('../server/services/job-cancellation.ts')
  const {codexWorker}=await import('../server/services/codex-app-server.ts')
  const agent=codexWorker.run, fetchOriginal=global.fetch
  t.after(async()=>{
    global.fetch=fetchOriginal
    codexWorker.run=agent
    await db.$disconnect()
    await rm(dir,{recursive:true,force:true,maxRetries:4,retryDelay:200})
  })
  const url='https://example.invalid/q'
  await db.novel.create({data:{id:'book',slug:'q',titleOriginal:'Quiet River',indexUrl:url,sourceUrl:url,sourceSite:'qa',sourceNovelId:'q'}})
  const source=join(dir,'chapter.md')
  await writeFile(source,'# Chapter\n\nA chapter.')
  for(const position of [1,2,3]) {
    const id='ch'+position
    await db.chapter.create({data:{id,novelId:'book',sourceChapterId:id,sourceUrl:url+'/'+id,sourcePath:source,sourceHash:'abc',titleOriginal:'Chapter '+position,position,scrapeStatus:'COMPLETED'}})
  }
  const create=(id,type,payload,extra={})=>db.scrapeJob.create({data:{novelId:'book',id,type,payload,total:1,...extra}})
  const job=id=>db.scrapeJob.findUniqueOrThrow({where:{id}})
  const cancel=async id=>{
    const row=await job(id)
    return cancelJobs([row.type],{id,key:cancelKey(row)})
  }
  const status=async id=>(await job(id)).status
  // Stop inside the simulated network request, after the handler starts.
  const requestStop=async(id,signal)=>{
    assert.equal((await cancel(id)).cancellationRequested,1)
    assert.equal(await status(id),'CANCEL_REQUESTED')
    await wait(2600,undefined,{signal})
    assert.fail('Handler did not interrupt its request')
  }
  await t.test('a cancellation during handler startup cannot be undone',async()=>{
    await create('claim','TRANSLATE_METADATA','q',{status:'RUNNING'})
    await cancel('claim')
    assert.equal(await beginJob('claim'),undefined)
    assert.equal(await status('claim'),'CANCELED')
    const old=new Date(Date.now()-100_000)
    await create('crashed','DOWNLOAD_ARCHIVE','{}',{status:'CANCEL_REQUESTED',updatedAt:old})
    await create('fresh','DOWNLOAD_ARCHIVE','{}',{status:'CANCEL_REQUESTED'})
    await recoverCancellations({type:'DOWNLOAD_ARCHIVE'},new Date(Date.now()-45000))
    assert.equal(await status('crashed'),'CANCELED')
    assert.equal(await status('fresh'),'CANCEL_REQUESTED')
    await finishCancellation('fresh')
  })
  await t.test('a canceled scan in a shared turn leaves both siblings alone',async()=>{
    const {processEncyclopediaJob}=await import('../server/services/encyclopedia.ts')
    for(const n of [1,2,3])await create('scan'+n,'EXTRACT_ENTITIES','ch'+n)
    codexWorker.run=async({signal})=>{
      await cancel('scan1')
      await wait(810)
      assert.equal(signal.aborted,false)
      return {text:JSON.stringify({chapters:[1,2,3].map(n=>({chapterId:'ch'+n,entities:[],world:{setting:'',attire:'',quote:''}}))})}
    }
    await processEncyclopediaJob('scan1')
    assert.deepEqual(await Promise.all([1,2,3].map(n=>status('scan'+n))),['CANCELED','COMPLETED','COMPLETED'])
    assert.deepEqual((await db.encyclopediaScan.findMany({orderBy:{chapterId:'asc'}})).map(r=>r.status),['CANCELED','COMPLETED','COMPLETED'])
  })
  await t.test('a running translation interrupts its turn, restoring its prior review output',async()=>{
    const {processTranslationJob,cancelTranslationJobs}=await import('../server/services/translation.ts')
    await create('translation','TRANSLATE_CHAPTER','ch2')
    await db.translation.create({data:{chapterId:'ch2',status:'QUEUED',sourceHash:'abc',outputPath:'earlier.md'}})
    let interrupted=false
    codexWorker.run=async({signal})=>{
      signal.addEventListener('abort',()=>{interrupted=true})
      await requestStop('translation',signal)
    }
    await processTranslationJob('translation')
    const row=await db.translation.findFirstOrThrow({where:{chapterId:'ch2'}})
    assert.equal(row.status,'NEEDS_REVIEW')
    assert.equal(row.outputPath,'earlier.md')
    assert.equal(interrupted,true)
    assert.equal(await status('translation'),'CANCELED')
    await create('reader','TRANSLATE_CHAPTER','ch3')
    await db.translation.create({data:{chapterId:'ch3',status:'QUEUED'}})
    assert.equal((await cancelTranslationJobs({chapterIds:['ch3']})).canceled,1)
    assert.equal((await db.translation.findFirstOrThrow({where:{chapterId:'ch3'}})).status,'NOT_STARTED')
  })
  await t.test('cancel running is scoped to the confirmed attempts',async()=>{
    const rows=[]
    for (const id of ['r1','r2']) rows.push(await create(id,'REPAIR_TRANSLATION',null,{status:'RUNNING'}))
    await create('q1','REPAIR_TRANSLATION',null)
    const {key}=cancelGroups(rows).running
    assert.equal((await cancelJobs(['REPAIR_TRANSLATION'],{group:'running',key})).cancellationRequested,2)
    for (const id of ['r1','r2']) await finishCancellation(id)
    assert.equal(await status('q1'),'PENDING')
    await cancel('q1')
  })
  await t.test('metadata and artwork cancellation interrupt active agent turns',async()=>{
    const {processMetadataJob}=await import('../server/services/translate-novel-metadata.ts')
    await create('meta','TRANSLATE_METADATA','book')
    codexWorker.run=({signal})=>requestStop('meta',signal)
    await processMetadataJob('meta')
    assert.equal(await status('meta'),'CANCELED')
    const {processCharacterImageJob}=await import('../server/services/character-visuals.ts')
    await db.encyclopediaEntry.create({data:{id:'entry',novelId:'book',type:'CHARACTER',originalName:'Example',firstChapterId:'ch1',firstPosition:1}})
    await db.characterVisualProfile.create({data:{id:'profile',novelId:'book',entryId:'entry',firstPosition:1,lastPosition:2,evidenceThroughPosition:1}})
    await db.characterSkin.create({data:{id:'skin',profileId:'profile',introducedAtPosition:1,prompt:'fixture',status:'QUEUED'}})
    await create('art','GENERATE_CHARACTER_IMAGE','skin')
    codexWorker.run=({signal})=>requestStop('art',signal)
    await processCharacterImageJob('art')
    assert.equal(await status('art'),'CANCELED')
    assert.equal((await db.characterSkin.findUniqueOrThrow({where:{id:'skin'}})).status,'PROPOSED')
    assert.equal((await db.characterVisualProfile.findUniqueOrThrow({where:{id:'profile'}})).status,'CANDIDATE')
  })
  await t.test('an archive request aborts before importing the file',async()=>{
    const {processArchiveDownloadJob}=await import('../server/services/archive-download.ts')
    await create('archive','DOWNLOAD_ARCHIVE',JSON.stringify({url:'https://192.0.2.1/book.zip'}),{novelId:null})
    let called=false
    global.fetch=async(_,init)=>{called=true;await requestStop('archive',init.signal)}
    await processArchiveDownloadJob('archive')
    assert.equal(called,true)
    assert.equal(await status('archive'),'CANCELED')
    assert.equal(await db.novel.count(),1)
  })
  await t.test('canceling an extension chapter releases unfinished pages and deleting leaves it downloadable', async () => {
    const { queueExtensionChapters } = await import('../server/services/tachiyomi/chapters.ts')
    const { deleteMangaDownloads } = await import('../server/services/manga-downloads.ts')
    const { mangaPagePath } = await import('../server/services/storage.ts')
    const { mkdir, readFile } = await import('node:fs/promises')
    const { dirname } = await import('node:path')
    const comic = await db.novel.create({data:{slug:'strips',mediaType:'MANGA',sourceSite:'tachi-kei.111',
      sourceNovelId:'44',sourceUrl:url,indexUrl:url,titleOriginal:'Strips'}})
    const novelId = comic.id
    const extension = tachiyomiChapter => JSON.stringify({tachiyomiChapter})
    const chapter = '8685550123370146521'
    const ids = Array.from({length:22}, (_, i) => 'c' + chapter + '.p' + (i+1))
    const file = mangaPagePath(comic,{position:1,sourceUrl:url+'.jpg'})
    await mkdir(dirname(file),{recursive:true})
    await writeFile(file,'saved')
    await db.mangaPage.createMany({data:ids.map((sourcePageId,i) => ({
      novelId,sourcePageId,position:i+1,sourceUrl:url,
      downloadStatus:i<18?'COMPLETED':i===18?'DOWNLOADING':'PENDING',
      imagePath:i<18?mangaPagePath(comic,{position:i+1,sourceUrl:url+'.jpg'}):null
    }))})
    const pages = () => db.mangaPage.findMany({where:{novelId},orderBy:{position:'asc'}})
    await create('stop-strip','DOWNLOAD_MANGA',extension(chapter),{novelId,status:'RUNNING',total:22,progress:18})
    await cancel('stop-strip')
    const metadata = {mangaChapters:[{sourceChapterId:chapter,sourcePageIds:[]}]}
    assert.equal((await queueExtensionChapters(novelId,metadata,[chapter])).queued,0,'no duplicate while canceling')
    assert.equal(await finishCancellation('stop-strip'),true)
    assert.equal((await pages()).filter(p=>p.downloadStatus==='NOT_DOWNLOADED').length,4)
    assert.equal((await pages()).filter(p=>p.downloadStatus==='COMPLETED').length,18)
    assert.equal(await readFile(file,'utf8'),'saved')
    assert.equal((await deleteMangaDownloads(novelId,{sourcePageIds:ids})).removed,18)
    assert.ok((await pages()).every(p=>p.downloadStatus==='NOT_DOWNLOADED' && !p.imagePath))
    await assert.rejects(readFile(file),{code:'ENOENT'})
    assert.equal((await queueExtensionChapters(novelId,metadata,[chapter])).queued,1)
    assert.equal((await queueExtensionChapters(novelId,metadata,[chapter])).queued,0)
    assert.equal(await status('stop-strip'),'CANCELED')
  })
  await t.test('cancellation protects sibling chapters and overlapping page or chapter jobs',async()=>{
    const {deleteMangaDownloads}=await import('../server/services/manga-downloads.ts')
    const comic=await db.novel.create({data:{slug:'neighbors',mediaType:'MANGA',sourceSite:'tachi-kei.111',
      sourceNovelId:'45',sourceUrl:url,indexUrl:url,titleOriginal:'Neighbors'}})
    const novelId=comic.id
    const chapter=tachiyomiChapter=>JSON.stringify({tachiyomiChapter})
    const add=(id,payload,status='PENDING')=>create(id,'DOWNLOAD_MANGA',payload,{novelId,status})
    await db.mangaPage.createMany({data:['c12.p1','c12.p2','c123.p1','c123.p2','c12.p3','invalid'].map((id,i)=>({
      id,sourcePageId:id,sourceUrl:url,position:i+1,novelId,downloadStatus:'PENDING',imagePath:i===4?'kept.jpg':null
    }))})
    const states=async()=> (await db.mangaPage.findMany({where:{novelId},orderBy:{position:'asc'}})).map(p=>p.downloadStatus)
    await add('cancel-old',chapter('12'),'FAILED')
    await add('retry-12',chapter('12'),'WAITING_FOR_ACCESS')
    await add('page-selection',JSON.stringify({chapterIds:['c12.p2']}))
    await add('later',chapter('123'),'RUNNING')
    await cancel('cancel-old')
    assert.ok((await states()).every(s=>s==='PENDING'))
    await cancel('retry-12')
    assert.deepEqual(await states(),['NOT_DOWNLOADED','PENDING','PENDING','PENDING','PENDING','PENDING'])
    await cancel('page-selection')
    assert.deepEqual(await states(),['NOT_DOWNLOADED','NOT_DOWNLOADED','PENDING','PENDING','PENDING','PENDING'])
    await assert.rejects(deleteMangaDownloads(novelId,{sourcePageIds:['c123.p1']}),{statusCode:409})
    await assert.rejects(deleteMangaDownloads(novelId,{all:true}),{statusCode:409})
    // A legacy partial cancellation must also be repairable via an idempotent delete.
    await db.mangaPage.update({where:{id:'c12.p1'},data:{downloadStatus:'DOWNLOADING'}})
    assert.equal((await deleteMangaDownloads(novelId,{sourcePageIds:['c12.p1','c12.p2']})).removed,0)
    assert.deepEqual(await states(),['NOT_DOWNLOADED','NOT_DOWNLOADED','PENDING','PENDING','PENDING','PENDING'])
    assert.equal(await status('later'),'RUNNING')
    await cancel('later')
    await finishCancellation('later')
  })
})
