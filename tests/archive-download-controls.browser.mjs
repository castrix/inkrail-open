// node tests/archive-download-controls.browser.mjs [production output folder]
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { spawn, execFileSync } from 'node:child_process'
import { createServer } from 'node:net'
import { mkdir, mkdtemp, writeFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { PrismaClient } from '@prisma/client'
import { chromium } from 'playwright'

const dir = await mkdtemp(join(tmpdir(),'inkrail-archive-controls-'))
const dbFile = join(dir,'data.db')
const root = join(dir,'archives')
const video = join(root,'c'+'1'.repeat(24)+'.mp4')
const bundle = join(root,'c'+'2'.repeat(24)+'.archive')
const forumFiles = [join(root,'c'+'3'.repeat(24)+'.jpg'),join(root,'c'+'4'.repeat(24)+'.jpg')]
const shelfVideo = join(root,'c'+'5'.repeat(24)+'.mp4')
const socket = createServer()
await new Promise(resolve => socket.listen(0,'127.0.0.1',resolve))
const { port } = socket.address()
await new Promise(resolve => socket.close(resolve))
const base = 'http://127.0.0.1:'+port
const password = randomBytes(16).toString('hex')
const env={...process.env, DATA_DIR:dir, DATABASE_URL:'file:'+dbFile.replaceAll('\\','/'),
  HOST:'127.0.0.1', PORT:String(port), NITRO_HOST:'127.0.0.1', NITRO_PORT:String(port),
  OWNER_PASSWORD:password, OWNER_SESSION_SECRET:randomBytes(32).toString('hex'), NUXT_AUTH_BYPASS:'false',
  INKRAIL_DISABLE_BACKGROUND_JOBS:'true', CHECKPOINT_DISABLE:'1', INKRAIL_BAIDU_ADAPTER:'off',
  INKRAIL_R2_PROFILE:'', INKRAIL_R2_ENDPOINT:'https://00000000000000000000000000000000.r2.cloudflarestorage.com',
  INKRAIL_R2_BUCKET:'archive-fixtures', INKRAIL_R2_ACCESS_KEY_ID:'fixture', INKRAIL_R2_SECRET_ACCESS_KEY:'fixture'}
let app, browser, db
try {
  await mkdir(root)
  await Promise.all([writeFile(video,'fixture video'),writeFile(bundle,'fixture archive'),writeFile(dbFile,''),writeFile(shelfVideo,'fixture shelf video'),...forumFiles.map(f=>writeFile(f,'fixture photo'))])
  execFileSync(process.execPath,['node_modules/prisma/build/index.js','db','push','--skip-generate'], {env,windowsHide:true,stdio:'pipe'})
  db = new PrismaClient({datasourceUrl:env.DATABASE_URL})
  const shelf = await db.library.create({data:{name:'Archive fixture',isDefault:true}})
  await db.novel.create({data:{slug:'fixture-novel',sourceSite:'twkan',sourceNovelId:'fixture-novel',sourceUrl:'https://synthetic.invalid/novel',
    indexUrl:'https://synthetic.invalid/novel',titleOriginal:'Fixture novel',mediaType:'NOVEL',libraryEntries:{create:{libraryId:shelf.id}}}})
  for (const [slug,file,items] of [['archive-video',video,['video.mp4']],['archive-mixed',bundle,['picture.jpg','clip.mp4']],['archive-shelf-video',shelfVideo,['shelf.mp4']]]) {
    await db.novel.create({data:{slug,sourceSite:'archive',sourceNovelId:slug,sourceUrl:'https://synthetic.invalid/post',indexUrl:'https://synthetic.invalid/post',
      titleOriginal:slug,mediaType:'MANGA',libraryEntries:{create:{libraryId:shelf.id}},
      mangaPages:{create:items.map((name,i)=>({position:i+1,sourcePageId:name,sourceUrl:'https://synthetic.invalid/post',
        imagePath:items.length===1?file:'archive:'+JSON.stringify({path:file,entry:name}),downloadStatus:'COMPLETED'}))}}})
  }
  const forum = await db.novel.create({data:{slug:'archive-thread',sourceSite:'archive',sourceNovelId:'forum:simpcity:123',
    sourceUrl:'https://synthetic.invalid/thread',indexUrl:'https://synthetic.invalid/thread',titleOriginal:'Synthetic thread',mediaType:'MANGA',
    libraryEntries:{create:{libraryId:shelf.id}},
    mangaPages:{create:forumFiles.map((file,i)=>({position:i+1,sourcePageId:'post-'+String(i+1).repeat(64)+'-'+'3'.repeat(64)+'-1-10-1-1.jpg',
      sourceUrl:'https://synthetic.invalid/thread',imagePath:file,downloadStatus:'COMPLETED'}))}}})
  const mock = join(dir,'mock-r2.mjs')
  await writeFile(mock, `
    const native = globalThis.fetch
    globalThis.fetch = (request, init) => {
      const destination = new URL(typeof request === 'string' ? request : request.url)
      if (destination.hostname !== '00000000000000000000000000000000.r2.cloudflarestorage.com') return native(request, init)
      if (request.method !== 'HEAD') return Promise.resolve(new Response(null, {status:403}))
      if (destination.pathname.endsWith('/inkrail/archives/c${'2'.repeat(24)}.archive'))
        return Promise.resolve(new Response(null,{status:200,headers:{'content-length':'15',etag:'fixture'}}))
      return Promise.resolve(new Response(null,{status:404}))
    }
  `)
  app = spawn(process.execPath,['--import='+pathToFileURL(mock).href,resolve(process.argv[2]||'.output','server','index.mjs')],{env,windowsHide:true,stdio:['ignore','inherit','inherit']})
  const anon = await (async()=>{ for(let i=0;i<100;i++){
    try { return await fetch(base+'/api/archives/download-file?novelId=x') } catch {}
    await new Promise(resolve=>setTimeout(resolve,200))
  } throw Error('App never started') })()
  assert.equal(anon.status,401)
  browser = await chromium.launch()
  const context = await browser.newContext({viewport:{width:402,height:874},hasTouch:true,isMobile:true})
  const login = await context.request.post(base+'/api/auth/login',{data:{password}})
  assert.equal(login.status(),200)
  const page = await context.newPage()
  await page.goto(base+'/sources/archive',{waitUntil:'domcontentloaded'})
  await page.getByRole('textbox',{name:'Post or archive URL'}).fill('https://x.com/sample/status/123456')
  await page.getByRole('switch',{name:'Keep this download offline only'}).check()
  await page.getByRole('button',{name:'Download',exact:true}).click()
  await page.getByText('Download queued as Offline only.').waitFor()
  const queued = await db.scrapeJob.findFirstOrThrow({where:{type:'DOWNLOAD_ARCHIVE'}})
  assert.equal(JSON.parse(queued.payload).offlineOnly,true)
  await page.goto(base+'/manga/archive-video',{waitUntil:'domcontentloaded'})
  const videoRow = await db.novel.findUniqueOrThrow({where:{slug:'archive-video'},include:{mangaPages:true}})
  const selection = {novelId:videoRow.id,pageId:videoRow.mangaPages[0].id,sourcePageId:'video.mp4',expectedItems:1,expectedTotal:1}
  const policy = await context.request.patch(base+'/api/archives/download-file',{data:{...selection,offlineOnly:true}})
  assert.equal(policy.status(),200)
  assert.equal((await (await context.request.get(base+'/api/archives/download-file?novelId='+videoRow.id)).json()).downloads[0].offlineOnly,true)
  const titleBadges = page.locator('.overview [aria-label="Storage status"]')
  if (process.env.VERIFY_INLINE_STORAGE === '1') {
    await page.reload({waitUntil:'domcontentloaded'})
    await titleBadges.getByText('Offline only',{exact:true}).waitFor()
    assert.equal(await page.getByRole('dialog').count(),0)
  }
  const titleActions = page.getByRole('group',{name:'Library and download actions'})
  await titleActions.getByRole('button',{name:'Storage',exact:true}).click()
  const storageDialog = page.getByRole('dialog',{name:'Storage'})
  await storageDialog.getByText('Offline only',{exact:true}).waitFor()
  assert.equal(await storageDialog.getByText('Offline only',{exact:true}).locator('svg').count(),1)
  assert.equal(await storageDialog.getByText('Backed up',{exact:true}).count(),0)
  await page.keyboard.press('Escape')
  assert.equal((await context.request.get(base+'/api/files?path=archives')).ok(),true)
  assert.equal((await stat(video)).isFile(),true)
  await page.reload({waitUntil:'domcontentloaded'})
  const videoTile = page.getByRole('article').filter({has:page.getByRole('link',{name:'Read from page 1'})})
  const countDelete = page.getByRole('button',{name:'Delete this video download',exact:true})
  await countDelete.locator('../..').getByText('1 downloaded',{exact:true}).waitFor()
  await countDelete.click()
  assert.equal(await page.getByRole('button',{name:'Manage archive downloads'}).count(),0)
  const dialog = page.getByRole('dialog',{name:'Delete video download?'})
  await dialog.getByRole('button',{name:'Cancel',exact:true}).click()
  assert.equal((await stat(video)).isFile(),true)
  await videoTile.getByRole('button',{name:'Delete video download',exact:true}).click()
  await dialog.getByText(/matching Cloudflare R2 backup will be deleted after three days/).waitFor()
  if (process.env.VERIFY_ARCHIVE_UNLIST === '1') await dialog.getByText(/empty title will be removed from your Library/).waitFor()
  await dialog.getByRole('button',{name:'Delete download',exact:true}).click()
  await page.waitForURL(/\/library/)
  await assert.rejects(stat(video),{code:'ENOENT'})
  const retained = await db.novel.findUniqueOrThrow({where:{slug:'archive-video'},include:{libraryEntries:true,mangaPages:true}})
  assert.equal(retained.libraryEntries.length,process.env.VERIFY_ARCHIVE_UNLIST === '1' ? 0 : 1)
  assert.equal(retained.mangaPages.length,0)
  assert.equal(retained.coverPath,null)
  assert.equal((await stat(bundle)).isFile(),true)
  await page.goto(base+'/manga/archive-mixed',{waitUntil:'domcontentloaded'})
  if (process.env.VERIFY_INLINE_STORAGE === '1') {
    await titleBadges.getByText('On device',{exact:true}).waitFor()
    await titleBadges.getByText('Backed up',{exact:true}).waitFor()
    assert.equal(await page.getByRole('dialog').count(),0)
  }
  await page.getByRole('button',{name:'Storage',exact:true}).click()
  assert.equal(await page.getByRole('button',{name:'Delete video download',exact:true}).count(),0)
  await storageDialog.getByText('Backed up',{exact:true}).waitFor()
  assert.equal(await storageDialog.getByText('Backed up',{exact:true}).locator('svg').count(),1)
  await storageDialog.getByRole('button',{name:'Keep offline only',exact:true}).click()
  await page.getByText(/Individual items in a package cannot be excluded separately/).waitFor()
  await page.getByRole('button',{name:'Keep offline only',exact:true}).click()
  await storageDialog.getByText('Offline only',{exact:true}).waitFor()
  await storageDialog.getByText('Backed up',{exact:true}).waitFor()
  if (process.env.VERIFY_INLINE_STORAGE === '1') {
    await titleBadges.getByText('Offline only',{exact:true}).waitFor()
    await titleBadges.getByText('Backed up',{exact:true}).waitFor()
  }
  assert.equal((await stat(bundle)).isFile(),true)
  await page.goto(base+'/manga/archive-thread',{waitUntil:'domcontentloaded'})
  const bulk = page.getByRole('button',{name:'Delete all archive downloads',exact:true})
  assert.equal(await page.getByRole('button',{name:/Delete file .* from post/}).count(),2)
  await bulk.click()
  const bulkDialog = page.getByRole('dialog',{name:'Delete all downloads?'})
  await bulkDialog.getByText(/2 items \(2 downloads\)/).waitFor()
  if (process.env.VERIFY_ARCHIVE_UNLIST === '1') await bulkDialog.getByText(/removes the empty title from your Library/).waitFor()
  await bulkDialog.getByRole('button',{name:'Cancel',exact:true}).click()
  for (const f of forumFiles) assert((await stat(f)).isFile())
  const stale = await context.request.delete(base+'/api/archives/download-file',{data:{novelId:forum.id,revision:'0'.repeat(64)}})
  assert.equal(stale.status(),409)
  for (const f of forumFiles) assert((await stat(f)).isFile())
  await bulk.click()
  await bulkDialog.getByRole('button',{name:'Delete all downloads',exact:true}).click()
  await page.waitForURL(/\/library/)
  for (const f of forumFiles) await assert.rejects(stat(f),{code:'ENOENT'})
  const after = await db.novel.findUniqueOrThrow({where:{id:forum.id},include:{mangaPages:true,libraryEntries:true}})
  assert.equal(after.mangaPages.length,0)
  assert.equal(after.libraryEntries.length,process.env.VERIFY_ARCHIVE_UNLIST === '1' ? 0 : 1)
  assert.equal((await stat(bundle)).isFile(),true)
  const cloudQueue = await db.$queryRawUnsafe('SELECT path FROM InkrailR2Deletion')
  for (const number of ['3','4']) assert(cloudQueue.some(row=>row.path==='archives/c'+number.repeat(24)+'.jpg'))
  if (process.env.VERIFY_INLINE_STORAGE === '1') {
    for (const index of ['/manga/archive-mixed','/novels/fixture-novel']) {
      await page.goto(base+index,{waitUntil:'domcontentloaded'})
      const shelfLink = page.getByRole('navigation',{name:'Breadcrumb'}).getByRole('link',{name:'Archive fixture',exact:true})
      const href = new URL(await shelfLink.getAttribute('href'),base)
      assert.equal(href.searchParams.get('library'),shelf.id)
      assert.equal(href.searchParams.has('media'),false)
      await shelfLink.click()
      await page.getByRole('heading',{name:'Fixture novel',exact:true}).waitFor()
      await page.getByRole('heading',{name:'archive-mixed',exact:true}).waitFor()
      assert([null,'all'].includes(new URL(page.url()).searchParams.get('media')))
    }
  }
  if (process.env.VERIFY_ARCHIVE_UNLIST === '1') {
    await page.goto(base+'/library?library='+shelf.id,{waitUntil:'domcontentloaded'})
    await page.getByRole('button',{name:'Options for archive-shelf-video',exact:true}).click()
    await page.getByRole('button',{name:'Storage',exact:true}).click()
    await storageDialog.getByRole('button',{name:'Delete download',exact:true}).click()
    await page.getByRole('dialog',{name:'Delete download?',exact:true}).getByRole('button',{name:'Delete download',exact:true}).click()
    await page.getByRole('heading',{name:'archive-shelf-video',exact:true}).waitFor({state:'detached'})
    await page.getByRole('heading',{name:'Fixture novel',exact:true}).waitFor()
    await assert.rejects(stat(shelfVideo),{code:'ENOENT'})
  }
  console.log('ARCHIVE_DOWNLOAD_CONTROLS_PASSED')
} finally {
  await browser?.close()
  await db?.$disconnect()
  if(app?.exitCode===null) { app.kill(); await new Promise(resolve=>app.once('exit',resolve)) }
  await rm(dir,{recursive:true,force:true,maxRetries:6})
}
