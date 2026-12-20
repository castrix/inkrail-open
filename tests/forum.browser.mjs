// Run against a local preview build. Only synthetic data reaches the page.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium, webkit } from 'playwright'
import { readFile } from 'node:fs/promises'
import sharp from 'sharp'
import { checkForumStreams } from './fixtures/forum-stream.mjs'
const artwork = await readFile('public/dusk-rail.webp')
const small = await sharp(artwork).resize(160,120).webp().toBuffer()
const vertical = await sharp(artwork).resize(135,240).jpeg().toBuffer()
const large = await sharp(artwork).resize(1280,960).webp().toBuffer()
const tabFrame = await sharp(artwork).resize(384,700).jpeg().toBuffer()
const token = n => '162d8f8a-b087-4e8d-a56f-' + String(n).padStart(12, '0')
const origin = 'http://127.0.0.1:' + (process.env.INKRAIL_TEST_PORT || 4023)
const manifest = {
  id: 'fixtureforum', name: 'SimpCity', icon: 'SC', version: '1.0.0', language: 'en', contentRating: 'ADULT',
  baseUrl: 'https://simpcity.cr', mediaType: 'FORUM', capabilities: ['threads', 'browser'], filters: [], settings: []
}
const path = '/sources/' + manifest.id
const api = '/api/extensions/' + manifest.id + '/threads'
const thread = (id, title, unread = false) => ({ id: String(id), title, unread, thumbnail:token(id), path: '/threads/test.' + id + '/' + (unread ? 'unread' : ''),
  author: 'Sam Carter', forum: id === 1 ? 'Street photography' : 'Travel journals', replies: String(id * 12), views: id + 'K', activity: Math.floor(Date.now() / 1000) - 2700 * id })
const first = [thread(1, 'Night walks in Tokyo', true), thread(2, 'The best train rides through the mountains'), thread(3, 'Share your favorite summer spot', true), thread(4, 'Cafés open after midnight')]
function read(input) {
  const page = input.page === 'unread' ? 2 : input.page==='latest' ? 12 : input.page
  return {status:'ok',thread:{id:input.id, path:'/threads/test.' + input.id + '/', title:first[Number(input.id)-1]?.title || 'A little journey',
    forum:'Street photography', page, pages:12, focus:input.post || (input.page==='latest'?'202':undefined),posts:[
      {id:'200',author:'Sam Carter',role:'Contributor',unread:page===2,number:page*10+1,createdAt:1797028230,parts:[
        {kind:'text',text:'Our first stop was the '},{kind:'element',format:'strong',children:[{kind:'text',text:'night train'}]},
        {kind:'text',text:'. A few favorites from the journey.'},
        {kind:'element',format:'br',children:[]},
        ...[10,11,12].map(n=>({kind:'image',token:token(n),full:token(n+60),label:'Night sky '+n,href:n===11?'https://goonbox.cr/img/demoPicture':undefined})),
        {kind:'element',format:'spoiler',label:'Show the itinerary',children:[{kind:'text',text:'Train to the coast'},{kind:'image',token:token(16)}]},
      ],reactions:'June and 3 others'},
      {id:'201',author:'June Park',number:page*10+2,createdAt:1797029330,parts:[
        {kind:'element',format:'blockquote',label:'Sam Carter said',post:'200',children:[{kind:'text',text:'Our first stop was the night train.'}]},
        {kind:'text',text:'Here’s the clip from the last stop.'},
        {kind:'video',token:token(14),poster:token(15)},{kind:'audio',token:token(23)},
        {kind:'embed',provider:'YouTube',key:'abc_1234567',poster:token(82)},
        {kind:'embed',provider:'Turbo',token:token(80),poster:token(83),key:'ABCDEF0123456',href:'https://turbo.cr/embed/ABCDEF0123456'},
        {kind:'embed',provider:'Twitch',key:'train',variant:'channel'},
        {kind:'embed',provider:'External',token:token(81),poster:token(84),key:'player',href:'https://player.example.org/film/x1'},
        {kind:'embed',provider:'External',label:'TikTok',key:'player',href:'https://www.tiktok.com/@fixture/video/123456789123',player:'https://www.tiktok.com/player/v1/123456789123'},
        {kind:'share',token:token(55),href:'https://imgbox.com/example',label:'Album from Japan'},
        {kind:'thread',id:'3',page:1,text:'See the companion thread'}]},
      {id:'202',author:'Rain',number:page*10+3,parts:[{kind:'text',text:'x'.repeat(320)}]}
    ]}}
}
for (const engine of [webkit, chromium]) test(engine.name() + ' forum access, watched activity and private search on mobile', async () => {
  const browser = await engine.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true })
    // Playwright's serviceWorkers:'block' reads navigator.serviceWorker
    // inside opaque frames, which itself throws. Disable it only in the app.
    await page.addInitScript(()=>{if(window===window.top)Reflect.deleteProperty(Navigator.prototype,'serviceWorker')})
    page.setDefaultTimeout(7500)
    const errors = [], calls = [],requests=[],media=[]
    const scripts=new Set()
    page.on('request',req=>{if(req.resourceType()==='script')scripts.add(req.url())})
    page.on('pageerror', error => errors.push(error.message))
    const capture = async name => {
      if (process.env.INKRAIL_SHOTS && engine === webkit) await page.screenshot({ path: process.env.INKRAIL_SHOTS + '-forum-' + name + '.png', animations:'disabled' })
    }
    const fit = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    let state = 'owner', imageAccess='missing', connectResult='verification'
    let windowsForum=false, canControl=true, forumOpen=false, forumApproved=false, accountScreen=false
    const forumActions=[]
    const browserActions=[]
    const demo=process.env.INKRAIL_TEST_DEMO_SESSION
    const inputActions=[]
    let imageTab=false,nativeGallery=false
    const outsideRequests=[]
    await page.route('https://**/*',route=>{outsideRequests.push(route.request().resourceType());return route.abort()})
    await page.route('**/api/**', async route => {
      const req = route.request()
      const u = new URL(req.url())
      const send = (json, status = 200) => route.fulfill({ json, status }).catch(() => {})
      if(u.pathname.startsWith('/api/extensions/fixtureforum/media/')) {
        const key=u.pathname.split('/').at(-1)
        media.push(key)
        if (key===token(71) && imageAccess) return route.fulfill({status:imageAccess==='open_viewer'?403:404,headers:{'x-inkrail-image-access':imageAccess},body:''})
        if (key===token(83)) return route.fulfill({contentType:'image/jpeg',body:vertical})
        if (key===token(84)) return send({},404)
        if ([token(10),token(11),token(12)].includes(key)) return route.fulfill({contentType:'image/webp',body:small})
        if ([token(70),token(71),token(72)].includes(key)) return route.fulfill({contentType:'image/webp',body:large})
        if(key===token(3)) return send({},404)
        if([token(14),token(23),token(80),token(81)].includes(key)) return send({},404)
        return route.fulfill({contentType:'image/webp',body:artwork}).catch(()=>{})
      }
      if (u.pathname === api) {
        assert.equal(req.method(), 'POST')
        assert.equal(u.search, '')
        const input = req.postDataJSON()
        calls.push(input.action)
        if (state === 'owner') return send({ statusCode: 401, statusMessage: 'Locked' }, 401)
        if (input.action === 'connect') {
          assert.equal(input.username, 'test-user')
          assert.equal(input.password, 'synthetic-input')
          state = connectResult
          return send({ status: state })
        }
        if (input.action === 'disconnect') state = 'signed_out'
        if (input.action === 'check' || input.action === 'disconnect') return send({ status: 'ok' })
        if (state !== 'ok') return send({status:state})
        if (input.action==='preview') {
          assert.deepEqual(input,{action:'preview',token:token(55)})
          return send({status:'ok',preview:[
            {kind:'image',token:token(56),label:'Autumn leaves'},
            {kind:'embed',provider:'External',key:'stream',label:'HLS',href:'https://media.example.org/media_0.m3u8'},
            {kind:'embed',provider:'External',key:'stream',label:'DASH',href:'https://media.example.org/manifest.mpd'}
          ]})
        }
        if (input.action === 'thread') {
          requests.push(input)
          return send(read(input))
        }
        if (input.action === 'search') {
          assert.equal(input.query,'mountain')
          assert.equal(input.titlesOnly, true)
          return send({ status: 'ok', rows:[{...first[1],post:'201'}] })
        }
        if (input.cursor) return send({status: 'ok', rows:[first[3],thread(5, 'New places to stay nearby')]})
        return send({status: 'ok', rows: first, next: 'opaque' })
      }
      if (u.pathname === '/api/extensions') return send({ installed:[{manifest,enabled:true,settings:{},configuredKeys:[],publisher:'0123456789abcdef',running:false}] })
      if (u.pathname === '/api/sources') return send([manifest])
      if (u.pathname==='/api/browser/sessions') return send({local:true,owner:true,canControl,
        sources:[{id:manifest.id,name:manifest.name,host:'simpcity.cr',icon:'SC',waiting:0,enabled:true,running:true,
          ...(windowsForum && {verificationView:true,engine:'Windows WebView2'})},
          {id:manifest.id+'~images',parent:manifest.id,name:'Image host',host:'images.invalid',media:true,engine:nativeGallery?'Windows WebView2':'Chromium',
            testImageUrl:'https://goonbox.cr/img/neutralTest',
            verificationView:true,waiting:0,enabled:true,running:true}]})
      const sessionPath='/api/sources/'+manifest.id+'~images/browser'
      const forumPath='/api/sources/'+manifest.id+'/browser'
      if (windowsForum && u.pathname===forumPath) {
        if (req.method()==='POST') {
          const body=req.postDataJSON()
          forumActions.push(body)
          forumOpen=body.action==='open'
          if(!forumOpen && forumApproved)state='ok'
        }
        return send(forumOpen ? forumApproved ? {status:'READY',canClose:true} :
          {status:'VERIFICATION_REQUIRED',canClose:true,forumIssue:accountScreen?'signed_out':'verification'} :
          {status:'CLOSED',canClose:false})
      }
      if (windowsForum && u.pathname===forumPath+'-view') {
        const body=req.postDataJSON()
        if(body.action==='start')return send({view:'demo-forum'})
        if(body.action==='frame' && !body.frame)return route.fulfill({contentType:'image/jpeg',body:tabFrame,headers:{'x-inkrail-frame':'mock'}}).catch(()=>{})
        if(body.action==='tap')forumApproved=true
        return route.fulfill({status:204}).catch(()=>{})
      }
      if (demo && (u.pathname===sessionPath || u.pathname===sessionPath+'-view')) {
        if (req.method()==='POST') {
          const body=req.postDataJSON()
          if(u.pathname===sessionPath) {
            browserActions.push(body)
          } else if(body.action==='tap'||body.action==='scroll') inputActions.push(body.action)
        }
        const response=await route.fetch({url:origin+u.pathname.replace(manifest.id,'demo-reader'),
          headers:{...req.headers(),origin,cookie:demo},maxRedirects:0})
        if(u.pathname===sessionPath && req.method()==='POST' && (await response.json()).imageReady) imageAccess=''
        return route.fulfill({response}).catch(()=>{})
      }
      if (u.pathname===sessionPath) {
        if (req.method()==='POST') {
          const body=req.postDataJSON()
          browserActions.push(body)
          imageTab=body.action==='open'
          if (!imageTab) imageAccess=''
        }
        return send(imageTab ? {status:'READY',canClose:true} : {status:'CLOSED',canClose:false})
      }
      if (u.pathname===sessionPath+'-view') {
        const body=req.postDataJSON()
        if (body.action==='start') return send({view:'demo'})
        if (body.action==='frame' && !body.frame) return route.fulfill({contentType:'image/jpeg',body:tabFrame,headers:{'x-inkrail-frame':'test'}})
        return route.fulfill({status:204})
      }
      if (u.pathname.endsWith('/browser') && req.method()==='GET' && !u.search) return send({status:'CLOSED',canClose:false})
      if (u.pathname.endsWith('/browser')) {
        errors.push('Unexpected browser request for image')
        return send({})
      }
      if (u.pathname.endsWith('/browse')) errors.push('Unexpected public book request')
      if (u.pathname.endsWith('worker-count')) return send(0)
      if (u.pathname === '/api/libraries') return send([])
      return send({})
    })
    await page.goto(origin + '/login')
    await page.waitForFunction(() => document.querySelector('#__nuxt').__vue_app__?.config.globalProperties.$router)
    const go = url => page.evaluate(next => document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$router.push(next),url)
    const named = (role,name) => page.getByRole(role,{name,exact:true})
    const jumpBottom = async destination => {
      const before = { url: page.url(), calls: calls.length }
      await named('button','Jump to bottom').tap()
      await page.waitForFunction(() => {
        const main = document.querySelector('.room-framed > main')
        const frame = main && getComputedStyle(main).overflowY === 'auto' ? main : document.scrollingElement
        return frame.scrollHeight - frame.clientHeight - frame.scrollTop < 2
      })
      assert.ok(await destination.evaluate(el => el === document.activeElement))
      assert.deepEqual({ url: page.url(), calls: calls.length }, before)
    }
    await page.waitForFunction(()=>document.querySelector('#__nuxt').__vue_app__?.config.globalProperties.$router.currentRoute.value.path==='/login')
    await go(path)
    await named('button','Show adult sources').waitFor()
    assert.deepEqual(calls, [])
    await named('button','Show adult sources').click()
    await named('link','Unlock Inkrail').waitFor()
    windowsForum=true
    canControl=false
    state='verification'
    await named('button','Refresh threads').click()
    await page.getByText('Verification needed',{exact:true}).waitFor()
    await page.locator('.notice').getByRole('link',{name:'Source settings'}).waitFor()
    assert.equal(await named('button','Verify here').count(),0)
    canControl=true
    state='unavailable'
    await named('button','Refresh threads').click()
    await named('button','Check browser').waitFor()
    assert.deepEqual(forumActions,[])
    accountScreen=true
    await named('button','Check browser').tap()
    const forumDialog=named('dialog','SimpCity verification')
    await forumDialog.getByRole('button',{name:'Open on PC'}).waitFor()
    await fit()
    await forumDialog.getByRole('button',{name:'Close browser'}).tap()
    await forumDialog.waitFor({state:'hidden'})
    accountScreen=false
    state='verification'
    await named('button','Refresh threads').click()
    const verify=async()=>{
      const count=forumActions.length
      await named('button','Verify here').tap()
      await forumDialog.locator('canvas.live').waitFor()
      await forumDialog.getByText(/simpcity.cr · Windows WebView2/).waitFor()
      assert.deepEqual(Object.keys(forumActions[count]).sort(),['action','viewport'])
      assert.equal(forumActions[count].action,'open')
      assert.ok(forumActions[count].viewport.width>=320 && forumActions[count].viewport.height>=160)
      await fit()
      await forumDialog.locator('canvas.live').tap()
      await forumDialog.waitFor({state:'hidden'})
      assert.deepEqual(forumActions.slice(count+1),[{action:'close'}])
    }
    await verify()
    await page.locator('button.thread').first().waitFor()
    forumApproved=false
    state='verification'
    await page.locator('button.thread').first().tap()
    await verify()
    await page.locator('.thread-reader article').first().waitFor()
    await named('button','Back to Watched').tap()
    await page.locator('button.thread').first().waitFor()
    requests.length=0
    windowsForum=false
    console.log(engine.name(),'WebView2 forum • permission, offline, mobile sign-in, watched, thread handoff and back passed')
    state = 'signed_out'
    await named('button','Refresh threads').click()
    await page.getByText('Connect SimpCity',{exact:true}).waitFor()
    await fit()
    await capture('signed-out')
    await page.locator('.notice').getByRole('link',{name:'Source settings'}).click()
    const username = page.getByLabel('Username or email')
    await username.waitFor()
    await named('button','Open browser').waitFor()
    const choice=page.getByRole('group',{name:'Open GoonBox images'})
    const deviceChoice=choice.getByRole('button',{name:'Browser',exact:true})
    const pcChoice=choice.getByRole('button',{name:'Inkrail',exact:true})
    assert.equal(await pcChoice.getAttribute('aria-pressed'),'true')
    await deviceChoice.tap()
    assert.equal(await deviceChoice.getAttribute('aria-pressed'),'true')
    // The fake manifest is only registered on client requests. Start a new
    // document and re-enter settings through the same client route.
    const sourceSettings=page.url().slice(origin.length)
    await page.goto(origin+'/login')
    await page.waitForFunction(()=>document.querySelector('#__nuxt').__vue_app__?.config.globalProperties.$router.currentRoute.value.path==='/login')
    await go(sourceSettings)
    await deviceChoice.waitFor()
    assert.equal(await deviceChoice.getAttribute('aria-pressed'),'true')
    assert.deepEqual(browserActions,[])
    await page.locator('.session-link').click()
    await page.waitForFunction(() => {
      const bounds = document.querySelector('.session-controls button')?.getBoundingClientRect()
      return bounds && bounds.y > 0 && bounds.bottom < window.innerHeight - 48
    })
    await username.scrollIntoViewIfNeeded()
    await fit()
    await capture('settings')
    await username.fill('test-user')
    await page.getByPlaceholder('Forum password').fill('synthetic-input')
    await named('button','Sign in').click()
    await page.locator('.account [role=status]').waitFor()
    assert.equal(await page.getByPlaceholder('Forum password').inputValue(),'')
    assert.ok((await page.locator('.account [role=status]').innerText()).includes('browser'))
    state = 'ok'
    await named('button','Check sign-in').click()
    await page.locator('.account [role=status] a').click()
    await page.getByText(first[0].title,{exact:true}).waitFor()
    assert.equal(await page.locator('button.thread').count(),4)
    assert.equal(await page.locator('button.thread').first().getAttribute('href'),null)
    await page.locator('.thread .thumb img').first().waitFor()
    await page.locator('.thread .thumb.blank').first().waitFor()
    await fit()
    await capture('watched')
    assert.equal(requests.length,0)
    await page.locator('.thread').first().click()
    const reader = page.locator('.thread-reader')
    await reader.locator('article').first().waitFor()
    assert.ok(page.url().startsWith(origin+path+'#thread-1-latest'))
    assert.deepEqual(requests.at(-1),{action:'thread',id:'1',page:'latest'})
    await reader.locator('.page').getByText('12',{exact:true}).waitFor()
    assert.equal(await reader.locator('.reader-nav [aria-label="Next page"]').isDisabled(),true)
    assert.equal(await reader.locator('.highlight').count(),0)
    await named('button','Refresh thread').click()
    await page.waitForFunction(()=>document.querySelector('.thread-reader')?.getAttribute('aria-busy')==='false')
    assert.equal(requests.at(-1).page,'latest')
    assert.equal(page.context().pages().length,1)
    await reader.getByText('night train',{exact:true}).waitFor()
    await reader.locator('.grid-photos img').first().waitFor()
    assert.ok(!media.includes(token(14)) && !media.includes(token(16)))
    assert.equal(await reader.locator('iframe').count(),0)
    await fit()
    await capture('reader')
    const deviceLink=reader.getByRole('link',{name:'Open in browser · Night sky 11'})
    assert.equal(await deviceLink.getAttribute('href'),'https://goonbox.cr/img/demoPicture')
    assert.equal(await deviceLink.getAttribute('target'),'_blank')
    assert.match(await deviceLink.getAttribute('rel'),/noreferrer/)
    await named('button','Preview in Inkrail · Night sky 11').tap()
    await page.getByText('Preview · 160 × 120',{exact:true}).waitFor()
    assert.equal(await named('link','Open original in browser').getAttribute('href'),'https://goonbox.cr/img/demoPicture')
    assert.equal(await named('button','Verify here').count(),0)
    assert.equal(media.includes(token(71)),false)
    await named('button','Close image').tap()
    assert.deepEqual(browserActions,[])
    await go(sourceSettings)
    await pcChoice.tap()
    await go(path)
    await page.locator('button.thread').first().click()
    const watchedBeforeReader=calls.filter(action=>action==='watched').length
    await reader.locator('.grid-photos img').first().waitFor()
    assert.equal(await deviceLink.count(),0)
    assert.ok(!media.includes(token(70)))
    assert.equal(await reader.locator('.grid-photos img').first().evaluate(img=>img.naturalWidth),160)
    await named('button','View image · Night sky 10').click()
    await named('dialog','Image viewer').waitFor()
    await page.locator('.full-image img').waitFor()
    await page.getByText('1280 × 960',{exact:true}).waitFor()
    assert.equal(await page.locator('.full-image img').evaluate(img=>img.naturalWidth),1280)
    await named('button','Zoom image').click()
    await page.locator('.canvas.zoom').waitFor()
    await named('button','Next image').click()
    await page.locator('.full-image img[alt="Night sky 11"]').waitFor()
    await page.getByText('Preview · 160 × 120',{exact:true}).waitFor()
    await page.getByText(/GoonBox could not find this image/).waitFor()
    const viewer=named('dialog','Image viewer')
    await viewer.getByRole('link',{name:'Open in browser'}).waitFor()
    assert.equal(await named('button','Retry original').count(),0)
    assert.equal(await named('button','Verify on PC').count(),0)
    assert.equal(await named('button','Get from PC').count(),0)
    await capture('verify')
    imageAccess='denied'
    await named('button','Previous image').click()
    await named('button','Next image').click()
    await page.getByText(/GoonBox denied access/).waitFor()
    assert.equal(await viewer.getByRole('link',{name:'Source settings'}).count(),0)
    assert.equal(await named('button','Retry original').count(),0)
    imageAccess='unavailable'
    await named('button','Previous image').click()
    await named('button','Next image').click()
    await page.getByText(/GoonBox couldn’t load the original/).waitFor()
    imageAccess=''
    await named('button','Retry original').click()
    await page.getByText('1280 × 960',{exact:true}).waitFor()
    assert.equal(media.filter(t=>t===token(71)).length,4)
    assert.equal(await viewer.getByRole('link',{name:'Open in browser'}).getAttribute('href'),'https://goonbox.cr/img/demoPicture')
    imageAccess='verification'
    await named('button','Previous image').click()
    await named('button','Next image').click()
    await viewer.getByRole('button',{name:'Verify here'}).waitFor()
    const originalUrl='https://goonbox.cr/img/demoPicture'
    assert.equal(await viewer.getByRole('link',{name:'Open in browser'}).getAttribute('href'),originalUrl)
    assert.deepEqual(browserActions,[])
    await viewer.getByRole('button',{name:'Verify here'}).tap()
    const verification=named('dialog','Image host verification')
    await verification.locator('canvas.live').waitFor()
    const initialSize=await verification.locator('.verification-stage').evaluate(node=>({width:node.clientWidth,height:node.clientHeight}))
    assert.deepEqual(browserActions,[{action:'open',mediaToken:token(71),viewport:initialSize}])
    const direct=verification.getByRole('link',{name:'Open in browser'})
    assert.equal(await direct.getAttribute('href'),originalUrl)
    assert.equal(await direct.getAttribute('target'),'_blank')
    assert.match(await direct.getAttribute('rel'),/noopener noreferrer/)
    await verification.getByText(/images.invalid · Chromium/).waitFor()
    await capture('image-session')
    if (demo) {
      await verification.getByText('Pending',{exact:true}).waitFor()
      const attempts=media.filter(t=>t===token(71)).length
      await verification.getByRole('button',{name:'Close browser'}).tap()
      await verification.waitFor({state:'hidden'})
      await viewer.getByText(/Still waiting for GoonBox/).waitFor()
      assert.equal(media.filter(t=>t===token(71)).length,attempts)
      assert.deepEqual(browserActions,[{action:'open',mediaToken:token(71),viewport:initialSize},{action:'close'}])
      await capture('image-pending')
      browserActions.length=0
      await viewer.getByRole('button',{name:'Verify here'}).tap()
      await verification.locator('canvas.live').waitFor()
      const canvas=verification.locator('canvas.live')
      const pickColor=async (width,height,mouse)=>{
        await page.setViewportSize({width,height})
        await page.waitForFunction(wide=>{
          const el=document.querySelector('canvas.live')
          return el && (el.width>500)===wide && Math.abs(el.width-el.clientWidth)<2
        },width>500)
        const box=await canvas.boundingBox()
        const point={x:box.x+40,y:box.y+Math.floor(box.height*.6)+28}
        if (mouse) await page.mouse.click(point.x,point.y)
        else await page.touchscreen.tap(point.x,point.y)
        await verification.getByText('Ready',{exact:true}).waitFor()
        await page.waitForFunction(second=>{
          const el=document.querySelector('canvas.live')
          if(!el) return false
          const [r,g,b]=el.getContext('2d').getImageData(6,6,1,1).data
          return second ? b>200 && r<75 && g<100 : r<30 && g>110 && b>70
        },mouse)
        console.log(engine.name(),width,height,mouse?'mouse':'touch','image viewer → live palette → updated')
      }
      await pickColor(402,874,false)
      assert.deepEqual(inputActions,['tap'])
      await pickColor(752,840,true)
      assert.deepEqual(inputActions,['tap','tap'])
      await page.setViewportSize({width:402,height:874})
    }
    await verification.getByRole('button',{name:'Close browser'}).tap()
    await verification.waitFor({state:'hidden'})
    await viewer.getByText('1280 × 960',{exact:true}).waitFor()
    assert.deepEqual(browserActions[1],{action:'close'})
    await page.locator('.canvas').evaluate(element=>{
      for (const [type,x] of [['touchstart',300],['touchend',50]]) {
        const event=new Event(type,{bubbles:true})
        const points=[{clientX:x,clientY:160}]
        Object.assign(event,{touches:type==='touchstart'?points:[],changedTouches:points})
        element.dispatchEvent(event)
      }
    })
    await page.locator('.full-image img[alt="Night sky 12"]').waitFor()
    await capture('gallery')
    // Repeated verification should offer a regular browser and stop loading
    // originals on the PC. Use an offline stand-in for the new browser tab.
    imageAccess='browser_only'
    const repeated=[]
    let selection, nativeState='loading'
    const selections=new Set()
    const transfers=[]
    const sessionRoute='**/api/sources/'+manifest.id+'~images/browser*'
    await page.route(sessionRoute,async route=>{
      const req=route.request()
      const body=req.method()==='POST' ? req.postDataJSON() : {}
      if (req.url().endsWith('/browser-view')) {
        if (body.action==='start') return route.fulfill({json:{view:'mock'}})
        if (body.action==='frame' && !body.frame) return route.fulfill({contentType:'image/jpeg',body:tabFrame,headers:{'x-inkrail-frame':'test'}})
        return route.fulfill({status:204})
      }
      if (body.action && body.action!=='status') repeated.push(body.action)
      if(nativeGallery){
        assert.match(body.selection,/^[a-f0-9]{32}$/)
        if(body.action==='open'){
          assert.equal(body.mediaToken,token(71))
          assert.equal(selections.has(body.selection),false)
          selections.add(body.selection)
          selection=body.selection
        }
        assert.equal(body.selection,selection)
        if(body.action==='close'){
          transfers.push(!!body.acceptImage)
          if (!body.acceptImage) return route.fulfill({json:{status:'CLOSED',canClose:false,imageReady:false}})
          assert.equal(body.acceptImage,true)
          assert.equal(nativeState,'ready')
          imageAccess=''
          return route.fulfill({json:{status:'CLOSED',canClose:false,imageReady:true,imageToken:token(71)}})
        }
        if(nativeState!=='ready')return route.fulfill({json:{status:'VERIFICATION_REQUIRED',canClose:true,imageIssue:nativeState}})
        return route.fulfill({json:{status:'READY',canClose:true,imageWidth:1280,imageHeight:960}})
      }
      return route.fulfill({json:body.action==='close'
        ? {status:'CLOSED',canClose:false,imagePaused:true,imageReady:false}
        : {status:'VERIFICATION_REQUIRED',canClose:true,imagePaused:true,imageIssue:'stalled'}})
    })
    nativeGallery=true
    imageAccess='open_viewer'
    const selectedRequest=action=>page.waitForRequest(r=>r.url().endsWith('~images/browser') && r.method()==='POST' && r.postDataJSON().action===action)
    const pendingOpen=selectedRequest('open')
    await named('button','Previous image').tap()
    await pendingOpen
    await viewer.locator('.tools .loading').waitFor()
    await viewer.locator('.full-image img[alt="Night sky 11"]').waitFor()
    assert.equal(await viewer.locator('.full-image img').evaluate(img=>img.naturalWidth),160)
    assert.equal(await viewer.locator('.recovery').count(),0)
    assert.equal(await verification.count(),0)
    const released=selectedRequest('close')
    await named('button','Next image').tap()
    await released
    await page.locator('.full-image img[alt="Night sky 12"]').waitFor()
    assert.deepEqual(transfers,[false])
    // No extra action, popup or placeholder on the successful path. A
    // thumbnail stays visible while the selected photo is being decoded.
    nativeState='verification'
    const checking=selectedRequest('status')
    await named('button','Previous image').tap()
    await checking
    await viewer.getByRole('button',{name:'Zoom image'}).tap()
    nativeState='ready'
    await viewer.getByText('1280 × 960',{exact:true}).waitFor()
    assert.equal(await verification.count(),0)
    assert.equal(await viewer.locator('.image-access,.recovery').count(),0)
    assert.equal(await viewer.locator('.canvas.zoom').count(),1)
    assert.equal(await viewer.locator('.full-image img').evaluate(img=>img.naturalWidth),1280)
    assert.deepEqual(transfers,[false,true])
    assert.deepEqual(repeated,['open','close','open','close'])
    await named('button','Next image').tap()
    await page.locator('.full-image img[alt="Night sky 12"]').waitFor()
    imageAccess='open_viewer'
    await named('button','Previous image').tap()
    await viewer.locator('.full-image img[alt="Night sky 11"]').waitFor()
    await viewer.getByText('1280 × 960',{exact:true}).waitFor()
    assert.equal(selections.size,2)
    await capture('windows-gallery')
    await named('button','Close image').tap()
    // A persistent check is offered to the owner, and successful completion
    // returns to the original without any confirmation or second tap.
    nativeState='stalled'
    await named('button','View image · Night sky 11').tap()
    await verification.locator('canvas.live').waitFor()
    nativeState='ready'
    await verification.waitFor({state:'hidden'})
    await viewer.getByText('1280 × 960',{exact:true}).waitFor()
    assert.deepEqual(transfers,[false,true,true])
    await named('button','Close image').tap()
    nativeState='denied'
    imageAccess='open_viewer'
    await named('button','View image · Night sky 11').tap()
    await viewer.getByText('Access denied.',{exact:true}).waitFor()
    assert.equal(await verification.count(),0)
    assert.deepEqual(transfers,[false,true,true,false])
    nativeState='ready'
    await viewer.getByRole('button',{name:'Retry original'}).tap()
    await viewer.getByText('1280 × 960',{exact:true}).waitFor()
    assert.deepEqual(transfers,[false,true,true,false,true])
    console.log(engine.name(),'selected original • swipe cancellation, no extra clicks, zoom, cache, manual check, error and retry passed')
    repeated.length=0
    await named('button','Next image').tap()
    await page.locator('.full-image img[alt="Night sky 12"]').waitFor()
    nativeGallery=false
    imageAccess='browser_only'
    await page.context().route(originalUrl,route=>route.fulfill({contentType:'text/html',body:'<p>Device image</p>'}))
    await named('button','Previous image').tap()
    await viewer.getByText(/Automatic loading is paused/).waitFor()
    assert.equal(await named('button','Retry original').count(),0)
    await viewer.getByRole('button',{name:'Verify here'}).tap()
    await verification.getByText('Still pending',{exact:true}).waitFor()
    await capture('image-stalled')
    const pausedRequests=media.filter(t=>t===token(71)).length
    const [externalTab]=await Promise.all([page.context().waitForEvent('page'),verification.getByRole('link',{name:'Switch to browser'}).tap()])
    await externalTab.getByText('Device image').waitFor()
    await externalTab.close()
    await verification.waitFor({state:'hidden'})
    await named('link','Open original in browser').waitFor()
    await named('button','Next image').tap()
    await named('button','Previous image').tap()
    await named('link','Open original in browser').waitFor()
    assert.equal(media.filter(t=>t===token(71)).length,pausedRequests)
    assert.deepEqual(repeated,['open','close'])
    await page.unroute(sessionRoute)
    await named('button','Close image').click()
    await named('dialog','Image viewer').waitFor({state:'detached'})
    await named('button','Show the itinerary').click()
    await reader.locator('.reveal img').waitFor()
    assert.ok(media.includes(token(16)))
    await named('button','Show the itinerary').click()
    await reader.locator('.modes button').last().click()
    await reader.locator('.wall img').first().waitFor()
    assert.equal(await reader.locator('.wall .forum-photo').count(),3)
    assert.ok(!media.includes(token(14)))
    await named('button','Reveal spoilers on this page').click()
    assert.equal(await reader.locator('.wall .forum-photo').count(),4)
    await reader.locator('.forum-player .poster img').first().waitFor()
    await capture('media')
    const filters=reader.getByRole('group',{name:'Filter media'})
    const type=name=>filters.getByRole('button',{name,exact:true})
    assert.equal(await type('All').getAttribute('aria-pressed'),'true')
    await type('Images').click()
    assert.equal(await reader.locator('.wall .forum-photo').count(),4)
    assert.equal(await reader.locator('.forum-player,.share').count(),0)
    await type('Video').click()
    await jumpBottom(reader.locator('.paging'))
    assert.equal(await type('Video').getAttribute('aria-pressed'),'true')
    assert.equal(await reader.locator('.wall,.sound,.share').count(),0)
    assert.equal(await reader.locator('.forum-player').count(),6)
    assert.equal(await reader.locator('iframe').count(),0)
    assert.equal(await reader.locator('video').count(),3)
    assert.equal(await reader.locator('video[src]').count(),0)
    assert.equal(await named('link','Open on Twitch').getAttribute('href'),'https://www.twitch.tv/train')
    assert.equal(await named('link','Open on YouTube').getAttribute('href'),'https://www.youtube.com/watch?v=abc_1234567')
    const turboCard=named('button','Play Turbo')
    await turboCard.scrollIntoViewIfNeeded()
    const poster=turboCard.locator('.poster img')
    await poster.waitFor()
    await turboCard.locator('.backdrop').waitFor()
    const rect=await turboCard.boundingBox()
    const posterInfo=await poster.evaluate(img=>({
      width:img.naturalWidth,height:img.naturalHeight,fit:getComputedStyle(img).objectFit,
      fullWidth:Math.abs(img.clientWidth-img.closest('button').clientWidth)<=1
    }))
    assert.deepEqual(posterInfo,{width:135,height:240,fit:'contain',fullWidth:true})
    assert.ok(Math.abs(rect.width/rect.height-16/9)<.02)
    assert.ok(!media.includes(token(80)) && !media.includes(token(81)))
    assert.equal(await reader.locator('video[src],iframe').count(),0)
    await reader.locator('.outside-cover img').first().waitFor()
    if(engine===webkit) await turboCard.screenshot({path:'work/selected-video-poster.png',animations:'disabled'})
    const missingPoster=named('button','Play player.example.org')
    await missingPoster.scrollIntoViewIfNeeded()
    await missingPoster.locator('.poster').waitFor({state:'detached'})
    assert.ok(media.includes(token(84)))
    assert.ok(!media.includes(token(81)))
    console.log(engine.name(),'Turbo poster • portrait fits, stable stage, no playback or iframe before tapping')
    await turboCard.click()
    assert.equal(await reader.locator('video[aria-label="Turbo"]').getAttribute('src'),'/api/extensions/fixtureforum/media/'+token(80))
    await named('button','Play player.example.org').click()
    assert.equal(await reader.locator('video[aria-label="player.example.org"]').getAttribute('src'),'/api/extensions/fixtureforum/media/'+token(81))
    assert.equal(await reader.locator('iframe').count(),0)
    assert.deepEqual(outsideRequests,[])
    // Never contact a third party in tests. A sandboxed synthetic provider
    // page proves that the selected frame really rendered in mobile engines.
    const frameRequests=[]
    const playerFixture=async route=>{
      frameRequests.push(route.request().url())
      return route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width"><style>body{background:#101827;color:#eee;display:grid;height:98vh;place-items:center;margin:0;font:16px system-ui}</style><main>Video player fixture</main>'})
    }
    const approved=/^https:\/\/(?:www\.youtube-nocookie\.com|player\.example\.org|www\.tiktok\.com)\//
    await page.route(approved,playerFixture)
    const verifyFrame=async (label,src,sameOrigin)=>{
      const dialog=page.getByRole('dialog',{name:label+' player',exact:true})
      await dialog.frameLocator('iframe').getByText('Video player fixture').waitFor()
      const frame=dialog.locator('iframe')
      assert.equal(await page.locator('iframe').count(),1)
      assert.equal(await frame.getAttribute('src'),src)
      assert.equal(await frame.getAttribute('sandbox'),sameOrigin?'allow-scripts allow-same-origin allow-presentation':'allow-scripts')
      assert.equal(await frame.getAttribute('referrerpolicy'),label==='YouTube'?'origin':'no-referrer')
      assert.equal(await frame.getAttribute('srcdoc'),null)
      assert.ok((await frame.boundingBox()).width>=200)
      assert.ok((await frame.boundingBox()).height>=200)
      assert.equal(await dialog.getByRole('link',{name:'Open original'}).getAttribute('target'),'_blank')
      await fit()
      return dialog
    }
    const host='https://player.example.org/film/x1'
    const otherCard=reader.locator('.forum-player').filter({has:page.locator('video[aria-label="player.example.org"]')})
    await otherCard.getByText('Retry',{exact:true}).waitFor()
    await named('button','Load player.example.org player').tap()
    const generic=await verifyFrame('player.example.org',host,false)
    await generic.getByRole('button',{name:'Reload player'}).tap()
    await verifyFrame('player.example.org',host,false)
    await generic.getByRole('button',{name:'Close player'}).tap()
    await page.locator('iframe').waitFor({state:'detached'})
    assert.equal(await reader.locator('video[aria-label="player.example.org"]').getAttribute('src'),null)
    const yt='https://www.youtube-nocookie.com/embed/abc_1234567?playsinline=1'
    await named('button','Play YouTube').tap()
    const youtube=await verifyFrame('YouTube',yt,true)
    if(engine===webkit)await youtube.screenshot({path:'work/embed-dialog-fixture.png',animations:'disabled'})
    await youtube.getByRole('button',{name:'Close player'}).tap()
    await named('button','Play TikTok').tap()
    const verticalPlayer='https://www.tiktok.com/player/v1/123456789123'
    const tiktok=await verifyFrame('TikTok',verticalPlayer,true)
    const film=await tiktok.locator('iframe').boundingBox()
    assert.ok(film.height>film.width && film.height<874)
    await tiktok.getByRole('button',{name:'Close player'}).tap()
    await page.locator('iframe').waitFor({state:'detached'})
    assert.deepEqual(frameRequests,[host,host,yt,verticalPlayer])
    if(engine===chromium)assert.equal(page.context().serviceWorkers().length,0)
    assert.deepEqual(outsideRequests,[])
    assert.equal(page.context().pages().length,1)
    await page.unroute(approved,playerFixture)
    console.log(engine.name(),'Provider players • intentional load, isolated fallback, portrait, reload and close passed')
    await type('Images').click()
    assert.equal(await reader.locator('iframe').count(),0)
    await type('All').click()
    assert.equal(await reader.locator('.sound').count(),1)
    await fit()
    assert.ok(!calls.includes('preview'))
    await named('button','Preview media from imgbox.com').click()
    await named('button','View image · Autumn leaves').click()
    await page.locator('.full-image img[alt="Autumn leaves"]').waitFor()
    await named('button','Close image').click()
    assert.equal(calls.filter(action=>action==='preview').length,1)
    if(engine===chromium) {
      const loaded=new Set(scripts)
      await checkForumStreams(page)
      const lazy=[...scripts].filter(src=>src.startsWith(origin+'/_nuxt/') && !loaded.has(src))
      const chunks=await Promise.all(lazy.map(async src=>(await page.request.get(src)).text()))
      assert.equal(chunks.filter(body=>body.includes('shaka.Player') && body.includes('registerRequestFilter')).length,1)
      console.log('chromium • adaptive playback code first loaded on stream tap')
    }
    await named('button','Play video').click()
    await reader.getByText('Playback unavailable · Retry',{exact:true}).waitFor()
    assert.equal(await reader.locator('video').first().getAttribute('src'),'/api/extensions/fixtureforum/media/'+token(14))
    // The Windows WebKit media process can bypass Playwright's page.route.
    if (engine===chromium) assert.ok(media.includes(token(14)))
    assert.equal(await reader.locator('iframe').count(),0)
    assert.deepEqual(outsideRequests,[])
    await reader.locator('.modes button').first().click()
    await named('button','View image · Autumn leaves').waitFor()
    await reader.locator('.citation').click()
    await reader.locator('#forum-post-200.highlight').waitFor()
    await reader.locator('.reader-nav [aria-label="Previous page"]').click()
    await reader.locator('.page').getByText('11',{exact:true}).waitFor()
    assert.equal(requests.at(-1).page,11)
    await jumpBottom(reader.locator('.paging'))
    await capture('bottom')
    await named('button','Jump to page').click()
    await page.getByLabel('Page number').fill('6')
    await named('button','Go').click()
    await page.waitForURL('**#thread-1-6')
    await reader.locator('article').first().waitFor()
    await named('button','Jump to page').click()
    await named('button','Latest').click()
    await page.waitForURL('**#thread-1-12')
    await reader.locator('article').first().waitFor()
    assert.equal(requests.at(-1).page,12)
    await reader.locator('.thread-link').click()
    await named('button','Back to Thread').waitFor()
    await page.waitForURL('**#thread-3-1')
    await named('button','Back to Thread').click()
    await named('button','Back to Watched').click()
    await page.waitForURL(origin+path)
    const topPages = page.getByRole('navigation',{name:'Thread pages',exact:true})
    const bottomPages = page.getByRole('navigation',{name:'Thread pages at end of list',exact:true})
    const turn = (bar,name) => bar.getByRole('button',{name:name+' page',exact:true})
    await topPages.getByText('Page 1',{exact:true}).waitFor()
    assert.equal(await page.locator('.unread-count').textContent(),'1')
    assert.ok(await turn(topPages,'Previous').isDisabled())
    assert.equal(calls.filter(action=>action==='watched').length,watchedBeforeReader)
    const start=page.getByLabel('Open threads at')
    assert.equal(await start.inputValue(),'latest')
    await start.selectOption('unread')
    await page.locator('button.thread').nth(2).click()
    await reader.locator('article').first().waitFor()
    assert.equal(requests.at(-1).page,'unread')
    await named('button','Back to Watched').click()
    await start.selectOption('first')
    await page.locator('button.thread').nth(1).click()
    await reader.locator('article').first().waitFor()
    assert.equal(requests.at(-1).page,1)
    await named('button','Back to Watched').click()
    await start.selectOption('latest')
    await page.getByRole('button',{name:/Unread only/}).click()
    assert.equal(await page.locator('button.thread').count(),1)
    await page.getByRole('button',{name:/Unread only/}).click()
    await turn(topPages,'Next').click()
    await page.getByText('New places to stay nearby').waitFor()
    assert.equal(await page.locator('button.thread').count(),2)
    assert.ok(await turn(bottomPages,'Next').isDisabled())
    const afterNext=calls.filter(action=>action==='watched').length
    await turn(bottomPages,'Previous').click()
    await topPages.getByText('Page 1').waitFor()
    assert.equal(await page.locator('button.thread').count(),4)
    await turn(bottomPages,'Next').click()
    await topPages.getByText('Page 2').waitFor()
    assert.equal(calls.filter(action=>action==='watched').length,afterNext)
    await page.getByRole('button',{name:/Unread only/}).click()
    await page.getByText('No unread threads here').waitFor()
    await turn(topPages,'Previous').click()
    assert.equal(await page.locator('button.thread').count(),1)
    await page.getByRole('button',{name:/Unread only/}).click()
    await turn(topPages,'Next').click()
    console.log(engine.name(),'Watched pagination, cached return, unread filter and terminal page passed')
    await named('tab','Search').click()
    await page.getByPlaceholder('Search threads',{exact:true}).fill('mountain')
    assert.ok(!calls.includes('search'))
    await named('button','Search forum').click()
    await page.getByText(first[1].title,{exact:true}).waitFor()
    assert.equal(await page.locator('button.thread').count(),1)
    await fit()
    await capture('search')
    await jumpBottom(page.locator('button.thread').last())
    await page.locator('button.thread').first().click()
    await reader.locator('article').first().waitFor()
    assert.equal(requests.at(-1).id,'2')
    assert.equal(requests.at(-1).post,'201')
    await reader.locator('#forum-post-201.highlight').waitFor()
    await page.setViewportSize({width:320,height:660})
    await fit()
    await capture('narrow')
    await page.goBack()
    await named('tab','Search').waitFor()
    assert.equal(await named('tab','Search').getAttribute('aria-selected'),'true')
    assert.equal(await page.getByPlaceholder('Search threads',{exact:true}).inputValue(),'mountain')
    assert.equal(calls.filter(action=>action==='search').length,1)
    assert.ok(!page.url().includes('mountain'))
    assert.equal(await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage]).includes('mountain')),false)
    await named('tab','Watched').click()
    await topPages.getByText('Page 2').waitFor()
    assert.equal(await page.locator('button.thread').count(),2)
    await turn(topPages,'Previous').click()
    await topPages.getByText('Page 1').waitFor()
    assert.equal(await page.locator('button.thread').count(),4)
    await page.setViewportSize({width:320,height:660})
    await fit()
    await page.setViewportSize({width:320,height:475})
    const position=()=>page.evaluate(()=>document.querySelector('.room-framed > main')?.scrollTop || window.scrollY)
    await jumpBottom(page.locator('button.thread').last())
    const top=await position()
    assert.ok(top>0)
    await page.locator('button.thread').last().click()
    await reader.locator('article').first().waitFor()
    await named('button','Back to Watched').click()
    await page.waitForFunction(y=>Math.abs(y-(document.querySelector('.room-framed > main')?.scrollTop || window.scrollY))<3,top)
    await page.setViewportSize({width:320,height:660})
    state = 'signed_out'
    await page.locator('button.thread').first().click()
    await reader.getByText('Check your session',{exact:true}).waitFor()
    assert.equal(await page.locator('button.thread').count(),0)
    assert.equal(await reader.locator('article').count(),0)
    await named('button','Back to Watched').click()
    await page.getByText('Connect SimpCity',{exact:true}).waitFor()
    await named('tab','Search').click()
    assert.equal(await page.locator('button.thread').count(),0)
    assert.equal(await page.getByPlaceholder('Search threads',{exact:true}).inputValue(),'')
    await page.locator('header a[aria-label="Source settings"]').click()
    await named('button','Check sign-in').click()
    await named('button','Disconnect this session').click()
    await named('button','Cancel').click()
    assert.ok(!calls.includes('disconnect'))
    await named('button','Disconnect this session').click()
    await named('button','Disconnect').click()
    await page.getByLabel('Username or email').waitFor()
    assert.equal(calls.filter(action => action === 'disconnect').length,1)
    // An autofill provider can set the DOM properties without input events.
    const signIns=calls.filter(action=>action==='connect').length
    const autofill=async()=>{
      await username.evaluate(input=>{input.value='  test-user  '})
      await page.getByPlaceholder('Forum password').evaluate(input=>{input.value='synthetic-input'})
      await named('button','Sign in').tap()
    }
    connectResult='invalid_credentials'
    await autofill()
    await page.getByText(/Sign-in failed/).waitFor()
    assert.equal(await page.getByPlaceholder('Forum password').inputValue(),'')
    connectResult='ok'
    await autofill()
    await page.getByText('View watched threads →').waitFor()
    assert.equal(calls.filter(action=>action==='connect').length,signIns+2)
    assert.equal(await page.getByPlaceholder('Forum password').count(),0)
    assert.equal(await page.getByText(/GoonBox API key|Check key/).count(),0)
    console.log(engine.name(),'Source sign-in • autofill, failure, retry and connected state passed')
    await fit()
    assert.deepEqual(errors,[])
  } finally { await browser.close() }
})
