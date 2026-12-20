// Run from the app root with: node tests/verification-integration.mjs [build directory]
// Everything including the owner login, database and site is disposable.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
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
const id = 'demo-reader'
const env = { ...process.env,
  HOST: '127.0.0.1', NITRO_HOST: '127.0.0.1',
  DATABASE_URL: 'file:' + join(data, 'test.db').replaceAll('\\', '/'),
  DATA_DIR: data, OWNER_PASSWORD: randomBytes(24).toString('hex'), OWNER_SESSION_SECRET: randomBytes(32).toString('hex'),
  INKRAIL_DISABLE_BACKGROUND_JOBS: 'true', INKRAIL_DOWNLOAD_WORKERS_ONLY: 'false', SCRAPER_DNS_ENABLED: 'false'
}
delete env.REMOTE_BROWSER_CONTROL
delete env.NUXT_REMOTE_BROWSER_CONTROL
const socket = createServer()
socket.listen(0, '127.0.0.1')
await once(socket, 'listening')
env.NITRO_PORT = env.PORT = String(socket.address().port)
socket.close()
const origin = 'http://127.0.0.1:' + env.PORT
const path = '/api/sources/' + id + '/browser'
const sources = [{ id, name:'Demo Reader', verificationView:true,
  browserTargets:[{id:'images',name:'Demo Images',baseUrl:'https://images.invalid/img/sample?ignored=secret#fragment',media:true}] },
  { id:'pc-reader', name:'PC Reader' },
  { id:'photo-reader',name:'Selected Photo',verificationView:true,
    settings:[{key:'imageBrowser',label:'Viewer',type:'select',options:['Windows WebView2']},
      {key:'browserEngine',label:'Forum',type:'select',options:['Windows WebView2']}],
    browserTargets:[{id:'photos',name:'Photo Viewer',baseUrl:'https://images.invalid/img/selected',media:true}] }]
let headers, server
async function launch() {
  await writeFile(join(data,'test.db'), '', { flag:'wx' })
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'db', 'push', '--skip-generate'], { env, windowsHide:true, encoding:'utf8', stdio:'pipe' })
  const registry = await manager.load()
  for (const source of sources) {
    const manifest = manifestSchema.parse({ ...source, version:'1.0.0', mediaType:source.browserTargets?'FORUM':'NOVEL', protocol:1, entry:'index.mjs',
      contentRating:'SAFE', language:'en', icon:'DR', baseUrl:'https://library.invalid/', capabilities:source.id==='photo-reader'?['browser','threads']:['browser'] })
    const dir = join(manager.root, 'packages', source.id)
    await mkdir(dir, { recursive:true })
    await copyFile('tests/fixtures/verification-source.mjs', join(dir, 'index.mjs'))
    if (process.env.INKRAIL_TEST_BROWSER_PATH) {
      const stateDir = join(manager.root,'state',source.id)
      await mkdir(stateDir,{recursive:true})
      await writeFile(join(stateDir,'test-browser.txt'),process.env.INKRAIL_TEST_BROWSER_PATH)
    }
    registry.installed[source.id] = { manifest, directory:source.id, publisher:'9'.repeat(64), repositoryName:'Demo', enabled:true, config:{} }
    registry.owners[source.id] = registry.installed[source.id].publisher
  }
  await manager.save(registry)
  await assert.rejects(manager.invoke(id, 'verificationTab'), /does not support/)
  await assert.rejects(manager.invoke(id, '$verificationView'), /does not support/)
  await assert.rejects(manager.verificationView(id, { action:'start', width:390, height:700 }), { code:'SOURCE_UNAVAILABLE' })
  assert.equal(manager.runners.size, 0)
  server = spawn(process.execPath, [entry], { env, stdio:['ignore','inherit','inherit'], windowsHide:true })
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) throw Error('Server stopped')
    try {
      if ((await fetch(origin + '/api/browser/sessions', { signal:AbortSignal.timeout(3000) })).status < 500) break
    } catch {}
    await delay(250)
  }
  const login = await fetch(origin+'/api/auth/login', {method:'POST', headers:{'content-type':'application/json',origin}, body:JSON.stringify({password:env.OWNER_PASSWORD})})
  assert.equal(login.status, 200)
  headers = { 'content-type':'application/json', origin, 'x-inkrail-view':'1', cookie:login.headers.getSetCookie()[0].split(';')[0] }
}
const post = (body, extra = {}, url = path+'-view') => fetch(origin+url, {method:'POST', headers:{...headers, ...extra}, body:JSON.stringify(body)})
async function security() {
  const begin = { action:'start', width:390, height:620 }
  const remote = { 'x-forwarded-for':'192.0.2.1' }
  const permission = (remoteEnabled, extra = {}) => fetch(origin+'/api/browser/sessions', {
    method:'PATCH', headers:{ ...headers, ...extra }, body:JSON.stringify({ remoteEnabled })
  })
  assert.equal((await post(begin, remote)).status, 403)
  const forumPath='/api/sources/photo-reader/browser'
  const remoteForum={action:'open',viewport:{width:390,height:700}}
  assert.equal((await post(remoteForum, remote, forumPath)).status,403)
  const account='/api/extensions/photo-reader/threads'
  const signIn={action:'connect',username:'demo',password:'sample'}
  assert.equal((await post(signIn,{cookie:''},account)).status,401)
  assert.equal((await post({...signIn,allowLoginHandoff:true},remote,account)).status,400)
  assert.deepEqual(await (await post(signIn,remote,account)).json(),{status:'close_browser'})
  assert.deepEqual(await (await post({...signIn,password:'wrong'},{},account)).json(),{status:'invalid_credentials'})
  assert.equal((await post({action:'checkImages'},{},account)).status,400)
  assert.equal((await permission(true,remote)).status, 403)
  assert.equal((await permission(true)).status, 200)
  assert.deepEqual(await (await post(signIn,remote,account)).json(),{status:'ok'})
  console.log('API • owner-only sign-in, browser permissions and rejected legacy image check passed')
  assert.equal((await post(begin, {cookie:''})).status, 401)
  for (const forged of [{origin:'https://other.invalid'}, {origin:''}, {'x-inkrail-view':'0'}, {'sec-fetch-site':'cross-site'}]) {
    assert.equal((await post(begin, forged)).status, 403)
  }
  for (const invalid of [{...begin,url:'https://other.invalid'}, {...begin,width:5000}, {action:'type'}, {action:'tap',x:-1,y:4}]) {
    assert.equal((await post(invalid)).status, 400)
  }
  assert.equal((await post(begin)).status, 410)
  assert.equal((await post(begin, {}, '/api/sources/pc-reader/browser-view')).status, 410)
  assert.equal((await post({...remoteForum,mediaToken:'d597cf3d-a107-463b-8a0b-2504904a8d04'},{},forumPath)).status,400)
  assert.equal((await post({...remoteForum,action:'close'},{},forumPath)).status,400)
  const forumSession=await post(remoteForum,{},forumPath)
  assert.equal(forumSession.status,200)
  assert.equal((await forumSession.json()).forumIssue,'verification')
  assert.equal((await post(begin,{},forumPath+'-view')).status,200)
  assert.equal((await post({action:'close'},{},forumPath)).status,200)
  assert.equal((await post(begin,{},forumPath+'-view')).status,410)
  console.log('API • authorized WebView2 forum view, status and isolation from photo tokens passed')
  assert.equal((await post({action:'open'}, {}, path)).status, 200)
  const imagesPath=path.replace(id,id+'~images')
  const viewport={width:384,height:700}
  assert.equal((await post({action:'open',viewport}, {}, path)).status,400)
  assert.equal((await post({action:'close',viewport}, {}, imagesPath)).status,400)
  assert.equal((await post({action:'close',acceptImage:true}, {}, path)).status,400)
  assert.equal((await post({action:'close',acceptImage:true}, {}, imagesPath)).status,400)
  assert.equal((await post({action:'open',acceptImage:true}, {}, imagesPath)).status,400)
  for (const invalid of [{width:312,height:700},{...viewport,height:5000},{...viewport,width:420.5},{...viewport,url:'https://other.invalid'}]) {
    assert.equal((await post({action:'open',viewport:invalid}, {}, imagesPath)).status,400)
  }
  assert.equal((await post({action:'open',mediaToken:'d597cf3d-a107-463b-8a0b-2504904a8d04'}, {}, path)).status, 400)
  assert.equal((await post({action:'open',url:'https://example.invalid'}, {}, imagesPath)).status, 400)
  assert.equal((await post({action:'open'}, {}, path.replace(id,id+'~unknown'))).status, 404)
  assert.equal((await post({action:'open',mediaToken:'d597cf3d-a107-463b-8a0b-2504904a8d04',viewport}, {}, imagesPath)).status, 200)
  const imageLease = await (await post(begin,remote,imagesPath+'-view')).json()
  assert.equal((await post({action:'frame',view:imageLease.view},remote,imagesPath+'-view')).status,200)
  assert.equal((await post({action:'frame',view:imageLease.view},remote)).status,410)
  assert.equal((await post({action:'close'}, {}, imagesPath)).status,200)
  const connect = await post(begin, remote)
  assert.equal(connect.status, 200)
  const { view } = await connect.json()
  const first = await post({action:'frame',view})
  assert.equal(first.status, 200)
  assert.match(first.headers.get('cache-control'), /no-store/)
  assert.equal(first.headers.get('cross-origin-resource-policy'), 'same-origin')
  assert.equal(first.headers.get('content-type'), 'image/jpeg')
  const frame = first.headers.get('x-inkrail-frame')
  assert.equal(Buffer.from(await first.arrayBuffer()).readUInt16BE(), 0xffd8)
  assert.equal((await post({action:'frame',view,frame})).status, 204)
  assert.equal((await post({action:'frame',view},{cookie:''})).status, 401)
  assert.equal((await post({action:'frame',view},{},'/api/sources/pc-reader/browser-view')).status, 410)
  const tap = {action:'tap',view,frame,x:.5,y:.5}
  assert.equal((await permission(false)).status, 200)
  assert.equal((await post({action:'frame',view},remote)).status, 403)
  assert.equal((await post(tap,remote)).status, 403)
  assert.equal((await permission(true)).status, 200)
  assert.equal((await post({...tap,x:1.1})).status, 400)
  assert.equal((await post(tap)).status, 204)
  assert.equal((await post(tap)).status, 409)
  assert.equal((await post({action:'end',view})).status, 204)
  assert.equal((await post({action:'frame',view})).status, 410)
  assert.equal((await post({action:'close'}, {}, path)).status, 200)
  console.log('API • permissions, origin, schema, runner isolation, JPEG, unchanged image, stale tap and end passed')
}

async function selectedPhoto() {
  const endpoint='/api/sources/photo-reader~photos/browser'
  const selection='a'.repeat(32), other='b'.repeat(32)
  const open={action:'open',selection,viewport:{width:384,height:656},mediaToken:'d597cf3d-a107-463b-8a0b-2504904a8d04'}
  const close={action:'close',selection}
  const send=(body,extra)=>post(body,extra,endpoint)
  assert.equal((await send(open,{cookie:''})).status,401)
  assert.equal((await send({...open,mediaToken:undefined})).status,400)
  assert.equal((await send({...open,viewport:undefined})).status,400)
  assert.equal((await send({...open,selection:'plain'})).status,400)
  assert.equal((await post(open,{},path.replace(id,id+'~images'))).status,400)
  assert.equal((await send({action:'status'})).status,400)
  assert.equal((await send(open)).status,200)
  const result=await (await send({action:'status',selection})).json()
  assert.equal(result.canClose,true)
  assert.equal(result.selection,undefined)
  assert.equal((await send({...open,selection:other})).status,409)
  assert.equal((await send({...close,selection:other,acceptImage:true})).status,410)
  assert.equal((await send({...close,selection:other})).status,410)
  assert.equal((await (await send(close)).json()).status,'CLOSED')
  assert.equal((await send(close)).status,410)
  assert.equal((await send({action:'open'})).status,200)
  assert.equal((await send(open)).status,409)
  assert.equal((await send(close)).status,410)
  assert.equal((await (await send({action:'close'})).json()).status,'CLOSED')
  console.log('API • photo selection is owner-only, separate from Settings and safe across stale closes')
}

async function mobile(engine, width, height, sourceSettings = false) {
  const browser = await engine.launch()
  const label = engine.name() + '-' + width
  try {
    const page = await browser.newPage({ viewport:{width,height}, isMobile:true, hasTouch:true, serviceWorkers:'block',
      extraHTTPHeaders:{ 'x-forwarded-for':'192.0.2.1' } })
    const errors = [], replies = [], actions = []
    page.on('pageerror', e => errors.push(e.message))
    page.on('request', r => { if (r.url().endsWith('/browser-view')) actions.push(r.postDataJSON().action) })
    page.on('response', r => { if (r.url().endsWith('/browser-view')) replies.push(r.status()) })
    await page.context().addCookies([{name:'inkrail_session',value:headers.cookie.split('=')[1],url:origin,httpOnly:true}])
    page.setDefaultTimeout(18000)
    await page.goto(origin + (sourceSettings ? '/extension-settings?source=' : '/settings?source=') + id)
    const sessions = page.locator('#browser-sessions')
    const row = sessions.locator('article[aria-label="'+(sourceSettings?'Demo Images':'Demo Reader')+'"]')
    const verify = row.getByRole('button',{name:'Verify here',exact:true})
    await verify.waitFor()
    const testImage = sessions.locator('article[aria-label="Demo Images"]').getByRole('link',{name:'Open test image in browser'})
    assert.equal(await testImage.getAttribute('href'),'https://images.invalid/img/sample')
    assert.equal(await testImage.getAttribute('target'),'_blank')
    assert.match(await testImage.getAttribute('rel'),/noreferrer/)
    assert.equal(await sessions.getByRole('button',{name:'Verify here',exact:true}).count(),sourceSettings?2:4)
    await verify.scrollIntoViewIfNeeded()
    if (!sourceSettings) assert.equal(await sessions.getByRole('button',{name:'Open browser',exact:true}).count(),1)
    assert.equal(await sessions.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true)
    await sessions.screenshot({path:'work/verify-sessions-' + label + '.png'})
    await verify.tap()
    const modal = page.getByRole('dialog')
    const canvas = modal.locator('canvas.live')
    try { await canvas.waitFor() } catch (e) { console.error('Modal', await modal.innerText().catch(()=>''), replies.slice(-6), errors); throw e }
    const bounds = await modal.boundingBox()
    if (sourceSettings) assert.equal(await modal.getByRole('link',{name:'Open test image'}).getAttribute('href'),'https://images.invalid/img/sample')
    else assert.equal(await modal.getByRole('link',{name:'Open test image'}).count(),0)
    assert.ok(bounds.x >= -1 && bounds.y >= -1 && bounds.x + bounds.width <= width+1 && bounds.y + bounds.height <= height+1, JSON.stringify(bounds))
    assert.equal(await modal.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1), true)
    await page.screenshot({path:'work/verify-view-' + label + '.png'})
    if (width === 402) {
      await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
      await modal.getByText('View paused while you were away.').waitFor()
      assert.equal(await modal.locator('canvas').evaluate(el => el.width),0)
      // The previous PC frame can still be finishing when we reconnect.
      // Only a local view may be retried. Opening the browser, navigating
      // the source or replaying input would start a second check.
      const requestsBefore=actions.filter(a=>a==='start').length
      let busy=false
      const busyOnce=async route=>{
        const action=route.request().postDataJSON().action
        if (!busy && action==='start') {
          busy=true
          return route.fulfill({status:429,body:'View busy.'})
        }
        return route.continue()
      }
      await page.route('**/browser-view',busyOnce)
      await modal.getByRole('button',{name:'Reconnect'}).tap()
      try { await canvas.waitFor() }
      catch (e) { console.error('Reconnect',await modal.innerText().catch(()=>''),actions.slice(-8),replies.slice(-8));throw e }
      await page.unroute('**/browser-view',busyOnce)
      assert.ok(busy)
      const started=actions.filter(a=>a==='start').length-requestsBefore
      assert.ok(started>=2 && started<=4)
      assert.equal(actions.filter(a=>a==='tap' || a==='scroll').length,0)
      console.log(label,'• resumed a busy local view with no duplicate input')
    }
    const box = await canvas.boundingBox()
    const xy = await canvas.evaluate(el => {
      const ctx = el.getContext('2d')
      const colors = ctx.getImageData(Math.floor(el.width/2),0,1,el.height).data
      const rows = []
      for (let y = 0; y < el.height; y++) {
        const [r,g,b] = colors.slice(4*y,4*y+3)
        if (Math.abs(r-56) + Math.abs(g-69) + Math.abs(b-124) < 25) rows.push(y)
      }
      if (rows.length < 15) throw Error('Test button not in view')
      return (rows.at(-1)+rows[0]) / (2*el.height)
    })
    await page.touchscreen.tap(box.x + box.width * .5, box.y + box.height * xy)
    await modal.getByText('Ready',{exact:true}).waitFor()
    await page.waitForFunction(() => {
      const el = document.querySelector('canvas.live')
      if (!el) return false
      const data = el.getContext('2d').getImageData(Math.floor(el.width*.35),0,1,el.height).data
      return data.some((v,i) => i % 4 === 0 && v < 35 && data[i+1] > 95 && data[i+2] < 100)
    })
    assert.equal(actions.filter(a => a === 'tap').length,1)
    await page.screenshot({path:'work/verify-ready-' + label + '.png'})
    await page.mouse.move(box.x + box.width * .4, box.y + box.height * .85)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width * .4, box.y + box.height * .18,{steps:5})
    await page.mouse.up()
    await page.waitForFunction(() => {
      const el = document.querySelector('canvas.live')
      if (!el) return false
      return el.getContext('2d').getImageData(10, el.height-15,1,1).data[0] < 200
    })
    assert.equal(actions.filter(a => a === 'scroll').length,1)
    assert.equal(actions.filter(a => a === 'tap').length,1)
    await modal.getByRole('button',{name:'Close dialog'}).tap()
    await modal.waitFor({state:'hidden'})
    await delay(550)
    assert.equal(actions.at(-1),'end')
    await row.getByRole('button',{name:'View here',exact:true}).tap()
    await canvas.waitFor()
    await modal.getByRole('button',{name:'Close browser'}).tap()
    await modal.waitFor({state:'hidden'})
    await verify.waitFor()
    await row.getByText(/Inkrail will reuse this profile/).waitFor()
    assert.deepEqual(errors, [])
    console.log(label,sourceSettings?'source settings':'central settings','• viewport',box.width,box.height,'• tap, swipe, live update, dismiss, reconnect, finish passed')
  } finally { await browser.close() }
}
try {
  await launch()
  await security()
  await selectedPhoto()
  await mobile(webkit,402,874)
  await mobile(chromium,360,780,true)
  await mobile(webkit,320,640)
  await mobile(chromium,844,390,true)
  if (process.env.INKRAIL_TEST_FORUM === '1') {
    const child=spawn(process.execPath,['--test','tests/forum.browser.mjs'],{
      env:{...process.env,INKRAIL_TEST_PORT:env.PORT,INKRAIL_TEST_DEMO_SESSION:headers.cookie},windowsHide:true,stdio:'inherit'
    })
    const [exit]=await once(child,'exit')
    assert.equal(exit,0,'Forum mobile test failed')
  }
} finally {
  if (server && server.exitCode === null) { server.kill(); await once(server,'exit') }
  manager.close()
  if (data.startsWith(base + sep + 'verification-test-')) await rm(data,{recursive:true,force:true,maxRetries:5})
}
