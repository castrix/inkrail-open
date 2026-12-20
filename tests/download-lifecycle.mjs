// Run with node --import tsx --test tests/download-lifecycle.mjs.
// The test uses its own SQLite database, data directory and loopback source.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve, dirname } from 'node:path'
import { execFileSync } from 'node:child_process'

test('managed downloads can be cleared and restored without losing the shelf, progress, or translations', async () => {
  const root = mkdtempSync(resolve(tmpdir(), 'inkrail-download-test-'))
  const database = resolve(root, 'isolated.db')
  writeFileSync(database, '')
  Object.assign(process.env, {
    DATA_DIR: root, DATABASE_URL: 'file:' + database.replaceAll('\\','/'),
    INKRAIL_R2_PROFILE: '', INKRAIL_R2_ENDPOINT: '', INKRAIL_R2_ACCESS_KEY_ID: '', INKRAIL_R2_SECRET_ACCESS_KEY: '', INKRAIL_R2_BUCKET: '',
    INKRAIL_ENABLE_TRANSLATION: 'false', INKRAIL_DISABLE_BACKGROUND_JOBS: 'true', INKRAIL_WORKER_TOKEN: 'fixture'
  })
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js','db','push','--skip-generate'], { windowsHide:true })
  const source = 'trainstories'
  const url = 'https://example.org/book'
  const chapters = [1,2].map(position => ({
    sourceChapterId: String(position), sourceUrl: url + '/' + position, position, titleOriginal: 'Part ' + position, kind: 'MAIN'
  }))
  const metadata = { titleOriginal: 'Night Train', sourceNovelId: 't1', sourceUrl: url, indexUrl: url }
  let verify = true, unavailable = false
  const attempts = []
  const server = createServer(async (req,res) => {
    let body = ''
    for await (const buffer of req) body += buffer
    const {method,params} = JSON.parse(body)
    if (method === 'chapter') attempts.push(params.id)
    if (method === 'chapter' && params.id === '2' && unavailable) {
      res.writeHead(422, {'Content-Type':'application/json'}).end(JSON.stringify({data:{code:'CHAPTER_UNAVAILABLE',message:'This entry is not available for web reading.'}}))
      return
    }
    if (method === 'chapter' && params.id === '3') {
      res.writeHead(502, {'Content-Type':'application/json'}).end(JSON.stringify({data:{code:'SOURCE_REQUEST_FAILED',message:'No chapter text'}}))
      return
    }
    if ((verify && method === 'chapter' && params.id === '2') || method === 'asset' || method === 'torrent') {
      res.writeHead(409, {'Content-Type':'application/json'}).end(JSON.stringify({
        statusCode:409, data:{code:'WAITING_FOR_ACCESS',message:'Verify this source.'}
      }))
      return
    }
    const options = {
      list: [{ id:source, version:'1', sourceLanguage:'id', mediaType:'NOVEL', capabilities:[] }],
      metadata, chapters: { chapters, complete:true, expectedCount:2 },
      chapter: { titleOriginal:'A day on the train', paragraphs:['Just a test.'], publishedAt:null }
    }
    res.writeHead(200, {'Content-Type':'application/json'}).end(JSON.stringify(options[method]))
  })
  await new Promise(ok => server.listen(0, '127.0.0.1', ok))
  process.env.INKRAIL_CORE_URL = 'http://127.0.0.1:' + server.address().port
  const {default: db} = await import('../server/lib/prisma.ts')
  try {
    const {queueNovelDownload,processScrapeJob,processMangaDownloadJob} = await import('../server/services/scraper.ts')
    const {resumeJobs} = await import('../server/services/job-queue.ts')
    const {processTorrentDownloadJob} = await import('../server/services/torrent-download.ts')
    const {deleteNovelDownloads,managedChapterPath} = await import('../server/services/novel-downloads.ts')
    const {deleteMangaDownloads} = await import('../server/services/manga-downloads.ts')
    const {sourceDetails} = await import('../server/services/sources.ts')
    const {mangaPagePath} = await import('../server/services/storage.ts')
    const {removeManagedDownloads} = await import('../server/services/download-files.ts')
    const {novel,job} = await queueNovelDownload(source,'t1')
    assert.equal((await sourceDetails(source,'t1',true)).linkedSlug,novel.slug)
    const all = { all:true }
    await assert.rejects(deleteNovelDownloads(novel.id,all), { statusCode:409 })
    await processScrapeJob(job.id)
    const blocked = await db.scrapeJob.findUniqueOrThrow({where:{id:job.id}})
    assert.equal(blocked.status,'WAITING_FOR_ACCESS')
    assert.equal(blocked.progress,1)
    assert.deepEqual((await db.chapter.findMany({orderBy:{position:'asc'}})).map(ch=>ch.scrapeStatus),['COMPLETED','PENDING'])
    verify = false
    assert.deepEqual(await resumeJobs({category:'novel'}),{resumed:1,skipped:0})
    await processScrapeJob(job.id)
    assert.deepEqual(attempts,['1','2','2'])
    const [first,second] = await db.chapter.findMany({ where:{novelId:novel.id}, orderBy:{position:'asc'} })
    assert.equal(first.scrapeStatus,'COMPLETED')
    const original = readFileSync(first.sourcePath,'utf8')
    const translated = resolve(dirname(first.sourcePath),'translation.md')
    writeFileSync(translated,'Satu hari di kereta.')
    await db.translation.updateMany({where:{chapterId:first.id},data:{outputPath:translated,status:'APPROVED',sourceHash:first.sourceHash}})
    await db.readingProgress.create({data:{novelId:novel.id, chapterId:first.id, position:0.63}})
    await db.bookmark.create({data:{chapterId:first.id, paragraph:1}})
    assert.throws(() => managedChapterPath(novel,{...first,sourcePath:second.sourcePath}), {statusCode:409})
    assert.throws(() => managedChapterPath(novel,{...first,sourcePath:translated}), {statusCode:409})
    assert.equal(managedChapterPath(novel,{...first,position:33}),first.sourcePath)
    await assert.rejects(removeManagedDownloads(async (tx,stage) => {
      await tx.chapter.update({where:{id:first.id},data:{scrapeStatus:'NOT_DOWNLOADED'}})
      await stage(new Set([first.sourcePath]))
      throw Error('simulate a failed commit')
    }),/failed commit/)
    assert.equal(readFileSync(first.sourcePath,'utf8'),original)
    assert.equal((await db.chapter.findUniqueOrThrow({where:{id:first.id}})).scrapeStatus,'COMPLETED')
    assert.deepEqual(await deleteNovelDownloads(novel.id,{sourceChapterIds:['1']}),{removed:1,cleanupFailed:0})
    assert.ok(!existsSync(first.sourcePath))
    assert.ok(existsSync(second.sourcePath))
    assert.ok(existsSync(translated))
    assert.equal((await db.chapter.findUniqueOrThrow({where:{id:first.id}})).scrapeStatus,'NOT_DOWNLOADED')
    assert.equal((await deleteNovelDownloads(novel.id,all)).removed,1)
    assert.equal((await deleteNovelDownloads(novel.id,all)).removed,0)
    assert.ok(!existsSync(second.sourcePath))
    assert.equal(await db.libraryNovel.count({where:{novelId:novel.id}}),1)
    assert.equal(await db.bookmark.count({where:{chapterId:first.id}}),1)
    assert.equal((await db.readingProgress.findUniqueOrThrow({where:{novelId:novel.id}})).position,0.63)
    const retry = await queueNovelDownload(source,'t1',['1'])
    assert.equal(retry.queued,1)
    await processScrapeJob(retry.job.id)
    assert.equal(readFileSync(first.sourcePath,'utf8'),original)
    assert.equal((await db.translation.findFirstOrThrow({where:{chapterId:first.id}})).status,'APPROVED')
    assert.equal(readFileSync(translated,'utf8'),'Satu hari di kereta.')
    assert.ok(!existsSync(second.sourcePath))

    const manga = await db.novel.create({data:{...metadata,mediaType:'MANGA',sourceSite:'sample',slug:'demo'}})
    const path = mangaPagePath(manga,{position:1,sourceUrl:url + '.jpg'})
    mkdirSync(dirname(path), {recursive:true})
    writeFileSync(path,'fixture')
    const photo = await db.mangaPage.create({data:{novelId:manga.id,position:1,sourcePageId:'p1',sourceUrl:url,imagePath:path,downloadStatus:'COMPLETED'}})
    await assert.rejects(deleteNovelDownloads(manga.id,all), {statusCode:404})
    await assert.rejects(deleteMangaDownloads(novel.id,all), {statusCode:404})
    assert.deepEqual(await deleteMangaDownloads(manga.id,all), {removed:1,cleanupFailed:0})
    assert.ok(!existsSync(path))
    assert.equal((await db.mangaPage.findUniqueOrThrow({where:{id:photo.id}})).downloadStatus,'NOT_DOWNLOADED')
    assert.ok(existsSync(first.sourcePath))

    await db.chapter.create({data:{novelId:novel.id,position:3,sourceChapterId:'3',sourceUrl:url+'/3',titleOriginal:'Three',scrapeStatus:'FAILED'}})
    const whole = await db.scrapeJob.create({data:{type:'SCRAPE_CHAPTERS',novelId:novel.id,total:1,progress:4}})
    await processScrapeJob(whole.id)
    const partial = await db.scrapeJob.findUniqueOrThrow({where:{id:whole.id}})
    assert.equal(partial.status,'PARTIAL')
    assert.equal(partial.progress,1)
    assert.equal(partial.total,2)
    assert.equal(attempts.at(-1),'3')
    assert.equal((await db.chapter.findUniqueOrThrow({where:{id:second.id}})).scrapeStatus,'NOT_DOWNLOADED')

    // A publisher restriction must not pause the source, generate a false
    // download or cause overlapping jobs to keep retrying the same chapter.
    unavailable = true
    const selected = (chapterIds) => db.scrapeJob.create({data:{type:'SCRAPE_CHAPTERS',novelId:novel.id,payload:JSON.stringify({chapterIds})}})
    const mixed = await selected([first.id,second.id])
    const duplicate = await selected([second.id])
    const before = attempts.length
    await db.chapter.update({where:{id:second.id},data:{scrapeStatus:'PENDING'}})
    await processScrapeJob(mixed.id)
    await processScrapeJob(duplicate.id)
    assert.deepEqual(attempts.slice(before),['2'])
    const restricted = await db.chapter.findUniqueOrThrow({where:{id:second.id}})
    assert.equal(restricted.scrapeStatus,'UNAVAILABLE')
    assert.equal(restricted.sourcePath,null)
    const summary = (id) => db.scrapeJob.findUniqueOrThrow({where:{id},select:{status:true,total:true,progress:true}})
    assert.deepEqual(await summary(mixed.id),{status:'COMPLETED_WITH_SKIPS',total:2,progress:1})
    assert.deepEqual(await summary(duplicate.id),{status:'UNAVAILABLE',total:1,progress:0})
    assert.equal((await resumeJobs({id:duplicate.id})).resumed,0)
    assert.equal((await queueNovelDownload(source,'t1')).queued,0)
    unavailable = false
    const recheck = await queueNovelDownload(source,'t1',['2'])
    assert.equal(recheck.queued,1)
    await processScrapeJob(recheck.job.id)
    assert.equal((await summary(recheck.job.id)).status,'COMPLETED')
    assert.equal((await db.chapter.findUniqueOrThrow({where:{id:second.id}})).scrapeStatus,'COMPLETED')
    assert.equal(readFileSync(first.sourcePath,'utf8'),original)

    const pageJob = await db.scrapeJob.create({data:{type:'DOWNLOAD_MANGA',novelId:manga.id,payload:JSON.stringify({chapterIds:[photo.id]})}})
    await processMangaDownloadJob(pageJob.id)
    assert.equal((await db.scrapeJob.findUniqueOrThrow({where:{id:pageJob.id}})).status,'WAITING_FOR_ACCESS')
    assert.equal((await db.mangaPage.findUniqueOrThrow({where:{id:photo.id}})).downloadStatus,'PENDING')
    const torrent = await db.scrapeJob.create({data:{type:'DOWNLOAD_TORRENT',novelId:manga.id,payload:JSON.stringify({source:'sample',sourceNovelId:'t1'})}})
    await assert.rejects(processTorrentDownloadJob(torrent.id), {code:'WAITING_FOR_ACCESS'})
    assert.equal((await db.scrapeJob.findUniqueOrThrow({where:{id:torrent.id}})).status,'WAITING_FOR_ACCESS')
  } finally {
    server.close()
    await db.$disconnect()
    assert.equal(dirname(resolve(root)), resolve(tmpdir()))
    assert.match(root, /[\\/]inkrail-download-test-[a-z0-9]+$/i)
    rmSync(root,{recursive:true,force:true,maxRetries:5})
  }
})
