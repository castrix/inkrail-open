// node --import tsx tests/forum-archive.browser.mjs [build directory]
import ffmpeg from 'ffmpeg-static'
import sharp from 'sharp'
import { archiveCommand } from '../server/services/archive-files.ts'
// Everything including the owner login, database and site is disposable.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { spawn, execFileSync } from 'node:child_process'
import { createServer } from 'node:net'
import { mkdir, copyFile, mkdtemp, rm, writeFile, access } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { webkit, chromium } from 'playwright'
import { ExtensionManager, manifestSchema } from '../extensions/runtime.mjs'

const entry = resolve(process.argv[2] || '.output', 'server/index.mjs')
await access(entry)
await mkdir('work', { recursive: true })
const base = resolve('work')
const data = await mkdtemp(join(base, 'verification-test-'))
const manager = new ExtensionManager(data)
const id = 'forumdemo'
const env = { ...process.env,
  HOST: '127.0.0.1', NITRO_HOST: '127.0.0.1',
  DATABASE_URL: 'file:' + join(data, 'test.db').replaceAll('\\', '/'),
  DATA_DIR: data, OWNER_PASSWORD: randomBytes(24).toString('hex'), OWNER_SESSION_SECRET: randomBytes(32).toString('hex'),
  INKRAIL_R2_PROFILE:'', INKRAIL_R2_ENDPOINT:'', INKRAIL_BAIDU_ADAPTER:'off',
  INKRAIL_DISABLE_BACKGROUND_JOBS: 'false', INKRAIL_DOWNLOAD_WORKERS_ONLY: 'false', INKRAIL_ENABLE_TRANSLATION: 'false', SCRAPER_DNS_ENABLED: 'false'
}
delete env.REMOTE_BROWSER_CONTROL
delete env.NUXT_REMOTE_BROWSER_CONTROL
delete env.NITRO_AUTH_BYPASS
delete env.NUXT_AUTH_BYPASS
const socket = createServer()
socket.listen(0, '127.0.0.1')
await once(socket, 'listening')
env.NITRO_PORT = env.PORT = String(socket.address().port)
socket.close()
const origin = 'http://127.0.0.1:' + env.PORT
const path = '/api/sources/' + id + '/browser'
let headers, server
const large=randomBytes(3*1024*1024+313)
async function prepare() {
  await writeFile(join(data,'test.db'), '', { flag:'wx' })
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'db', 'push', '--skip-generate'], { env, windowsHide:true, encoding:'utf8', stdio:'pipe' })
  const registry = await manager.load()
  const dir=join(manager.root,'packages',id)
  await mkdir(dir,{recursive:true})
  const manifest=manifestSchema.parse({id,name:'Demo Forum',protocol:1,version:'1.8.0',entry:'index.mjs',
    language:'en',sourceLanguage:'en',baseUrl:'https://forum.example',mediaType:'FORUM',contentRating:'ADULT',icon:'SC',filters:[],settings:[],capabilities:['threads','browser']})
  registry.installed[id]={manifest,directory:id,publisher:'3'.repeat(64),repositoryName:'Test',enabled:true,config:{}}
  registry.owners[id]=registry.installed[id].publisher
  await copyFile('tests/fixtures/forum-archive.mjs',join(dir,'index.mjs'))
  await writeFile(join(dir,'large.mp4'),large)
  const colors=[['#322849','#ef8e6b','#fbd29e','#303452'],['#263c64','#4ba998','#bdeac1','#162d48'],['#735481','#efb6b0','#fff1cf','#493953']]
  for(const [i,[top,horizon,sun,hill]] of colors.entries()){
    const art='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 600" width="480" height="600"><defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop stop-color="'+top+'"/><stop offset=".59" stop-color="'+horizon+'"/><stop offset="1" stop-color="'+hill+'"/></linearGradient></defs><rect width="480" height="600" fill="url(#sky)"/><circle cx="'+(145+i*92)+'" cy="'+(232+i*27)+'" r="64" fill="'+sun+'"/><path d="M0 290L68 250 298 380 480 308V600H0z" fill="'+hill+'" opacity=".68"/><path d="M0 360Q200 420 480 305V600H0z" fill="'+hill+'"/><path d="M0 516Q190 448 480 522V600H0z" fill="'+top+'"/><path d="M200 403h90m-65 12h85m-32 14h66m-184 19h127" stroke="'+sun+'" stroke-width="2" opacity=".6"/></svg>'
    await sharp(Buffer.from(art)).png().toFile(join(dir,i+'.png'))
  }
  const generate=(args)=>execFileSync(ffmpeg,['-v','error','-f','lavfi','-i',...args],{cwd:dir,windowsHide:true,timeout:20000})
  // Use a seekable portrait clip like a phone recording. Match its first frame to the poster.
  generate(["movie=0.png,zoompan=z='1+on/540':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=75:s=384x480:fps=15",'-t','5','-c:v','libx264','-threads','1','-preset','ultrafast','-pix_fmt','yuv420p','-an','-movflags','+faststart','film.mp4'])
  generate(['anullsrc','-t','4','-c:a','libmp3lame','audio.mp3'])
  await archiveCommand(['a','-tzip',join(dir,'gallery.zip'),join(dir,'1.png'),join(dir,'2.png'),join(dir,'audio.mp3')],65536)
  // Mix two ordinary titles with a saved thread, just like a private phone shelf.
  const db=new PrismaClient({datasourceUrl:env.DATABASE_URL})
  try {
    const shelf=await db.library.create({data:{name:'ZIP Library',isPrivate:true}})
    for(const [i,title] of ['Pink dusk','Into the hills'].entries()){
      const cover=join(dir,2-i+'.png')
      const novel=await db.novel.create({data:{slug:'album-'+i,sourceSite:'archive',sourceNovelId:'album-'+i,
        sourceUrl:'https://forum.example/a',indexUrl:'https://forum.example/a',mediaType:'MANGA',author:'Nico',titleOriginal:title,coverPath:cover,
        mangaPages:{create:{position:1,imagePath:cover,sourceUrl:'https://forum.example/a',sourcePageId:'1.png',downloadStatus:'COMPLETED'}}}})
      await db.libraryNovel.create({data:{libraryId:shelf.id,novelId:novel.id}})
    }
  }finally{await db.$disconnect()}
  await manager.save(registry)
}
async function launch(open) {
  env.AUTH_BYPASS = String(open)
  env.INKRAIL_DISABLE_BACKGROUND_JOBS = String(!open)
  server = spawn(process.execPath, [entry], { env, stdio:['ignore','inherit','inherit'], windowsHide:true })
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) throw Error('Server stopped')
    try {
      if ((await fetch(origin + '/api/browser/sessions', { signal:AbortSignal.timeout(3000) })).status < 500) break
    } catch {}
    await delay(250)
  }
  headers = { 'content-type':'application/json', origin, 'x-inkrail-view':'1' }
  if(!open) {
    const login = await fetch(origin+'/api/auth/login', {method:'POST', headers, body:JSON.stringify({password:env.OWNER_PASSWORD})})
    assert.equal(login.status, 200)
    headers.cookie=login.headers.getSetCookie()[0].split(';')[0]
  }
  const session=await fetch(origin+'/api/auth/me',{headers})
  assert.deepEqual(await session.json(),{owner:true,authBypass:open})
}

const archive='/api/extensions/'+id+'/archives'
const send=(path,body)=>fetch(origin+path,{method:'POST',headers,body:JSON.stringify(body)})
async function checkForumAccess(open) {
  const api='/api/extensions/'+id
  const post=(path,body,extra={})=>fetch(origin+path,{method:'POST',headers:{'content-type':'application/json',origin,...extra},body:JSON.stringify(body)})
  const watched={action:'watched'}
  const thread={action:'thread',id:'17',page:1}
  const owner=await (await send(api+'/threads',thread)).json()
  const video=owner.thread.posts[0].parts[1]
  assert.ok(video.saveId && owner.collection)
  const media=origin+api+'/media/'+video.token
  const playback={token:video.token}
  assert.equal((await post('/api/internal/source',{})).status,401)
  assert.equal((await post(api+'/threads',watched,{origin:'https://other.invalid'})).status,403)
  assert.equal((await post(api+'/playback',playback,{origin:'https://other.invalid'})).status,403)
  const save={action:'save',thread:'17',refs:[video.saveId]}
  assert.equal((await post(archive,save,{origin:'https://other.invalid'})).status,403)
  assert.equal((await post('/api/archives',{url:'https://filester.me/d/demo123'},{origin:'https://other.invalid'})).status,403)
  assert.equal((await fetch(origin+'/api/extensions?source='+id)).status,open?200:401)
  if(!open) {
    for(const action of [{action:'check'},{action:'disconnect'},{action:'connect',username:'fixture',password:'sample'}])
      assert.equal((await post(api+'/threads',action)).status,401)
    assert.equal((await post('/api/extensions/repositories',{})).status,401)
    assert.equal((await fetch(origin+'/api/auth/me',{headers:{cookie:'inkrail_device='+'a'.repeat(64)}})).status,401)
    assert.equal((await send(archive,{action:'status',thread:'17'})).status,200)
    assert.equal((await post(archive,save)).status,401)
    assert.equal((await post(archive,{action:'status',thread:'17'})).status,401)
    assert.equal((await post('/api/archives',{url:'https://filester.me/d/demo123'})).status,401)
    assert.equal((await fetch(origin+'/api/archives?view=collection')).status,401)
    assert.equal((await post(api+'/threads?authBypass=true',watched)).status,401)
    assert.equal((await post(api+'/threads',thread,{cookie:'inkrail_session=expired'})).status,401)
    assert.equal((await post(api+'/playback',playback)).status,401)
    assert.equal((await fetch(media)).status,401)
    assert.equal((await fetch(media,{method:'HEAD'})).status,401)
    return
  }
  assert.equal((await post(api+'/threads',{action:'check'})).status,200)
  for(const path of ['/api/archives?view=collection','/api/browser/sessions','/api/browse'])
    assert.equal((await (await fetch(origin+path)).json()).owner,true,path)
  const list=await post(api+'/threads',watched)
  assert.equal(list.status,200)
  assert.equal(list.headers.get('cache-control'),'private, no-store')
  assert.equal((await list.json()).rows[0].id,'17')
  const search=await post(api+'/threads',{action:'search',query:'coast',titlesOnly:true},{cookie:'inkrail_session=expired'})
  assert.equal((await search.json()).rows[0].id,'17')
  const passwordless=await (await post(api+'/threads',thread)).json()
  assert.equal(passwordless.collection.count,0)
  const direct=[passwordless.thread.posts[0].parts[1],...passwordless.thread.posts[1].parts.slice(1)]
  assert.deepEqual([...new Set(direct.map(part=>part.kind))],['video','image','archive','audio'])
  assert.ok(direct.every(part=>part.saveId))
  const hosts=passwordless.thread.posts[0].parts[3].children.filter(part=>part.kind==='share')
  assert.deepEqual(hosts.map(part=>part.service),['Filester','Pixeldrain','Gofile','Bunkr'])
  for(const share of hosts) {
    assert.equal(share.downloadable,true)
    const {preview}=await (await post(api+'/threads',{action:'preview',token:share.token})).json()
    assert.equal(preview[0].kind,'video')
    assert.ok(preview.every(part=>part.saveId))
  }
  assert.equal((await post(archive,{...save,thread:'79'})).status,409)
  assert.equal((await post(archive,{...save,refs:[direct[0].saveId,video.token]})).status,409)
  assert.equal((await post(archive,{...save,refs:['https://bad.example/clip.mp4']})).status,400)
  assert.equal((await post('/api/archives',{url:'https://filester.me/d/demo123'},{'content-type':'text/plain'})).status,415)
  assert.equal((await fetch(media,{method:'HEAD'})).status,200)
  assert.equal((await fetch(media,{headers:{range:'bytes=0-7'}})).status,206)
  const {ticket}=await (await post(api+'/playback',playback)).json()
  assert.equal((await fetch(origin+'/forum-stream/'+ticket,{headers:{range:'bytes=0-7'}})).status,206)
}
const waitCount=async n=>{
  for(let i=0;i<95;i++){
    const check=await send(archive,{action:'status',thread:'17'})
    if(!check.ok)throw Error('Status '+check.status)
    const {collection}=await check.json()
    for(const item of Object.values(collection.items))if(item.state==='failed')throw Error(item.error)
    if(collection.count===n)return collection.slug
    await delay(450)
  }
  throw Error('Archive jobs did not reach '+n+' saved items')
}
try {
  await prepare()
  await launch(false)
  await checkForumAccess(false)
  server.kill()
  await once(server,'exit')
  await launch(true)
  await checkForumAccess(true)
  console.log('Forum reader, preview, media and playback passed in locked and open modes')
  assert.equal((await fetch(origin+archive,{method:'POST',headers:{'content-type':'application/json',origin},body:'{}'})).status,400)
  assert.equal((await send(archive,{action:'save',thread:'17',refs:['https://bad.example']})).status,400)
  const removalUrl = origin + '/api/archives/thread-file'
  const requestDeletion = (auth, body={})=>fetch(removalUrl,{method:'DELETE',headers:auth,body:JSON.stringify(body)})
  assert.equal((await requestDeletion({'content-type':'application/json',origin})).status,400)
  assert.equal((await requestDeletion({...headers,origin:'https://other.invalid'})).status,403)
  assert.equal((await requestDeletion(headers,{path:'any-file.mp4'})).status,400)
  const mediaApi='/api/extensions/'+id
  const big=await (await send(mediaApi+'/threads',{action:'thread',id:'77',page:1})).json()
  const mediaUrl=origin+mediaApi+'/media/'+big.thread.posts[0].parts[0].token
  for(const [range,start,end] of [['bytes=0-',0,large.length-1],['bytes=123464-2972308',123464,2972308],['bytes=-97',large.length-97,large.length-1]]) {
    const response=await fetch(mediaUrl,{headers:{...headers,range}})
    assert.equal(response.status,206)
    assert.equal(response.headers.get('content-range'),'bytes '+start+'-'+end+'/'+large.length)
    assert.ok(Buffer.from(await response.arrayBuffer()).equals(large.subarray(start,end+1)))
  }
  console.log('Small initial read, sustained stream, seek and suffix returned exact bytes')
  const route='/sources/'+id+'#thread-17-1'
  for(const engine of [webkit,chromium]){
    const browser=await engine.launch()
    try {
      const page=await browser.newPage({viewport:{width:402,height:874},isMobile:true,hasTouch:true,colorScheme:'dark',serviceWorkers:'block'})
      page.setDefaultTimeout(12000)
      const errors=[]
      page.on('pageerror',e=>{console.error('Browser error',new URL(page.url()).pathname,e.message);errors.push(e.name)})
      page.on('requestfailed',r=>{if(r.url().includes('/_nuxt/builds/'))console.log('Interrupted build metadata request',r.failure()?.errorText)})
      page.on('response',r=>{if(r.status()>=500)console.log('HTTP',r.status(),new URL(r.url()).pathname)})
      await page.route('**/*',r=>[origin+'/','blob:'+origin+'/'].some(prefix=>r.request().url().startsWith(prefix))?r.continue():r.abort())
      const snap=async name=>{
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
        if(engine===webkit && process.env.INKRAIL_SHOTS)await page.screenshot({path:process.env.INKRAIL_SHOTS+'-'+name+'.png',animations:'disabled'})
      }
      let watchedAttempts=0
      await page.route('**/api/extensions/'+id+'/threads',r=>{
        if(r.request().postDataJSON()?.action==='watched' && ++watchedAttempts===1)
          return r.fulfill({json:{status:'unavailable'}})
        return r.fallback()
      })
      await page.goto(origin+'/login?returnTo='+encodeURIComponent('/sources/'+id))
      await page.waitForURL(origin+'/sources/'+id)
      await page.getByRole('button',{name:'Show adult sources',exact:true}).tap()
      await page.locator('button.thread').first().tap()
      assert.equal(watchedAttempts,2)
      const first=page.locator('#forum-post-313')
      const second=page.locator('#forum-post-314')
      await first.locator('.share').first().waitFor()
      await first.locator('.poster img').first().waitFor()
      assert.equal(await page.getByText('Unlock Inkrail',{exact:true}).count(),0)
      assert.equal((await page.context().cookies()).some(c=>c.name==='inkrail_session'),false)
      assert.equal(await first.locator('.share .art').count(),0)
      const gap=await first.locator('.share').evaluateAll(rows=>rows[1].getBoundingClientRect().top-rows[0].getBoundingClientRect().bottom)
      assert.ok(gap<=18,'Provider spacing '+gap)
      assert.equal(await first.locator('.share').count(),4)
      await first.locator('.share').first().evaluate(el=>el.scrollIntoView({block:'center'}))
      await delay(320)
      await snap('providers')
      for(const provider of ['Filester','Pixeldrain','Gofile','Bunkr']){
        const row=first.locator('[data-provider="'+provider+'"]')
        await row.getByRole('button',{name:'Play or browse '+provider,exact:true}).tap()
        const video=row.locator('video').first()
        await video.waitFor({state:'attached'})
        if(provider==='Gofile')await row.getByRole('button',{name:'Play video',exact:true}).tap()
        await page.waitForFunction(p=>!!document.querySelector('[data-provider="'+p+'"] video')?.getAttribute('src'),provider)
        // The native media process can initially omit the owner cookie. Let
        // the authenticated single-clip fallback finish before testing seeks.
        await page.waitForFunction(p=>document.querySelector('[data-provider="'+p+'"] video')?.readyState>0,provider)
        const src=await video.getAttribute('src')
        const res=await fetch(origin+src,{headers:{...headers,range:'bytes=4-7'}})
        assert.equal(res.status,206)
        assert.equal((await res.arrayBuffer()).byteLength,4)
        const status=await video.evaluate(async v=>{
          v.muted=true
          await Promise.race([v.play().catch(()=>null),new Promise(r=>setTimeout(r,5000))])
          v.currentTime=2
          return [v.duration,v.error?.code]
        })
        assert.ok(status[0]>4&&!status[1],JSON.stringify(status))
        await page.waitForFunction(p=>{const v=document.querySelector('[data-provider="'+p+'"] video');return v && !v.seeking && v.currentTime>=1.9},provider)
        await video.evaluate(v=>v.pause())
      }
      console.log(engine.name(),'4 in-thread video controls, same-origin MP4 and seeking passed')
      if(engine===webkit) {
        const button=first.locator('[data-provider="Filester"]').getByRole('button',{name:'Save video to Archive Collection'})
        const save=async control=>{
          const queued=page.waitForResponse(r=>r.url()===origin+archive && r.request().method()==='POST' && r.request().postDataJSON().action==='save')
          await control.tap()
          const res=await queued
          assert.equal(res.status(),200)
          assert.equal((await res.json()).added,1)
        }
        await save(button)
        await waitCount(1)
        await second.locator('.photo-button').first().tap()
        await page.locator('.full-image img').waitFor()
        await save(page.getByRole('dialog').getByRole('button',{name:'Save image to Archive Collection'}))
        await page.getByRole('button',{name:'Close image'}).tap()
        await save(second.getByRole('button',{name:'Save archive to Archive Collection'}))
        await save(second.getByRole('button',{name:'Save audio to Archive Collection'}))
        await waitCount(6)
        await second.locator('.archive-file').getByRole('link',{name:'Open saved thread in library'}).waitFor()
        console.log('worker queue and automatic saved states passed')
      }
      const slug=await waitCount(6)
      const history=await (await fetch(origin+'/api/archives',{headers})).json()
      assert.ok(history.length===4 && history.every(j=>j.thread.path.startsWith(route+'-post-') && !j.payload && j.novel.slug===slug))
      await page.waitForLoadState('networkidle')
      await page.goto(origin+'/sources/archive')
      await page.getByRole('link',{name:'View thread in library'}).first().tap()
      await page.getByRole('link',{name:'Open thread',exact:true}).waitFor()
      assert.equal(await page.locator('.post-tools').count(),6)
      assert.equal(await page.getByRole('link',{name:'Open post 2',exact:true}).count(),5)
      assert.equal(await page.getByRole('link',{name:'Download original archive',exact:true}).count(),3)
      await delay(750)
      await snap('index')
      const dialog=page.getByRole('dialog')
      const trash=page.locator('.post-tools .delete-file')
      assert.equal(await trash.count(),6)
      const bounds=await trash.first().boundingBox()
      assert.ok(bounds.width>=44 && bounds.height>=44)
      await trash.first().tap()
      await dialog.getByText('Delete video?',{exact:true}).waitFor()
      assert.equal(await dialog.getByText(/last download/).count(),0)
      await snap('delete')
      await dialog.getByRole('button',{name:'Cancel'}).tap()
      assert.equal(await waitCount(6),slug)
      await page.getByRole('button',{name:/Delete archive containing item/}).first().tap()
      await dialog.getByText(/all 3 items/).waitFor()
      await snap('delete-pack')
      await dialog.getByRole('button',{name:'Cancel'}).tap()
      console.log(engine.name(),'File deletion confirmation, archive count, touch size and cancel passed')
      const archiveLink=await page.getByRole('link',{name:'Download original archive',exact:true}).first().getAttribute('href')
      const orig=await fetch(origin+archiveLink,{headers:{...headers,range:'bytes=0-1'}})
      assert.equal(Buffer.from(await orig.arrayBuffer()).toString('ascii'),'PK')
      await page.locator('#gallery-page-previews article').first().locator('a').first().tap()
      await page.locator('video').first().waitFor({state:'attached'})
      await page.waitForFunction(()=>document.querySelector('video')?.readyState>0)
      await page.goBack()
      await page.getByRole('link',{name:'Open post 2',exact:true}).first().tap()
      await second.waitFor()
      assert.ok(page.url().endsWith('#thread-17-1-post-314'))
      assert.equal(await first.locator('[data-provider="Filester"]').getByRole('link',{name:'Open saved thread in library'}).count(),1)
      assert.equal(await first.locator('[data-provider="Gofile"]').getByRole('button',{name:'Download from Gofile'}).count(),1)
      assert.equal(await second.getByRole('link',{name:'Open saved thread in library'}).count(),3)
      await page.setViewportSize({width:360,height:780})
      await second.locator('.forum-photo img').last().waitFor()
      await delay(220)
      await snap('narrow')
      if(engine===webkit){
        await page.setViewportSize({width:402,height:874})
        await page.locator('.room-primary .room-tools-trigger').tap()
        await page.locator('.tools-sheet a[href="/settings"]').tap()
        await page.getByRole('switch',{name:'Show private library tabs'}).uncheck()
        await page.getByRole('switch',{name:'Show adult titles in all libraries'}).uncheck()
        await page.locator('.room-primary a[href="/library"]').tap()
        await page.getByRole('button',{name:'Switch library'}).tap()
        await page.locator('.pick-shelf').filter({hasText:'ZIP Library'}).tap()
        await page.getByRole('button',{name:'Grid view'}).tap()
        await page.locator('.shelf-books.grid').waitFor()
        const hint=page.getByRole('link',{name:'1 title hidden · Display settings'})
        await hint.waitFor()
        const cards=page.locator('.shelf-book')
        assert.equal(await cards.count(),2)
        assert.equal(await page.getByText('A weekend on the coast',{exact:true}).count(),0)
        await delay(320)
        await snap('hidden')
        await hint.tap()
        await page.getByRole('switch',{name:'Show adult titles in all libraries'}).check()
        await page.waitForFunction(()=>document.cookie.includes('inkrail-adult-library=true'))
        await page.goBack()
        await cards.first().getByText('Thread',{exact:true}).waitFor()
        assert.equal(await hint.count(),0)
        assert.equal(await cards.count(),3)
        await cards.first().getByText('Demo Forum',{exact:true}).waitFor()
        await cards.first().getByText(/6 files/).waitFor()
        assert.equal(await page.locator('.library-shelf-strip').getByText('ZIP Library').count(),0)
        assert.ok(!((await cards.first().innerText()).includes('Unknown creator')))
        await delay(320)
        await snap('library')
        await cards.first().locator('.book-link').tap()
        await page.getByRole('link',{name:'Open thread',exact:true}).waitFor()
        console.log('ZIP shelf hidden count, Display settings, Thread card and private tab independence passed')
      }
      if(engine===chromium){
        await page.emulateMedia({reducedMotion:'reduce'})
        const single=first.locator('[data-provider="Bunkr"]')
        const album=first.locator('[data-provider="Gofile"]')
        const queueTap=async control=>{
          const [response]=await Promise.all([
            page.waitForResponse(r=>r.url()===origin+archive && r.request().postDataJSON()?.action==='save'),
            control.tap()
          ])
          assert.equal((await response.json()).added,1)
        }
        await queueTap(single.getByRole('button',{name:'Download from Bunkr'}))
        await single.getByRole('link',{name:'Open saved thread in library'}).waitFor()
        assert.equal(await single.locator('video').getAttribute('src'),null)
        await album.getByRole('button',{name:'Download from Gofile'}).tap()
        await queueTap(album.getByRole('button',{name:'Save 1',exact:true}))
        await album.getByRole('link',{name:'Open saved thread in library'}).nth(1).waitFor()
        assert.equal(await waitCount(6),slug)
        const all=await (await fetch(origin+'/api/archives',{headers})).json()
        assert.equal(all.length,6)
        assert.ok(all.every(job=>job.status==='COMPLETED' && job.novel.slug===slug))
        console.log('One-tap download without playback, remaining album files and mirror deduplication passed')
        await page.goto(origin+'/sources/'+id+'#thread-78-1')
        await queueTap(page.getByRole('button',{name:'Save audio to Archive Collection'}))
        await page.locator('.room-primary a[href="/library"]').tap()
        await page.locator('.library-shelf-strip button').filter({hasText:'ZIP Library'}).tap()
        await page.locator('.shelf-book').first().getByText('Sounds of the morning').waitFor({timeout:17000})
        assert.equal(await page.locator('.shelf-book').count(),4)
        console.log('New collection appeared while the library stayed open')
        const confirm=async (name,count)=>{
          const [response]=await Promise.all([
            page.waitForResponse(r=>r.url()===removalUrl && r.request().method()==='DELETE'),
            dialog.getByRole('button',{name,exact:true}).tap()
          ])
          const result=await response.json()
          assert.equal(response.status(),200,JSON.stringify(result))
          assert.equal(result.remaining,count)
          assert.equal(result.cleanupFailed,0)
        }
        await page.locator('.shelf-book').first().locator('.book-link').tap()
        await trash.first().tap()
        await dialog.getByText(/last download/).waitFor()
        await confirm('Delete audio',0)
        await page.waitForURL(u=>u.pathname==='/library' && u.searchParams.has('library'))
        await page.locator('.shelf-book').first().waitFor()
        assert.equal(await page.locator('.shelf-book').count(),3)
        assert.equal(await page.getByText('Sounds of the morning').count(),0)
        assert.equal((await (await send(archive,{action:'status',thread:'78'})).json()).collection.count,0)
        await page.locator('.shelf-book').filter({hasText:'Demo Forum'}).first().locator('.book-link').tap()
        await trash.first().waitFor()
        const allTiles=page.locator('#gallery-page-previews article')
        const videoLink=await page.getByRole('link',{name:'Download original file'}).first().getAttribute('href')
        const anchor=await allTiles.filter({has:page.locator('.pack-tag')}).first().locator('a').first().getAttribute('href')
        const originalPosition=Number(new URL(anchor,origin).searchParams.get('page'))
        assert.ok(originalPosition>1)
        const posKey='inkrail:manga-position:'+JSON.stringify(['archive','forum:forumdemo:17'])
        await page.evaluate(({posKey,anchor})=>localStorage.setItem(posKey,JSON.stringify({
          sourcePageId:new URL(anchor,location.href).searchParams.get('pageId'),position:Number(new URL(anchor,location.href).searchParams.get('page'))
        })),{posKey,anchor})
        await trash.first().tap()
        await confirm('Delete video',5)
        await page.getByText('5 files',{exact:true}).waitFor()
        await page.getByText('Continue · Page '+(originalPosition-1),{exact:true}).waitFor()
        assert.equal((await fetch(origin+videoLink,{headers})).status,404)
        assert.equal(await waitCount(5),slug)
        await page.getByRole('button',{name:/Delete archive containing item/}).first().tap()
        await dialog.getByText(/all 3 items/).waitFor()
        await confirm('Delete archive',2)
        await page.getByText('2 files',{exact:true}).waitFor()
        assert.equal(await trash.count(),2)
        assert.equal(await page.getByRole('link',{name:'Download original archive'}).count(),0)
        assert.equal((await fetch(origin+archiveLink,{headers})).status,404)
        assert.equal(await waitCount(2),slug)
        assert.equal(await page.evaluate(key=>localStorage.getItem(key),posKey),null)
        await page.getByRole('link',{name:'Open media',exact:true}).waitFor()
        await page.getByRole('link',{name:'Open thread',exact:true}).tap()
        await first.locator('[data-provider="Filester"]').getByRole('button',{name:'Download from Filester'}).waitFor()
        await second.getByRole('button',{name:'Save archive to Archive Collection'}).waitFor()
        console.log('Mobile deletion, final shelf redirect, renumbered progress and re-download controls passed')
      }
      assert.deepEqual(errors,[])
      console.log(engine.name(),'Archive Collection, gallery, original ZIP, library playback and post deep link passed')
    }catch(error) {
      if(process.env.INKRAIL_SHOTS)await browser.contexts()[0]?.pages()[0]?.screenshot({path:process.env.INKRAIL_SHOTS+'-failure.png'}).catch(()=>{})
      throw error
    }finally{await browser.close()}
  }
  if(process.env.INKRAIL_TEST_SHELF==='1'){
    const child=spawn(process.execPath,['--test','--test-concurrency=1','tests/library-views.browser.mjs','tests/display-settings.browser.mjs'],{
      env:{...env,INKRAIL_TEST_PORT:env.PORT},windowsHide:true,stdio:'inherit'
    })
    const [exit]=await once(child,'exit')
    assert.equal(exit,0,'Library display regression')
  }
  // Use the real worker and a disposable ZIP, without changing the owner shelf tests above.
  const browser=await webkit.launch()
  try {
    const page=await browser.newPage({viewport:{width:375,height:812},isMobile:true,hasTouch:true,serviceWorkers:'block'})
    page.setDefaultTimeout(15000)
    await page.route('**/*',r=>[origin+'/','blob:'+origin+'/'].some(prefix=>r.request().url().startsWith(prefix))?r.continue():r.abort())
    await page.goto(origin+'/sources/'+id)
    await page.getByRole('button',{name:'Show adult sources',exact:true}).tap()
    await page.goto(origin+'/sources/'+id+'#thread-79-1')
    const pack=page.locator('#forum-post-73 [data-provider="Filester"]')
    await pack.getByRole('button',{name:'Play or browse Filester'}).tap()
    const request=page.waitForResponse(r=>r.url()===origin+archive && r.request().postDataJSON().action==='save')
    const download=pack.getByRole('button',{name:'Save archive to Archive Collection'})
    assert.equal((await download.innerText()).trim(),'Download')
    assert.ok(await download.evaluate(el=>el.getBoundingClientRect().right<=innerWidth && el.clientHeight>=44))
    await download.tap()
    const saved=await request
    assert.equal(saved.status(),200)
    assert.equal((await saved.json()).added,1)
    await pack.getByRole('link',{name:'Open saved thread in library'}).waitFor({timeout:40000})
    assert.equal((await page.context().cookies()).some(c=>c.name==='inkrail_session'),false)
    const api=async (path,data)=>{
      const result=await page.request.post(origin+path,{data})
      assert.equal(result.status(),200)
      return result.json()
    }
    const {thread,collection}=await api(mediaApi+'/threads',{action:'thread',id:'79',page:1})
    assert.equal(collection.count,3)
    const refs=[]
    for(const part of thread.posts[0].parts){
      if(part.kind!=='share')refs.push(part.saveId)
      else {
        const {preview}=await api(mediaApi+'/threads',{action:'preview',token:part.token})
        refs.push(...preview.map(item=>item.saveId))
      }
    }
    const body={action:'save',thread:'79',refs}
    assert.equal((await api(archive,body)).added,5)
    assert.equal((await api(archive,body)).added,0)
    let status
    for(let i=0;i<95;i++) {
      status=(await api(archive,{action:'status',thread:'79'})).collection
      if(Object.values(status.items).filter(item=>item.state==='saved').length===6)break
      await delay(450)
    }
    // Three mirrors serve the same MP4. The ZIP contributes three members.
    assert.equal(Object.values(status.items).filter(item=>item.state==='saved').length,6)
    assert.equal(status.count,6)
    const list=await (await page.request.get(origin+'/api/archives?view=collection')).json()
    const group=list.jobs.filter(job=>job.slug===status.slug)
    assert.equal(list.owner,true)
    assert.equal(group.length,6)
    assert.ok(group.every(job=>job.status==='COMPLETED' && job.thread.number===1 && !job.payload))
    await page.goto(origin+'/manga/'+status.slug)
    const link=await page.getByRole('link',{name:'Download original archive',exact:true}).first().getAttribute('href')
    const original=await fetch(origin+link,{headers:{range:'bytes=0-1'}})
    assert.equal(Buffer.from(await original.arrayBuffer()).toString('ascii'),'PK')
    console.log('Passwordless owner saved a Filester ZIP, three other hosts, an image and audio, indexed 6 unique items and retrieved the ZIP')
  }finally{await browser.close()}
} finally {
  if(server && server.exitCode===null){server.kill();await once(server,'exit')}
  manager.close()
  if(data.startsWith(base+sep+'verification-test-'))await rm(data,{recursive:true,force:true,maxRetries:6,retryDelay:350})
}
