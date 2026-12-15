// Isolated native worker benchmark. Loopback requests simulate latency, never a publisher account.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'

test('native queue, directory sync and media downloads use an isolated source', async () => {
  const root = mkdtempSync(resolve(tmpdir(),'inkrail-native-test-'))
  const database = resolve(root,'isolated.db')
  writeFileSync(database,'')
  Object.assign(process.env, {
    DATA_DIR:root, DATABASE_URL:'file:'+database.replaceAll('\\','/'),
    INKRAIL_DISABLE_BACKGROUND_JOBS:'true', INKRAIL_ENABLE_TRANSLATION:'false', INKRAIL_WORKER_TOKEN:'test'
  })
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js','db','push','--skip-generate'],{windowsHide:true})
  const base = 'https://example.invalid/title'
  const metadata = {sourceNovelId:'sample',sourceUrl:base,indexUrl:base,titleOriginal:'Example'}
  const chapter = position => ({
    sourceChapterId:String(position), position, sourceUrl:base+'/'+position,
    titleOriginal:'Chapter '+position, kind:'MAIN'
  })
  let chapters = Array.from({length:1500},(_,i)=>chapter(i+1))
  const novel = 'fixturebook', manga = 'fixturecomic', extension = 'tachi-kei.73'
  let running=0, peak=0, directories=0, block='', errorCode=''
  const lazy = 'fixturechapters', resolved = []
  let total = 335
  const seen = []
  let onPart
  const server = createServer(async(req,res)=>{
    let data=''
    for await(const chunk of req) data+=chunk
    const {method,params,source} = JSON.parse(data)
    const send=(value,code=200)=>res.writeHead(code,{'content-type':'application/json'}).end(JSON.stringify(value))
    if (source === lazy) {
      if (method === 'list') return send([{id:lazy,version:'1',mediaType:'MANGA',sourceLanguage:'en',contentRating:'SAFE',capabilities:['chapterPages','asset']}])
      if (method === 'metadata') return send({...metadata, deferredChapters:true, pages:[],
        mangaChapters:Array.from({length:total},(_,i)=>({...chapter(i+1),sourcePageIds:[]}))})
      if (method === 'chapterPages') {
        resolved.push(params.chapter)
        return send([1,3,4,5,6,7,8,9,10].map((n,i)=>({
          sourcePageId:params.chapter+':'+n,position:i+1,sourceUrl:base+'/'+n+'.jpg',thumbnailUrl:base+'/'+n+'.jpg'
        })))
      }
    }
    if(method==='list') return send([novel,manga].map(id=>({id,version:'1',mediaType:id===novel?'NOVEL':'MANGA',sourceLanguage:'id',capabilities:[]})))
    if(method==='chapterPages' && source===extension) return send(Array.from({length:22}, (_,i)=>({
      sourcePageId:'c'+params.chapter+'.p'+(i+1),position:i+1,sourceUrl:base+'/'+(i+1)+'.jpg'
    })))
    if(method==='metadata' && source===manga && params.id==='external') {
      return send({...metadata,sourceNovelId:'external',pages:[],mangaChapters:[],mangaAvailability:{
        editions:[{language:'fr',sourceNovelId:'external:fr'}],
        externalChapters:[{titleOriginal:'Chapter 1',url:'https://publisher.example/read/1'}]
      }})
    }
    if(method==='metadata' && source===manga && params.id==='bulk') {
      const pages = Array.from({length:3354},(_,i)=>({
        sourcePageId:'release:'+(i+1), position:i+1,
        sourceUrl:base+'/'+(i+1)+'.jpg', thumbnailUrl:base+'/'+(i+1)+'.jpg'
      }))
      return send({...metadata, sourceNovelId:'bulk', pages:pages.reverse()})
    }
    if(method==='metadata')return send(metadata)
    if(method==='chapters'){
      directories++
      return send({chapters,complete:true,expectedCount:chapters.length})
    }
    const part=method==='asset' ? params.url.split('/').pop().split('.')[0] : params.id
    running++; peak=Math.max(peak,running); seen.push(part)
    if (onPart) await onPart(part)
    await wait(part===block ? 8 : part==='1' ? 120 : 80)
    running--
    if(part===block) {
      const statusCode=errorCode==='RATE_LIMITED'?429:409
      return send({statusCode,data:{code:errorCode,message:errorCode,origin:'source',retryAt:Date.now()+30000}},statusCode)
    }
    if(method==='asset'){
      if (source===extension) return send({base64:Buffer.from('test image '+part).toString('base64')})
      assert.equal(req.headers.accept,'application/octet-stream')
      const bytes=Buffer.alloc(128*1024,Number(part))
      // A previous host can still return the legacy JSON response.
      if(part==='2') return send({base64:bytes.toString('base64')})
      return res.writeHead(200,{'content-type':'application/octet-stream'}).end(bytes)
    }
    send({titleOriginal:'Chapter '+part, paragraphs:['Content for '+part], publishedAt:null})
  })
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
  process.env.INKRAIL_CORE_URL='http://127.0.0.1:'+server.address().port
  const {default:db}=await import('../server/lib/prisma.ts')
  try {
    const {queueNovelDownload,processMangaDownloadJob,processScrapeJob,syncSourceDirectory}=await import('../server/services/scraper.ts')
    const {setDownloadSettings}=await import('../server/services/download-settings.ts')
    const {sourceDetails}=await import('../server/services/sources.ts')
    const {resumeJobs}=await import('../server/services/job-queue.ts')
    const {jobLog}=await import('../server/services/job-log.ts')
    const {cancelJobs,cancelKey}=await import('../server/services/job-cancellation.ts')
    for (const source of [manga,novel]) await setDownloadSettings(source,false)
    const clock=async (label,fn)=>{
      const t=performance.now()
      peak=0; seen.length=0
      const result=await fn()
      console.log(label, Math.round(performance.now()-t)+'ms', 'max simultaneous:',peak)
      return result
    }
    const getJob=id=>db.scrapeJob.findUniqueOrThrow({where:{id}})
    const jobFor=(novelId,ids,type)=>db.scrapeJob.create({data:{type,novelId,total:ids.length,payload:JSON.stringify({chapterIds:ids})}})
    const compact=await sourceDetails(novel,'sample',true,true)
    const full=await sourceDetails(novel,'sample')
    assert.ok('chapters' in compact && 'chapters' in full)
    assert.equal(compact.chapters[0].sourceUrl,undefined)
    assert.equal(full.chapters[0].sourceUrl,base+'/1')
    assert.equal(compact.chapters[1499].sourceChapterId,full.chapters[1499].sourceChapterId)
    const book=await clock('Queue 1500',()=>queueNovelDownload(novel,'sample'))
    assert.equal(book.queued,1500)
    const {sourceResultLocalStatuses}=await import('../server/services/source-result-state.ts')
    const checkStatus=site=>sourceResultLocalStatuses(site,['sample','sample',"non-existent'"])
    assert.deepEqual([...(await checkStatus(novel))],[['sample','Bookmarked']])
    assert.equal((await checkStatus(manga)).size,0)
    assert.equal(directories,1)
    assert.equal((await queueNovelDownload(novel,'sample',['1'])).queued,0)
    assert.equal(directories,1)
    const sync=await clock('Unchanged sync 1500',()=>syncSourceDirectory(novel,'sample'))
    assert.equal(sync.queued,0)
    assert.equal(directories,2)
    chapters.push(chapter(1501))
    const changed=await syncSourceDirectory(novel,'sample')
    assert.equal(changed.queued,1)
    assert.equal(changed.added,1)
    assert.equal(directories,3)
    chapters.push(chapter(1502))
    const fresh=await queueNovelDownload(novel,'sample',['1502'])
    assert.equal(fresh.queued,1)
    assert.equal(directories,4)
    await db.scrapeJob.deleteMany({where:{id:{in:[changed.job.id,fresh.job.id]}}})
    await db.scrapeJob.delete({where:{id:book.job.id}})
    const ids=book.chapters.slice(0,16).map(c=>c.id)
    const task=await jobFor(book.novel.id,ids,'SCRAPE_CHAPTERS')
    await clock('16 chapters',()=>processScrapeJob(task.id))
    assert.equal(peak,3)
    assert.equal(new Set(seen).size,16)
    assert.equal((await getJob(task.id)).status,'COMPLETED')
    assert.equal((await getJob(task.id)).progress,16)
    assert.equal((await checkStatus(novel)).get('sample'),'Downloaded')
    const comic=await db.novel.create({data:{...metadata,sourceSite:manga,mediaType:'MANGA',slug:'fixture-comic'}})
    const pages=await db.mangaPage.createManyAndReturn({data:Array.from({length:16},(_,i)=>({
      novelId:comic.id,sourcePageId:String(i+1),position:i+1,sourceUrl:base+'/'+(i+1)+'.jpg',downloadStatus:'PENDING'
    }))})
    const pageTask=await jobFor(comic.id,pages.map(p=>p.id),'DOWNLOAD_MANGA')
    await clock('16 images',()=>processMangaDownloadJob(pageTask.id))
    assert.equal(peak,4)
    assert.equal(new Set(seen).size,16)
    const completed=await getJob(pageTask.id)
    assert.equal(completed.progress,16)
    assert.equal((await checkStatus(manga)).get('sample'),'Downloaded')
    assert.equal(completed.status,'COMPLETED')
    const saved=await db.mangaPage.findMany({orderBy:{position:'asc'}})
    for(const p of saved) {
      assert.equal(p.downloadStatus,'COMPLETED')
      assert.equal(readFileSync(p.imagePath)[0],p.position)
    }
    assert.equal((await db.novel.findUnique({where:{id:comic.id}})).coverPath,saved[0].imagePath)
    assert.equal(running,0)

    for(const reason of ['WAITING_FOR_ACCESS','RATE_LIMITED']) {
      await db.mangaPage.updateMany({data:{downloadStatus:'PENDING'}})
      const retryTask=await jobFor(comic.id,pages.map(p=>p.id),'DOWNLOAD_MANGA')
      block='3'; errorCode=reason
      await clock(reason,()=>processMangaDownloadJob(retryTask.id))
      assert.equal(running,0)
      const paused=await getJob(retryTask.id)
      const done=await db.mangaPage.count({where:{downloadStatus:'COMPLETED'}})
      assert.equal(paused.status,reason)
      const log = await jobLog(retryTask.id)
      assert.equal(log.pacing,false)
      assert.equal(log.current.status,reason)
      if(reason==='RATE_LIMITED') assert.match(log.current.message,/Page 3 · Source returned HTTP 429.*Cooldown until .*WIB/)
      assert.deepEqual(log.previous,[])
      assert.equal(paused.progress,done)
      assert.ok(done>0 && done<16)
      assert.equal(await db.mangaPage.count({where:{downloadStatus:'PENDING'}}),16-done)
      block=''
      assert.equal((await resumeJobs({id:retryTask.id})).resumed,1)
      await clock('Resume images',()=>processMangaDownloadJob(retryTask.id))
      assert.equal(seen.length,16-done)
      assert.ok(!seen.includes('1'))
      assert.equal((await getJob(retryTask.id)).progress,16)
      const after=await jobLog(retryTask.id)
      assert.equal(after.current.status,'COMPLETED')
      assert.deepEqual(after.previous,[log.current])
    }
    const nextIds=book.chapters.slice(16,24).map(c=>c.id)
    const nextTask=await jobFor(book.novel.id,nextIds,'SCRAPE_CHAPTERS')
    block='19';errorCode='WAITING_FOR_ACCESS'
    await processScrapeJob(nextTask.id)
    assert.equal((await getJob(nextTask.id)).status,'WAITING_FOR_ACCESS')
    assert.equal(await db.chapter.count({where:{scrapeStatus:'DOWNLOADING'}}),0)
    assert.equal(running,0)
    block=''
    assert.equal((await resumeJobs({id:nextTask.id})).resumed,1)
    await setDownloadSettings(novel,true)
    await clock('Paced resume',()=>processScrapeJob(nextTask.id))
    assert.equal(peak,1)
    assert.equal((await getJob(nextTask.id)).progress,8)
    assert.ok(!seen.includes('17'))

    // Cancel while several real transfers overlap. In-flight items can finish,
    // and the next queue request must fetch only the remaining items.
    for (const gallery of [true,false]) {
      const ids=gallery ? pages.map(p=>p.id) : book.chapters.slice(24,40).map(c=>c.id)
      const type=gallery?'DOWNLOAD_MANGA':'SCRAPE_CHAPTERS'
      if (gallery) await db.mangaPage.updateMany({data:{downloadStatus:'PENDING',imagePath:null}})
      else await setDownloadSettings(novel,false)
      const task=await jobFor(gallery?comic.id:book.novel.id,ids,type)
      const process=gallery?processMangaDownloadJob:processScrapeJob
      let response
      onPart=async part=>{
        if (part!==(gallery?'2':'26')) return
        const job=await getJob(task.id)
        response=await cancelJobs([type],{id:job.id,key:cancelKey(job)})
      }
      await clock('Stop '+type,()=>process(task.id))
      onPart=undefined
      assert.equal(response.cancellationRequested,1)
      const stopped=await getJob(task.id)
      assert.equal(stopped.status,'CANCELED')
      assert.equal(stopped.progress,seen.length)
      assert.ok(stopped.progress>0&&stopped.progress<ids.length)
      assert.equal(running,0)
      const missing=gallery
        ? await db.mangaPage.count({where:{id:{in:ids},downloadStatus:'NOT_DOWNLOADED'}})
        : await db.chapter.count({where:{id:{in:ids},scrapeStatus:'NOT_DOWNLOADED'}})
      assert.equal(missing,ids.length-stopped.progress)
      assert.equal((await resumeJobs({id:task.id})).resumed,0)
      await process(task.id)
      assert.equal((await getJob(task.id)).status,'CANCELED')
      assert.equal(seen.length,stopped.progress)
    }

    // A scheduled download may use a language name instead of an ISO code.
    // Exercise the same directory, download, translation and resume handlers as production.
    await db.novel.update({ where:{id:book.novel.id}, data:{targetLanguage:'English'} })
    chapters.push(chapter(1503),chapter(1504))
    const {runDueNovelSchedules}=await import('../server/services/scheduler.ts')
    await db.novelSyncSchedule.create({data:{novelId:book.novel.id,nextRunAt:new Date(Date.now()-1000)}})
    process.env.INKRAIL_ENABLE_TRANSLATION='true'
    await Promise.all([runDueNovelSchedules(),runDueNovelSchedules()])
    process.env.INKRAIL_ENABLE_TRANSLATION='false'
    const schedule=await db.novelSyncSchedule.findUniqueOrThrow({where:{novelId:book.novel.id}})
    assert.equal(schedule.lastStatus,'SUCCESS')
    assert.deepEqual(JSON.parse(schedule.lastResult),{added:2,queued:2,total:1504,translateAfterDownload:true})
    assert.ok(schedule.nextRunAt>schedule.lastRunAt)
    assert.equal(await runDueNovelSchedules(),0)
    const scheduled=await db.scrapeJob.findMany({where:{novelId:book.novel.id,type:'SCRAPE_CHAPTERS',status:'PENDING'}})
    assert.equal(scheduled.length,1)
    const daily=scheduled[0]
    assert.equal(JSON.parse(daily.payload).translateAfterDownload,true)
    await processScrapeJob(daily.id)
    assert.equal((await getJob(daily.id)).status,'COMPLETED')
    const {queueNovelTranslations}=await import('../server/services/translation.ts')
    const dailyIds=JSON.parse(daily.payload).chapterIds
    const activeTranslations=ids=>db.scrapeJob.findMany({where:{type:'TRANSLATE_CHAPTER',payload:{in:ids},status:'PENDING'}})
    assert.equal((await activeTranslations(dailyIds)).length,2)
    assert.equal(await db.translation.count({where:{chapterId:{in:dailyIds},targetLanguage:'English',status:'QUEUED'}}),2)
    // Canceling one foreground job must release its corresponding translation only.
    const target=(await activeTranslations(dailyIds))[0]
    await db.translation.create({data:{chapterId:target.payload,targetLanguage:'id',status:'FAILED'}})
    await cancelJobs(['TRANSLATE_CHAPTER'],{id:target.id,key:cancelKey(target)})
    const translationFor=language=>db.translation.findUniqueOrThrow({where:{chapterId_targetLanguage:{chapterId:target.payload,targetLanguage:language}}})
    assert.equal((await translationFor('English')).status,'NOT_STARTED')
    assert.equal((await translationFor('id')).status,'FAILED')
    await db.translation.update({where:{id:(await translationFor('English')).id},data:{status:'APPROVED'}})
    assert.equal(await queueNovelTranslations(book.novel.id,dailyIds),0)
    assert.equal((await translationFor('English')).status,'APPROVED')

    // Old downloads may have an entry only for an obsolete language. Two
    // requests racing to fill the missing target must still create one job.
    const legacyId=book.chapters[0].id
    await db.translation.updateMany({where:{chapterId:legacyId},data:{targetLanguage:'id',status:'APPROVED'}})
    assert.equal(await queueNovelTranslations(book.novel.id,[legacyId],{regenerate:true}),0)
    const results=await Promise.all([1,2].map(()=>queueNovelTranslations(book.novel.id,[legacyId])))
    assert.equal(results[0]+results[1],1)
    assert.equal((await activeTranslations([legacyId])).length,1)
    const legacyRows=await db.translation.findMany({where:{chapterId:legacyId},select:{targetLanguage:true,status:true}})
    assert.deepEqual(new Map(legacyRows.map(row=>[row.targetLanguage,row.status])),new Map([['English','QUEUED'],['id','APPROVED']]))

    // A failed translation handoff must never block the remaining downloads.
    chapters.push(chapter(1505),chapter(1506),chapter(1507))
    const delayed=await syncSourceDirectory(novel,'sample',{translateNewChapters:true})
    const delayedIds=JSON.parse(delayed.job.payload).chapterIds
    await db.$executeRawUnsafe("CREATE TRIGGER fail_queue BEFORE INSERT ON ScrapeJob WHEN NEW.type='TRANSLATE_CHAPTER' BEGIN SELECT RAISE(ABORT, 'Fixture queue offline'); END")
    await processScrapeJob(delayed.job.id)
    await db.$executeRawUnsafe("DROP TRIGGER fail_queue")
    const partial=await getJob(delayed.job.id)
    assert.equal(partial.status,'PARTIAL')
    assert.equal(partial.progress,3)
    assert.match(partial.error,/translation/i)
    assert.equal((await activeTranslations(delayedIds)).length,0)
    assert.equal((await resumeJobs({id:partial.id})).resumed,1)
    seen.length=0
    await processScrapeJob(partial.id)
    assert.equal((await getJob(partial.id)).status,'COMPLETED')
    assert.equal(seen.length,0)
    assert.equal((await activeTranslations(delayedIds)).length,3)
    assert.equal(await queueNovelTranslations(book.novel.id,delayedIds),0)
    assert.equal(await db.scrapeJob.count({where:{type:'EXTRACT_ENTITIES',payload:{in:delayedIds}}}),3)

    // Use the real scheduler and download worker. A past result, a host
    // switch or an already queued job must never overwrite the per-title mode.
    const syncNext=async (preference,hostEnabled,expected)=>{
      chapters.push(chapter(chapters.length+1))
      const before=await db.novelSyncSchedule.update({where:{id:schedule.id},data:{
        nextRunAt:new Date(Date.now()-1000),translateAfterDownload:preference
      }})
      process.env.INKRAIL_ENABLE_TRANSLATION=String(hostEnabled)
      assert.equal(await runDueNovelSchedules(),1)
      const after=await db.novelSyncSchedule.findUniqueOrThrow({where:{id:schedule.id}})
      assert.equal(after.lastStatus,'SUCCESS')
      assert.equal(after.translateAfterDownload,preference)
      assert.equal(after.localTime,before.localTime)
      assert.equal(after.timezone,before.timezone)
      assert.equal(JSON.parse(after.lastResult).translateAfterDownload,expected)
      const tasks=await db.scrapeJob.findMany({where:{novelId:book.novel.id,type:'SCRAPE_CHAPTERS',status:'PENDING'}})
      assert.equal(tasks.length,1)
      const payload=JSON.parse(tasks[0].payload)
      assert.equal(payload.translateAfterDownload,expected)
      assert.equal(payload.chapterIds.length,1)
      // Switching modes now is for the next check, even on an interrupted download.
      await db.novelSyncSchedule.update({where:{id:schedule.id},data:{translateAfterDownload:!preference}})
      await processScrapeJob(tasks[0].id)
      assert.equal((await getJob(tasks[0].id)).status,'COMPLETED')
      const [id]=payload.chapterIds
      assert.equal((await db.chapter.findUniqueOrThrow({where:{id}})).scrapeStatus,'COMPLETED')
      assert.equal((await activeTranslations([id])).length,Number(expected))
      assert.equal(await db.scrapeJob.count({where:{type:'EXTRACT_ENTITIES',payload:id}}),Number(expected))
      assert.equal((await db.translation.findFirstOrThrow({where:{chapterId:id,targetLanguage:'English'}})).status,expected?'QUEUED':'NOT_STARTED')
    }
    await syncNext(false,true,false)
    await syncNext(true,false,false)
    await syncNext(true,true,true)
    process.env.INKRAIL_ENABLE_TRANSLATION='false'

    // Deferred sources only know the source chapter ID when queued. Run
    // the real worker through a partial cancel, deletion, and fresh download.
    const {queueExtensionChapters}=await import('../server/services/tachiyomi/chapters.ts')
    const {deleteMangaDownloads}=await import('../server/services/manga-downloads.ts')
    const deferred=await db.novel.create({data:{...metadata,slug:'extensions',sourceSite:extension,mediaType:'MANGA'}})
    await setDownloadSettings(extension,false)
    const novelId=deferred.id
    const chapterSpec={mangaChapters:[{sourceChapterId:'350',sourcePageIds:[]}]}
    const queue=async()=>{
      assert.equal((await queueExtensionChapters(novelId,chapterSpec,['350'])).queued,1)
      return db.scrapeJob.findFirstOrThrow({where:{novelId,status:'PENDING'}})
    }
    const first=await queue()
    onPart=async part=>{
      if (part!=='18') return
      const target=await getJob(first.id)
      const result=await cancelJobs(['DOWNLOAD_MANGA'],{id:target.id,key:cancelKey(target)})
      assert.equal(result.cancellationRequested,1)
    }
    await clock('Cancel extension chapter at 18/22',()=>processMangaDownloadJob(first.id))
    onPart=undefined
    assert.equal((await getJob(first.id)).status,'CANCELED')
    assert.equal(seen.length,18)
    const rows=await db.mangaPage.findMany({where:{novelId}})
    assert.equal(rows.filter(p=>p.downloadStatus==='COMPLETED').length,18)
    assert.equal(rows.filter(p=>p.downloadStatus==='NOT_DOWNLOADED').length,4)
    assert.equal((await deleteMangaDownloads(novelId,{sourcePageIds:rows.map(p=>p.sourcePageId)})).removed,18)
    assert.equal(await db.mangaPage.count({where:{novelId,downloadStatus:'NOT_DOWNLOADED'}}),22)
    const again=await queue()
    await clock('Redownload extension chapter',()=>processMangaDownloadJob(again.id))
    assert.equal((await getJob(again.id)).status,'COMPLETED')
    assert.equal(peak,1)
    assert.equal(seen.length,22)
    assert.equal(await db.mangaPage.count({where:{novelId,downloadStatus:'COMPLETED'}}),22)

    // An opt-in native source lists every chapter without loading page manifests.
    const { queueSourceDownload, syncMangaChapters } = await import('../server/services/scraper.ts')
    const { readerManifest } = await import('../server/services/reader-manifest.ts')
    const { mangaStreamPage } = await import('../server/services/manga-stream.ts')
    const { savedMangaDirectory } = await import('../server/services/library-manga-chapters.ts')
    await setDownloadSettings(lazy,false)
    const getIndex = () => sourceDetails(lazy,'sample',true,true)
    const index = await getIndex()
    assert.equal(index.deferredChapters,true)
    assert.equal(index.mangaChapters.length,total)
    assert.deepEqual(index.pages,[])
    assert.deepEqual(resolved,[])
    const request = () => queueSourceDownload(lazy,'sample',['335'])
    const queued = await request()
    assert.equal(queued.queued,1)
    assert.equal((await request()).queued,0)
    assert.equal((await savedMangaDirectory(queued.novel)).deferredChapters,true)
    assert.deepEqual(resolved,[])
    const selected = {novelId:queued.novel.id}
    const nextJob = () => db.scrapeJob.findFirstOrThrow({where:{...selected,status:'PENDING'}})
    const pending = await nextJob()
    assert.deepEqual(JSON.parse(pending.payload),{nativeChapter:'335'})
    assert.equal((await getIndex()).activity.chapterStates['335'],'PENDING')
    const open = () => readerManifest({sourceSite:lazy,sourceNovelId:'sample',chapter:'335'})
    const online = await open()
    assert.equal(online.pages.length,9)
    assert.equal(online.pages[1].sourcePageId,'335:3')
    assert.equal(online.pages[1].imageUrl,'/api/manga/stream/fixturechapters/sample/3?chapter=335')
    assert.equal((await mangaStreamPage(lazy,'sample',3,'335')).page.sourcePageId,'335:3')
    assert.deepEqual(resolved,['335'])
    await clock('Native chapter only',()=>processMangaDownloadJob(pending.id))
    assert.equal((await getJob(pending.id)).status,'COMPLETED')
    assert.equal(seen.length,9)
    assert.equal((await getIndex()).mangaChapters.at(-1).saved,9)
    const offline = await readerManifest({slug:queued.novel.slug,chapter:'335'})
    assert.ok(offline.pages.every(page=>page.archived))
    assert.deepEqual(offline.pages.map(p=>p.sourcePageId),online.pages.map(p=>p.sourcePageId))
    assert.deepEqual(resolved,['335'])
    assert.equal((await request()).queued,0)
    const selection={sourcePageIds:offline.pages.map(p=>p.sourcePageId)}
    assert.equal((await deleteMangaDownloads(selected.novelId,selection)).removed,9)
    assert.equal((await getIndex()).mangaChapters.at(-1).saved,0)
    assert.ok((await open()).pages.every(page=>!page.archived))
    await request()
    const retry = await nextJob()
    assert.equal((await cancelJobs(['DOWNLOAD_MANGA'],{id:retry.id,key:cancelKey(retry)})).canceled,1)
    assert.equal((await getIndex()).activity.busy,false)
    assert.equal(await db.mangaPage.count({where:{...selected,downloadStatus:'NOT_DOWNLOADED'}}),9)
    total++
    const mangaSync = await syncMangaChapters(lazy,'sample',index.mangaChapters.map(c=>c.sourceChapterId),queued.novel)
    assert.equal(mangaSync.queued,1)
    assert.deepEqual(JSON.parse((await nextJob()).payload),{nativeChapter:'336'})
    assert.deepEqual(resolved,['335'])

    // External releases can be bookmarked but never queued as empty jobs.
    const external = await sourceDetails(manga,'external',true,true)
    assert.equal(external.mangaAvailability.editions[0].sourceNovelId,'external:fr')
    assert.equal(external.mangaAvailability.externalChapters.length,1)
    assert.deepEqual(external.pages,[])
    await assert.rejects(queueSourceDownload(manga,'external'),{statusCode:409})
    assert.equal(await db.novel.count({where:{sourceSite:manga,sourceNovelId:'external'}}),0)
    const {bookmarkSource}=await import('../server/services/scraper.ts')
    const bookmarked=await bookmarkSource(manga,'external')
    assert.deepEqual((await savedMangaDirectory(bookmarked.novel)).mangaAvailability,external.mangaAvailability)
    assert.equal(await db.scrapeJob.count({where:{novelId:bookmarked.novel.id}}),0)

    // Full native manga exceed the SQLite query batch size. Reversing the
    // manifest also checks that IDs across batches follow reading order.
    const bulk = await db.novel.create({ data: { ...metadata, sourceNovelId:'bulk', sourceSite:manga,
      mediaType:'MANGA', slug:'bulk-comic', coverPath:saved[0].imagePath } })
    const queueAll = () => queueSourceDownload(manga,'bulk')
    const batch = await clock('Queue 3354 manga pages',queueAll)
    assert.equal(batch.queued,3354)
    const bulkPages = await db.mangaPage.findMany({where:{novelId:bulk.id},orderBy:{position:'asc'},select:{id:true,position:true}})
    assert.deepEqual(JSON.parse(batch.job.payload).chapterIds,bulkPages.map(p=>p.id))
    assert.equal((await queueAll()).queued,0)
    assert.equal(await db.scrapeJob.count({where:{novelId:bulk.id}}),1)
    // Resume from two remaining pages without fetching the entire fixture.
    await db.mangaPage.updateMany({where:{novelId:bulk.id,position:{gt:2}},data:{downloadStatus:'COMPLETED',imagePath:saved[0].imagePath}})
    await db.scrapeJob.update({where:{id:batch.job.id},data:{status:'PAUSED'}})
    assert.equal((await resumeJobs({id:batch.job.id})).resumed,1)
    assert.equal((await getJob(batch.job.id)).progress,3352)
    await clock('Finish bulk manga',()=>processMangaDownloadJob(batch.job.id))
    assert.deepEqual(seen,['1','2'])
    assert.equal((await getJob(batch.job.id)).progress,3354)
    assert.equal((await getJob(batch.job.id)).status,'COMPLETED')
    assert.equal((await queueAll()).queued,0)
  } finally {
    await db.$disconnect()
    server.closeAllConnections()
    await new Promise(ok=>server.close(ok))
    rmSync(root,{recursive:true,force:true,maxRetries:6,retryDelay:200})
  }
})
