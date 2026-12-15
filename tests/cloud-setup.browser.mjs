// After npm run build, run node --import tsx tests/cloud-setup.browser.mjs .output webkit simple
// Uses a synthetic provider, an isolated database and a disposable host.
import { mkdir, writeFile, mkdtemp, readFile, rm, readdir } from 'node:fs/promises'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { join, resolve, relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium, webkit } from 'playwright'
import sharp from 'sharp'
import assert from 'node:assert/strict'
// npm run test:ui discovers this script without a prepared test build.
if (!process.argv[2]) {
  const { test } = await import('node:test')
  test.skip('cloud setup requires an isolated production build', () => {})
} else await run()
async function run() {
const req = createRequire(import.meta.url)
const { sampleLibrary } = req('./fixtures/cloud-library.ts')
const { packCatalog, unpackCatalog, indexName } = req('../server/services/cloud-catalog.ts')
const [build,browser='webkit',mode='stream'] = process.argv.slice(2)
assert.match(build,/^(?:\.output|iris\d+)$/)
assert.ok(['webkit','chromium'].includes(browser))
assert.ok(['stream','simple','record','initialize','download','baidu','baidu-record','baidu-download','baidu-signed','baidu-manual'].includes(mode))
const baidu = mode.startsWith('baidu')
const provider = baidu ? 'baidu' : 'r2'
const record = mode==='record' || mode==='baidu-record'
const connect = process.platform==='win32' && !baidu && (record || mode==='stream')
const out=resolve(baidu?'work/baidu-setup':'work/cloud-setup')
await mkdir(out,{recursive:true})
const root=await mkdtemp(join(out,'demo-'))
const db=resolve(root,'app.db')
const net=createServer()
net.listen(0,'127.0.0.1')
await once(net,'listening')
const port=String(net.address().port)
await new Promise(resolve=>net.close(resolve))
const origin='http://127.0.0.1:'+port
const id='0'.repeat(32), bucket='lantern-library'
const keys = { endpoint:id, bucket, key:'sample'.repeat(5), secret:'demo'.repeat(16) }
const env={ ...process.env,
 DATA_DIR:root,NUXT_DATA_DIR:root,DATABASE_URL:'file:'+db.replaceAll('\\','/'),INKRAIL_DISABLE_BACKGROUND_JOBS:'true',
 INKRAIL_ENABLE_TRANSLATION:'true',NUXT_AUTH_BYPASS:'true',AUTH_BYPASS:'true',HOST:'127.0.0.1',NITRO_HOST:'127.0.0.1',
 INKRAIL_WORKER_TOKEN:randomUUID(),INKRAIL_DEMO_HOST:root,PORT:port,NITRO_PORT:port,CHECKPOINT_DISABLE:'1',
 INKRAIL_R2_ENDPOINT:'',INKRAIL_R2_BUCKET:'',INKRAIL_R2_ACCESS_KEY_ID:'', INKRAIL_R2_SECRET_ACCESS_KEY:'',INKRAIL_R2_PROFILE:''
}
Object.assign(env,{
  INKRAIL_BAIDU_ADAPTER:'off', BAIDUPCS_GO_CONFIG_DIR:join(root,'demo-profile'),
  INKRAIL_DEMO_BAIDU:baidu?'1':'',BAIDUPCS_QR:mode==='baidu-manual'?join(root,'missing-qr'):process.execPath,BAIDUPCS_GO:process.execPath
})
if(!connect && !baidu)Object.assign(env,{INKRAIL_R2_ENDPOINT:'https://'+id+'.r2.cloudflarestorage.com',INKRAIL_R2_BUCKET:bucket,INKRAIL_R2_ACCESS_KEY_ID:keys.key,INKRAIL_R2_SECRET_ACCESS_KEY:keys.secret})
const cover=await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="384" height="576" viewBox="0 0 384 576">
<defs><linearGradient id="night" x2="0" y2="1"><stop stop-color="#161935"/><stop offset=".54" stop-color="#654990"/><stop offset="1" stop-color="#fc947c"/></linearGradient></defs>
<rect width="384" height="576" fill="url(#night)"/><g fill="#fff5c9">
<path d="M67 80l3 10 10 3-10 3-3 10-3-10-10-3 10-3zM295 42l3 7 7 3-7 3-3 7-3-7-7-3 7-3zM117 263l3 7 7 3-7 3-3 7-3-7-7-3 7-3z"/>
<circle cx="249" cy="327" r="71" fill="#fbcd99"/>
<text x="192" y="92" font-size="29" font-family="Georgia" text-anchor="middle">The</text><text x="192" y="151" font-size="67" font-family="Georgia" text-anchor="middle">Lantern</text><text x="192" y="213" font-size="66" font-family="Georgia" text-anchor="middle">Railway</text></g>
<path fill="#453768" d="M0 407l113-86 90 53 181-55v257H0z"/><path fill="#271d46" d="m0 364 186 73 198-78v217H0Z"/>
<path d="M0 448q138-53 384-23v17q-246-30-384 23" fill="#151933"/><path fill="#211b32" d="m64 433-6-32 158-12-4-14h40v15h19v-23h20v26l22 11v18z"/>
<path d="M69 411l139-10m14 0h17m30 0h20" stroke="#ffcd74" stroke-width="10" stroke-dasharray="13 5"/>
<text x="192" y="535" font-size="24" fill="#ffe2bf" text-anchor="middle" font-family="Georgia" letter-spacing="5">M. REED</text></svg>`)).png().toBuffer()
const {catalog,files}=sampleLibrary(provider,cover)
files.set(indexName,await packCatalog(catalog))
const writeObjects=objects=>writeFile(join(root,'objects.json'),JSON.stringify(objects))
const seed=async()=>writeObjects(Object.fromEntries([...files].map(([path,data])=>[path,data.toString('base64')])))
let srv,driver,ctx,page,step='fixture',errors=0,traffic=0,video,start=0
const events=[]
const log=out=>console.log(JSON.stringify(out))
const post=(body,path='/api/settings/cloud/setup',headers={},method='POST')=>fetch(origin+path,{method,headers:{'Content-Type':'application/json','Origin':origin,...headers},body:JSON.stringify(body)})
const get=async p=>{const r=await fetch(origin+p);assert.equal(r.status,200);return r.json()}
const shot=async name=>{
 const status=await page.evaluate(()=>({width:document.documentElement.clientWidth,main:document.querySelector('main')?.scrollWidth,overflow:document.documentElement.scrollWidth}))
 assert.ok(status.width>=status.overflow && status.width>=status.main)
 await page.screenshot({path:join(out,browser+'-'+name+'.png'),scale:'css'})
}
const mark=label=>{if(record)events.push({time:Date.now()-start,label});step=label}
const pause=ms=>wait(record?ms:160)
const click=async (el,ms=0)=>{
 await el.waitFor({state:'visible'})
 await el.scrollIntoViewIfNeeded()
 await pause(ms)
 const box=await el.boundingBox()
 if(record&&box)events.push({time:Date.now()-start,x:box.x+box.width/2,y:box.y+box.height/2})
 await el.tap()
}
const txt=s=>page.getByText(s,{exact:true}).first()
const button=s=>page.getByRole('button',{name:s,exact:true})
try{
 await writeFile(db,'',{flag:'wx'})
 execFileSync(process.execPath,['node_modules/prisma/build/index.js','db','push','--skip-generate'],{env,stdio:'pipe',windowsHide:true})
 if(mode==='simple'||mode==='initialize') await writeObjects({legacy:true})
 else await seed()
 env.NODE_OPTIONS='--import='+pathToFileURL(resolve('tests/fixtures/demo-cloud.mjs')).href
 srv=spawn(process.execPath,[join(build==='.output'?'.':'work',build,'server/index.mjs')],{env,stdio:['ignore','pipe','pipe'],windowsHide:true})
 for(const stream of [srv.stdout,srv.stderr])stream.on('data',s=>{if(/\[error\]/i.test(s.toString()))errors++})
 for(let i=0;i<180;i++) {
  try{if((await fetch(origin+'/api/settings/cloud')).ok)break}catch{}
  await wait(100)
 }
 step='safe defaults'
 const base=await get('/api/settings/cloud')
 assert.ok(!base.r2.enabled&&base.paused&&!base.cdn)
 assert.equal((await post({provider:'r2',action:'inspect'},undefined,{Origin:'https://other.invalid'})).status,403)
 assert.equal((await post(keys,'/api/settings/cloud/connect',{'x-forwarded-for':'127.0.0.1'})).status,403)
 assert.equal((await post({paused:false},'/api/downloads/baidu',{},'PATCH')).status,409)
 const login='/api/settings/cloud/baidu-login'
 if(baidu){
   assert.equal((await post({action:'start'},login,{Origin:'https://other.invalid'})).status,403)
   assert.equal((await post({action:'start'},login,{'x-forwarded-for':'127.0.0.1'})).status,403)
   assert.equal((await post({action:'start',path:'ignored'},login)).status,400)
   const status=await post({action:'status'},login)
   assert.match(status.headers.get('cache-control'),/no-store/)
   assert.deepEqual(await status.json(),{state:mode==='baidu-manual'?'missing':'available'})
   if(mode==='baidu-signed')await writeFile(join(root,'confirmed'),'demo')
 }
 driver=await (browser==='webkit'?webkit:chromium).launch()
 const viewport={width:402,height:874}
 ctx=await driver.newContext({viewport,isMobile:true,deviceScaleFactor:record?2:1,hasTouch:true,locale:'en-US',colorScheme:'dark',serviceWorkers:'block',...(record?{recordVideo:{dir:out,size:{width:804,height:1748}}}:{})})
 await ctx.route('**/*',async route=>{
   let u=new URL(route.request().url())
   if (u.origin===origin && u.pathname==='/api/novels/book/cover') {
     const response=await route.fetch({maxRedirects:0})
     if (response.status()===200) return route.fulfill({response})
     assert.equal(response.status(),307)
     u=new URL(response.headers().location)
   }
   if(u.origin===origin)return route.continue()
   if(u.hostname!==(baidu?'demo.baidupcs.com':id+'.r2.cloudflarestorage.com'))return route.abort()
   const path=decodeURIComponent(u.pathname.split('/inkrail/')[1]||'')
   assert.ok(u.searchParams.get(baidu?'sample':'X-Amz-Signature') && files.has(path) && path!==indexName)
   const body=files.get(path)
   if(path.endsWith('.md')){
     traffic++
     if(mode==='simple')return route.abort()
   }
   return route.fulfill({body,headers:{'access-control-allow-origin':origin,'cache-control':'private, no-store'},contentType:path.endsWith('.png')?'image/png':'text/markdown; charset=utf-8'})
 })
 start=Date.now()
 page=await ctx.newPage()
 page.on('pageerror',e=>{log({uiError:e.name,detail:e.message.replace(/https?:\S+/g,'[url]').slice(0,85)});errors++})
 page.setDefaultTimeout(11000)
 if(record)video=page.video()
 mark('Start with a fresh library')
 await page.goto(origin+'/library',{waitUntil:'domcontentloaded'})
 await txt('Restore from cloud').waitFor()
 await wait(380)
 await shot('empty')
 await click(txt('Restore from cloud'),2350)
 mark('Choose the same storage provider')
 await txt('Cloudflare R2').waitFor()
 if (baidu) {
  await click(button('Baidu Netdisk'),1850)
  mark('Sign in to Baidu Netdisk')
  if(mode==='baidu-signed'||mode==='baidu-manual'){
    if(mode==='baidu-manual'){
      await page.getByRole('link',{name:'Baidu setup instructions'}).waitFor()
      await shot('missing')
      await writeFile(join(root,'confirmed'),'demo')
      await click(button('Check connection'))
    }
    await txt('Baidu Netdisk connected').waitFor()
    assert.equal(await button('Show QR code').count(),0)
    await shot('connected')
    await click(button('Check for backups'))
  }else{
    await button('Show QR code').waitFor()
    await shot('connect')
    const qr=page.getByRole('img',{name:'Baidu Netdisk sign-in QR code'})
    if(!record){
      await click(button('Show QR code'))
      await qr.waitFor()
      assert.deepEqual(await (await post({action:'start'},login)).json(),{state:'busy'})
      assert.deepEqual(await (await post({action:'poll',id:randomUUID()},login)).json(),{state:'expired'})
      await click(button('Cancel'))
      await button('Show QR code').waitFor()
      await wait(500)
    }
    await click(button('Show QR code'),2600)
    await qr.waitFor()
    await qr.evaluate(img=>img.decode())
    await shot('code')
    mark('Scan with the Netdisk app')
    await pause(4200)
    mark('Confirm on your phone')
    await writeFile(join(root,'confirmed'),'demo')
  }
 } else if (connect) {
  await page.locator('input[name="bucket"]').waitFor()
  await shot('connect')
  await pause(2100)
  mark('Enter the bucket and S3 keys on the host')
  for (const [name,value] of Object.entries(keys)){
    const input=page.locator('input[name="'+name+'"]')
    await input.fill(value);await pause(550)
  }
  await click(button('Connect and check for backups'),980)
 }else await click(button('Check for backups'),1200)
 mark('Inkrail checks for existing data')
 if(mode==='simple'||mode==='initialize'){
   step='legacy downloads'
   await txt('Downloads found').waitFor({timeout:18000})
   assert.equal(await button('Start backup').count(),0)
   assert.equal(await button('Restore library').count(),0)
   await shot('legacy')
   await writeObjects({})
   await click(button('Check again'))
   step='new backup'
   await txt('No backup found').waitFor({timeout:18000})
   await button('Start backup').waitFor()
   assert.equal((await get('/api/settings/cloud')).r2.enabled,false)
   await shot('initial')
   if(mode==='initialize'){
     await click(button('Start backup'))
     await txt('Backing up from this PC').waitFor({timeout:18000})
     const status=await get('/api/settings/cloud')
     assert.ok(status.r2.enabled&&status.paused&&!status.cdn&&!status.mount)
     assert.ok((await get('/api/settings/cloud/setup')).r2.writer)
     // Run the same scanner used by the scheduler, with other jobs disabled.
     step='publish a library index'
     const { DatabaseSync } = await import('node:sqlite')
     const coverName='library/lantern/cover.png'
     const coverPath=resolve(root,coverName)
     await mkdir(resolve(root,'library/lantern'),{recursive:true})
     await writeFile(coverPath,cover)
     const changeTitle=title=>{
       const sqlite=new DatabaseSync(db)
       try {
         const now=Date.now()
         if(!title){
           const blank=sqlite.prepare('SELECT id FROM Library WHERE isDefault=1').get()
           if(!blank)sqlite.prepare("INSERT INTO Library(id,name,isDefault,isPrivate,createdAt,updatedAt) VALUES('empty','Default',1,0,?,?)").run(now,now)
           const row={...catalog.titles[0],coverPath}
           sqlite.prepare('INSERT INTO Novel('+Object.keys(row).join(',')+') VALUES ('+ Object.keys(row).map(()=>'?').join(',')+')').run(...Object.values(row))
           sqlite.prepare("INSERT INTO LibraryNovel(id,libraryId,novelId,addedAt) VALUES ('listing',?,'book',?)").run(blank?.id||'empty',now)
         }else sqlite.prepare("UPDATE Novel SET titleOriginal=?,updatedAt=? WHERE id='book'").run(title,now)
       } finally {sqlite.close()}
     }
     const scan=async()=>{
       // Keep the scheduler process alive until its detached indexer exits.
       const code=`
         const { runR2Sync } = require('./server/services/r2-sync.ts')
         const { setR2Sync } = require('./server/services/r2-state.ts')
         const { setupDb, setupStatus } = require('./server/services/cloud-setup-state.ts')
         async function scan() {
           await setR2Sync({ syncNow: true })
           await runR2Sync()
           const db=setupDb()
           try {
             for(let i=0; i<140 && setupStatus(db,'r2').job?.running; i++) await new Promise(r=>setTimeout(r,180))
           } finally { db.close() }
         }
         scan().catch(()=>{process.exitCode=1})
       `
       execFileSync(process.execPath,['--import','tsx','-e',code],{env,stdio:'pipe',timeout:40000,windowsHide:true})
       const result=(await get('/api/settings/cloud/setup')).r2
       assert.equal(result.job.phase,'ready',result.job.issue)
       assert.equal(result.job.action,'publish')
       const saved=JSON.parse(await readFile(join(root,'objects.json'),'utf8'))
       assert.ok(cover.equals(Buffer.from(saved[coverName],'base64')))
       return unpackCatalog(Buffer.from(saved[indexName],'base64'),'r2')
     }
     changeTitle(null)
     const initial=await scan()
     assert.equal(initial.titles[0].titleOriginal,catalog.titles[0].titleOriginal)
     assert.equal(initial.files.length,1)
     step='metadata-only update'
     changeTitle('Lanterns at Dusk')
     const revised=await scan()
     assert.equal(revised.titles[0].titleOriginal,'Lanterns at Dusk')
     assert.equal(revised.writer,initial.writer)
     assert.equal((await get('/api/settings/cloud')).r2.sent,0)
     assert.equal(errors,0)
     log({step:'verified',browser,mode,errors})
     return
   }
   await seed()
   await click(button('Check again'))
   step='valid library'
 }
 await txt('Library found').waitFor({timeout:21000})
 assert.equal((await get('/api/settings/cloud/setup'))[provider].preview.summary.titles,1)
 if(baidu){
   assert.deepEqual(await (await post({action:'start'},login)).json(),{state:'connected'})
   assert.ok(!JSON.stringify(await get('/api/settings/cloud/setup')).includes('7000001'))
 }
 if (connect) {
   const sealed=await readFile(join(root,'settings/cloud-r2.dpapi'))
   assert.ok(!sealed.includes(keys.secret))
   assert.ok(!JSON.stringify(await get('/api/settings/cloud')).includes(keys.key))
   assert.equal((await post(keys,'/api/settings/cloud/connect')).status,409)
 }
 await shot('review')
 mark('Review the backup before restoring')
 await pause(2900)
 await click(txt('Download to this PC'),250)
 await button('Restore and download').waitFor()
 await shot('choice')
 if(mode==='download'||mode==='baidu-download'||mode==='baidu-manual'){
   step='restore and download'
   await click(button('Restore and download'))
   await txt('Open library').waitFor({timeout:20000})
   await txt('Saved on this PC').waitFor({timeout:20000})
   for(const [key,body] of files)if(key!==indexName)assert.ok(body.equals(await readFile(join(root,key))))
   const done=await get('/api/settings/cloud')
   assert.ok(!done.cdn&&done.mount.mode==='local')
   assert.equal(errors,0)
   log({step:'verified',browser,mode,errors})
   return
 }
 mark('Choose Read from CDN to skip the full download')
 await click(txt('Read from CDN'),1550)
 await click(button('Restore library'),1950)
 mark('Restore the metadata first')
 await txt('Open library').waitFor({timeout:17000})
 await wait(360)
 await shot('ready')
 const loaded=await get('/api/settings/cloud')
 assert.ok(loaded.cdn&&loaded.provider===provider&&loaded.paused&&!loaded.r2.enabled&&loaded.mount.mode==='stream')
 assert.equal((await post({cdn:false},'/api/settings/cloud',{},'PATCH')).status,409)
 assert.equal((await post({provider:baidu?'r2':'baidu'},'/api/settings/cloud',{},'PATCH')).status,409)
 if(baidu)assert.equal((await post({action:'start'},login)).status,409)
 assert.equal((await post({r2Enabled:true},'/api/settings/cloud',{},'PATCH')).status,409)
 assert.ok(!(await readdir(root)).includes('library'))
 mark('Your shelves are ready. Downloads can wait.')
 await click(txt('Open library'),2900)
 await txt('The Lantern Railway').waitFor()
 await wait(600)
 await page.locator('main .book-art img').first().waitFor()
 await shot('library')
 mark('Open a book from your restored library')
 await click(txt('The Lantern Railway'),1850)
 await page.locator('main :is(h1,h2)').first().waitFor()
 await wait(550)
 await shot('book')
 mark('Read directly from the CDN')
 const read = page.locator('main').getByText('Read',{exact:true}).first()
 await click(read,2500)
 await page.getByText(/midnight the last train|Tepat tengah malam/).first().waitFor()
 await wait(600)
 await shot('reader')
 assert.ok(traffic>0)
 if(mode==='simple'){
   step='same-origin fallback'
   const fallback=await get('/api/chapters/first?reader=1&local=1')
   assert.match(JSON.stringify(fallback.source),/midnight the last train/)
   assert.match(JSON.stringify(fallback.translation),/Tepat tengah malam/)
   const art=await fetch(origin+'/api/novels/book/cover?local=1')
   assert.equal(art.status,200)
   assert.ok(cover.equals(Buffer.from(await art.arrayBuffer())))
 }
 assert.ok(!(await readdir(root)).includes('library'))
 await pause(4200)
 if(!record){
  step='download later'
  await page.goto(origin+'/cloud-backup')
  await click(button('Download to this PC'))
  await button('Pause download').waitFor()
  await wait(100)
  await button('Pause download').tap()
  await button('Resume download').waitFor()
  await shot('paused')
  await button('Resume download').tap()
  await txt('Saved on this PC').waitFor()
  await shot('local')
  for(const [key,body] of files)if(key!==indexName)assert.ok(body.equals(await readFile(join(root,key))))
  const done=await get('/api/settings/cloud')
  assert.ok(!done.cdn&&done.mount.mode==='local')
  assert.equal((await post({cdn:true},'/api/settings/cloud',{},'PATCH')).status,200)
 }
 log({step:'verified',browser,mode,traffic,errors})
 assert.equal(errors,0)
} catch(e) {
 log({step,errors,error:e.name,message:String(e.message).replace(/https?:\S+/g,'[url]').slice(0,148),at:e.stack.split('\n').find(l=>l.includes('cloud-setup.browser.mjs:'))?.split('browser.mjs:')[1]?.slice(0,8)})
 if(page) {
  await page.screenshot({path:join(out,browser+'-failure.png'),scale:'css'}).catch(()=>{})
  log({body:(await page.locator('main').textContent({timeout:1500}).catch(()=>''))?.trim().replace(/\s+/g,' ').slice(0,280)})
 }
 process.exitCode=1
}finally {
 if(ctx)await ctx.close()
 if(video){
  await writeFile(join(out,'timeline.json'),JSON.stringify({duration:(Date.now()-start)/1000,events}))
  await video.saveAs(join(out,'take.webm'))
  await video.delete()
 }
 if(driver)await driver.close()
 if(srv&&srv.exitCode===null){srv.kill();await once(srv,'exit')}
 if(!/^demo-[a-zA-Z0-9]{6}$/.test(relative(out,root)))throw Error('Unexpected fixture location')
 await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:300})
}
}
