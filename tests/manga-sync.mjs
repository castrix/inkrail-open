// Run in a fresh process with node --import tsx --test tests/manga-sync.mjs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { createError } from 'h3'

test('manual manga sync downloads the difference, deduplicates concurrent checks and leaves scheduling alone', async () => {
  const root = await mkdtemp(resolve(tmpdir(),'inkrail-sync-'))
  const database = resolve(root, 'test.db')
  await writeFile(database, '')
  Object.assign(process.env,{DATA_DIR:root,DATABASE_URL:'file:'+database.replaceAll('\\','/'),INKRAIL_DISABLE_BACKGROUND_JOBS:'true',INKRAIL_WORKER_TOKEN:'fixture'})
  execFileSync(process.execPath,['node_modules/prisma/build/index.js','db','push','--skip-generate'],{windowsHide:true})
  const source='sample', url='https://example.invalid/story'
  const story=(size) => ({
    titleOriginal:'Cedar',sourceNovelId:'cedar',sourceSite:source,sourceUrl:url,indexUrl:url,
    pages:Array.from({length:size},(_,n)=>({sourcePageId:'p'+n,position:n+1,sourceUrl:url+'/'+n,thumbnailUrl:url+'/'+n})),
    mangaChapters:Array.from({length:size},(_,n)=>({sourceChapterId:'c'+n,position:n+1,titleOriginal:'Chapter '+(n+1),sourcePageIds:['p'+n]}))
  })
  let current=story(2), calls=0
  const host=createServer(async(req,res)=>{
    let body=''
    for await(const part of req) body+=part
    const {method}=JSON.parse(body)
    if(method==='metadata') calls++
    const answer=method==='list' ? [{id:source,version:'1',mediaType:'MANGA',sourceLanguage:'en',contentRating:'SAFE',capabilities:['pages']}] : current
    res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(answer))
  })
  await new Promise(ok=>host.listen(0,'127.0.0.1',ok))
  process.env.INKRAIL_CORE_URL='http://127.0.0.1:'+host.address().port
  Object.assign(globalThis,{defineEventHandler:f=>f,createError,getRouterParam:event=>event.slug})
  const {default:db}=await import('../server/lib/prisma.ts')
  try {
    const {default:sync}=await import('../server/api/manga/[slug]/sync.post.ts')
    const {savedMangaDirectory,saveMangaDirectory}=await import('../server/services/library-manga-chapters.ts')
    const {mangaChapters,pages,...meta}=story(1)
    const title=await db.novel.create({data:{...meta,slug:'cedar',coverPath:'already-saved',mediaType:'MANGA',libraryEntries:{create:{library:{create:{name:'Weekends'}}}}}})
    await assert.rejects(sync(title),error=>error.statusCode===409)
    assert.equal(calls,0)
    const {indexedManga,fetchSourceMetadata}=await import('../server/services/sources.ts')
    current=story(1)
    assert.equal((await indexedManga(source,'cedar','1')).mangaChapters.length,1)
    current=story(2)
    await saveMangaDirectory(title,story(1))
    const [a,b]=await Promise.all([sync(title),sync(title)])
    assert.deepEqual(a,{added:1,queued:1,total:2})
    assert.deepEqual(a,b)
    assert.equal((await indexedManga(source,'cedar','1')).mangaChapters.length,2)
    assert.equal((await fetchSourceMetadata(source,'cedar')).mangaChapters.length,2)
    assert.equal(calls,2)
    assert.deepEqual((await db.mangaPage.findMany()).map(p=>p.sourcePageId),['p1'])
    assert.equal(await db.scrapeJob.count(),1)
    assert.equal(await db.novelSyncSchedule.count(),0)
    assert.equal((await savedMangaDirectory(title)).mangaChapters.length,2)
    assert.deepEqual(await sync(title),{added:0,queued:0,total:2})
    const schedule=await db.novelSyncSchedule.create({data:{novelId:title.id,enabled:false,timezone:'UTC',localTime:'06:00',nextRunAt:new Date('2031-01-01T06:00:00Z')}})
    current={...story(3),mangaChapters:[]}
    await assert.rejects(sync(title))
    assert.equal((await savedMangaDirectory(title)).mangaChapters.length,2)
    current=story(3)
    assert.deepEqual(await sync(title),{added:1,queued:1,total:3})
    assert.equal(await db.scrapeJob.count(),2)
    assert.deepEqual(await db.novelSyncSchedule.findUnique({where:{id:schedule.id}}),schedule)
  }finally{
    host.closeAllConnections()
    host.close()
    await db.$disconnect()
    await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:150})
  }
})
