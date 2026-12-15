// Run against a local preview build. Only synthetic data reaches the page.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium, webkit } from 'playwright'
import { readFile } from 'node:fs/promises'
import sharp from 'sharp'
const artwork = await readFile('public/dusk-rail.webp')
const small = await sharp(artwork).resize(160,120).webp().toBuffer()
const large = await sharp(artwork).resize(1280,960).webp().toBuffer()
const token = n => '162d8f8a-b087-4e8d-a56f-' + String(n).padStart(12, '0')
const origin = 'http://127.0.0.1:' + (process.env.INKRAIL_TEST_PORT || 4023)
const manifest = {
  id: 'fixtureforum', name: 'Sample forum', icon: 'SC', version: '1.0.0', language: 'en', contentRating: 'ADULT',
  baseUrl: 'https://forum.example.org', mediaType: 'FORUM', capabilities: ['threads', 'browser'], filters: [], settings: []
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
        {kind:'embed',provider:'YouTube',key:'abc_1234567'},
        {kind:'embed',provider:'Turbo',token:token(80),key:'ABCDEF0123456',href:'https://turbo.cr/embed/ABCDEF0123456'},
        {kind:'embed',provider:'Twitch',key:'train',variant:'channel'},
        {kind:'embed',provider:'External',token:token(81),key:'player',href:'https://player.example.org/film/x1'},
        {kind:'share',token:token(55),href:'https://imgbox.com/example',label:'Album from Japan'},
        {kind:'thread',id:'3',page:1,text:'See the companion thread'}]},
      {id:'202',author:'Rain',number:page*10+3,parts:[{kind:'text',text:'x'.repeat(320)}]}
    ]}}
}
for (const engine of [webkit, chromium]) test(engine.name() + ' forum access, watched activity and private search on mobile', async () => {
  const browser = await engine.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true, serviceWorkers:'block' })
    page.setDefaultTimeout(7500)
    const errors = [], calls = [],requests=[],media=[]
    page.on('pageerror', error => errors.push(error.message))
    const capture = async name => {
      if (process.env.INKRAIL_SHOTS && engine === webkit) await page.screenshot({ path: process.env.INKRAIL_SHOTS + '-forum-' + name + '.png', animations:'disabled' })
    }
    const fit = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    let state = 'owner', imageAccess='missing'
    const outsideRequests=[]
    await page.route('https://**/*',route=>{outsideRequests.push(route.request().resourceType());return route.abort()})
    await page.route('**/api/**', async route => {
      const req = route.request()
      const u = new URL(req.url())
      const send = (json, status = 200) => route.fulfill({ json, status }).catch(() => {})
      if(u.pathname.startsWith('/api/extensions/fixtureforum/media/')) {
        const key=u.pathname.split('/').at(-1)
        media.push(key)
        if (key===token(71) && imageAccess) return route.fulfill({status:404,headers:{'x-inkrail-image-access':imageAccess},body:''})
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
          state = 'verification'
          return send({ status: state })
        }
        if (input.action === 'disconnect') state = 'signed_out'
        if (input.action === 'check' || input.action === 'disconnect') return send({ status: 'ok' })
        if (state !== 'ok') return send({status:state})
        if (input.action==='preview') {
          assert.deepEqual(input,{action:'preview',token:token(55)})
          return send({status:'ok',preview:[{kind:'image',token:token(56),label:'Autumn leaves'}]})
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
      if (u.pathname==='/api/browser/sessions') return send({local:true,owner:true,canControl:true,
        sources:[{id:manifest.id,name:manifest.name,host:'forum.example.org',icon:'SC',waiting:0,enabled:true,running:true}]})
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
    await page.waitForFunction(()=>document.querySelector('#__nuxt').__vue_app__?.config.globalProperties.$router.currentRoute.value.path==='/login')
    await go(path)
    await named('button','Show adult sources').waitFor()
    assert.deepEqual(calls, [])
    await named('button','Show adult sources').click()
    await named('link','Unlock Inkrail').waitFor()
    state = 'signed_out'
    await named('button','Refresh threads').click()
    await page.getByText('Connect Sample forum',{exact:true}).waitFor()
    await fit()
    await capture('signed-out')
    await page.locator('.notice').getByRole('link',{name:'Source settings'}).click()
    const username = page.getByLabel('Username or email')
    await username.waitFor()
    await named('button','Open browser').waitFor()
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
    await page.getByText(/Its API covers your own uploads/).waitFor()
    const viewer=named('dialog','Image viewer')
    await viewer.getByRole('link',{name:'Open on host'}).waitFor()
    assert.equal(await named('button','Retry original').count(),0)
    assert.equal(await named('button','Verify on PC').count(),0)
    assert.equal(await named('button','Get from PC').count(),0)
    await capture('verify')
    imageAccess='invalid_key'
    await named('button','Previous image').click()
    await named('button','Next image').click()
    await page.getByText(/GoonBox rejected the saved API key/).waitFor()
    await viewer.getByRole('link',{name:'Source settings'}).waitFor()
    assert.equal(await named('button','Retry original').count(),0)
    imageAccess='unavailable'
    await named('button','Previous image').click()
    await named('button','Next image').click()
    await page.getByText(/API couldn’t provide the original/).waitFor()
    imageAccess=''
    await named('button','Retry original').click()
    await page.getByText('1280 × 960',{exact:true}).waitFor()
    assert.equal(media.filter(t=>t===token(71)).length,4)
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
    assert.equal(await reader.locator('.wall,.sound,.share').count(),0)
    assert.equal(await reader.locator('.forum-player').count(),5)
    assert.equal(await reader.locator('iframe').count(),0)
    assert.equal(await reader.locator('video').count(),3)
    assert.equal(await reader.locator('video[src]').count(),0)
    assert.equal(await named('link','Open on Twitch').getAttribute('href'),'https://www.twitch.tv/train')
    assert.equal(await named('link','Open on YouTube').getAttribute('href'),'https://www.youtube.com/watch?v=abc_1234567')
    await named('button','Play Turbo').click()
    assert.equal(await reader.locator('video[aria-label="Turbo"]').getAttribute('src'),'/api/extensions/fixtureforum/media/'+token(80))
    await named('button','Play player.example.org').click()
    assert.equal(await reader.locator('video[aria-label="player.example.org"]').getAttribute('src'),'/api/extensions/fixtureforum/media/'+token(81))
    assert.equal(await reader.locator('iframe').count(),0)
    assert.deepEqual(outsideRequests,[])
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
    await page.getByText('4 loaded · 1 unread',{exact:true}).waitFor()
    assert.equal(calls.filter(action=>action==='watched').length,3)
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
    await named('button','Unread only').click()
    assert.equal(await page.locator('button.thread').count(),1)
    await named('button','Unread only').click()
    await named('button','Load more').click()
    await page.getByText('New places to stay nearby').waitFor()
    assert.equal(await page.locator('button.thread').count(),5)
    await named('tab','Search').click()
    await page.getByPlaceholder('Search threads',{exact:true}).fill('mountain')
    assert.ok(!calls.includes('search'))
    await named('button','Search forum').click()
    await page.getByText(first[1].title,{exact:true}).waitFor()
    assert.equal(await page.locator('button.thread').count(),1)
    await fit()
    await capture('search')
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
    assert.equal(await page.locator('button.thread').count(),5)
    await page.setViewportSize({width:320,height:660})
    await fit()
    await page.setViewportSize({width:320,height:475})
    const position=()=>page.evaluate(()=>document.querySelector('.room-framed > main')?.scrollTop || window.scrollY)
    await page.locator('button.thread').last().scrollIntoViewIfNeeded()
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
    await page.getByText('Connect Sample forum',{exact:true}).waitFor()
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
    await fit()
    assert.deepEqual(errors,[])
  } finally { await browser.close() }
})
