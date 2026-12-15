import { test } from 'node:test'
import assert from 'node:assert/strict'
import { webkit, chromium } from 'playwright'

import { createServer, get } from 'node:http'
import { readFileSync } from 'node:fs'
const cover = readFileSync('public/dusk-rail.webp')
const upstream = 'http://127.0.0.1:' + (process.env.INKRAIL_TEST_PORT || 4024)
const shelf = { id: 's', name: 'Reading' }
const chapters = ['Last departure', 'The lights beyond'].map((title,i) => ({
  id:'c'+i, sourceChapterId:'c'+i, position:i+1, titleOriginal:title, title,
  scrapeStatus:'COMPLETED', translations:[], paragraphs:['The old station clock struck midnight.']
}))
const novel = {
  id:'novel', slug:'night-train', sourceSite:'stories', sourceNovelId:'night', author:'Haru Mori', category:'Fantasy',
  contentRating:'SAFE', titleOriginal:'The Last Train Home', mediaType:'NOVEL', sourceLanguage:'en',
  sourceStatus:'Ongoing', wordCountLabel:'128k words', tagsJson:'["Adventure","Rail & Sky","Travel"]',
  description:'The last train arrives at a platform that no longer exists. A young conductor must find the way home before sunrise.',
  firstChapter:chapters[0], chapterCount:2, downloaded:2, libraryEntries:[{library:shelf}]
}
const manga = {
  ...novel, id:'manga', slug:'platform', titleOriginal:'Platform Nine', sourceSite:'pictures',
  sourceNovelId:'m', mediaType:'MANGA', coverUrl:'/dusk-rail.webp', tags:['Rail & Sky','Night'],
  pages:[{ sourcePageId:'p', position:1, thumbnailUrl:'/dusk-rail.webp' }], mangaChapters:[]
}
const sources = [
  {id:'pictures', name:'Pictures', mediaType:'MANGA', capabilities:['browse','search'],
    filters:[{key:'artist',label:'Artist',type:'text'},{key:'tag',label:'Tag',type:'text'}]},
  {id:'stories', name:'Stories', mediaType:'NOVEL', capabilities:['browse','search']},
  {id:'catalog', name:'Catalog', mediaType:'NOVEL', capabilities:['browse']}
]

async function setup(page) {
  const state = { errors:[], requests:[], schedules:{}, saved:false, ready:false, queued:1 }
  page.setDefaultTimeout(8000)
  page.on('pageerror', error => state.errors.push(error.message))
  // Isolate storage per test and only forward non-API asset reads.
  const server = createServer(async (req,res) => {
    const url = new URL(req.url,upstream), p = url.pathname
    if (!p.startsWith('/api/')) {
      if (req.method !== 'GET' || url.origin !== upstream) return res.writeHead(404).end()
      return get(url, response => {
        res.writeHead(response.statusCode,response.headers)
        response.pipe(res)
      }).on('error', () => res.writeHead(502).end())
    }
    const reply = (json, status = 200) => res.writeHead(status,{'Content-Type':'application/json'}).end(JSON.stringify(json))
    state.requests.push(url)
    if (p.includes('/cover') || p.includes('/stream/')) return res.writeHead(200,{'Content-Type':'image/webp'}).end(cover)
    if (p === '/api/library/epub-exports' && req.method === 'POST') {
      let body = ''
      for await (const chunk of req) body += chunk
      state.exportRequest = JSON.parse(body)
      if (state.unavailable) return reply({},503)
      return reply([{slug:novel.slug,total:2,done:state.ready?2:1,bytes:128*1024,
        phase:state.packing?'building':state.ready?'ready':'incomplete'}])
    }
    if (p === '/api/novels/night-train/epub') {
      if (state.failTransfer) return reply({},503)
      res.writeHead(200,{'Content-Type':'application/epub+zip','Content-Length':128*1024})
      res.write(Buffer.alloc(64*1024,1))
      setTimeout(() => res.end(Buffer.alloc(64*1024,2)), 800)
      return
    }
    if (p === '/api/schedules' && req.method === 'POST') {
      if (state.rejectSync) return reply({statusMessage:'Sync unavailable'},400)
      let body = ''
      req.on('data', chunk => { body += chunk })
      return req.on('end', () => {
        const { novelId,timezone,localTime,translateAfterDownload } = JSON.parse(body)
        state.schedules[novelId] = {id:novelId,enabled:true,timezone,localTime,translateAfterDownload,nextRunAt:'2027-01-05T06:00:00Z'}
        reply(state.schedules[novelId])
      })
    }
    if (p === '/api/manga/platform/sync' && req.method === 'POST') {
      if (state.rejectSync) return reply({statusMessage:'Sync unavailable'},400)
      if (state.hold) await state.hold
      return reply({added:state.queued,queued:state.queued,total:state.chapters.length+state.queued})
    }
    if (state.hold && p.startsWith('/api/downloads/')) return state.hold.then(() => reply({queued:state.queued}))
    if (p === '/api/library/bookmark') { state.saved = true; return reply({}) }
    if (req.method !== 'GET') return reply({queued:state.queued})
    if (p === '/api/sources') return reply(sources)
    if (p === '/api/search') return reply({local:[novel],sources:[],errors:[]})
    if (p.endsWith('/browse')) return reply({results:[],hasNext:false})
    if (p.endsWith('/overview')) return reply({...novel,syncSchedule:state.schedules.novel})
    if (p.endsWith('/chapters')) return reply({items:chapters,page:1,pageCount:1,directoryCount:2,localCount:2,total:2,pageSize:50})
    if (p.startsWith('/api/manga/')) return reply({...manga,syncSchedule:state.schedules.manga,mangaPages:manga.pages, mangaChapters:state.chapters || []})
    if (p.includes('/books/')) {
      if (p.includes('/stories/')) return reply({linkedSlug:novel.slug})
      if (p.includes('/catalog/')) return reply({...novel,sourceSite:'catalog',chapters,pages:[]})
      return reply({...manga,mangaChapters:state.chapters || [],localNovel:state.saved ? {id:'manga',slug:'platform',libraries:[shelf]} : null})
    }
    if (p.endsWith('/preference')) return reply({remembered:true,libraryId:'s',name:shelf.name})
    if (p === '/api/libraries') return reply([shelf,{id:'w',name:'Weekend'}])
    if (p.endsWith('/features')) return reply({translation:true})
    if (p.endsWith('/worker-count')) return reply(0)
    return reply({})
  })
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  server.unref()
  page.once('close', () => { server.close(); server.closeAllConnections() })
  const root = 'http://127.0.0.1:' + server.address().port
  await page.goto(root + '/login')
  await page.waitForFunction(() => document.getElementById('__nuxt')?.__vue_app__?.config.globalProperties.$router)
  await page.evaluate(() => {
    const local = { query:'sunrise',filters:{tag:'old',artist:'wrong'},page:4 }
    localStorage.setItem('inkrail:search:source:pictures', JSON.stringify(local))
    localStorage.setItem('inkrail:search:global', JSON.stringify({ query:'old',source:'pictures' }))
    window.shots = []
    let click
    document.addEventListener('click', e => {
      if (e.clientX || e.clientY) click = [e.clientX,e.clientY]
      else {
        const rect = e.target.getBoundingClientRect()
        click = [rect.x + rect.width/2, rect.y + rect.height/2]
      }
    }, true)
    new MutationObserver(records => {
      for (const record of records) for (const svg of record.addedNodes) {
        if (!svg.matches?.('.action-flight')) continue
        const dest = svg.dataset.flight
        const box = [...document.querySelectorAll('[data-landing="' + dest + '"] svg')].find(el => el.getClientRects().length).getBoundingClientRect()
        const [flight] = svg.querySelector('.payload').getAnimations()
        const frames = flight.effect.getKeyframes()
        const point = frame => new DOMPoint().matrixTransform(new DOMMatrix(frame.transform))
        const start = point(frames[0]), end = point(frames.at(-1))
        const hit = Math.hypot(end.x - box.x - box.width/2, end.y - box.y - box.height/2)
        const miss = Math.hypot(start.x - click[0], start.y - click[1])
        const clips = svg.getAnimations({subtree:true})
        const travel = flight.effect.getComputedTiming().duration
        const finish = Math.max(...clips.map(a => a.effect.getComputedTiming().endTime))
        const properties = new Set(clips.flatMap(a => a.effect.getKeyframes().flatMap(Object.keys)))
        const paint = [...properties].filter(k => !['transform','opacity','offset','computedOffset','easing','composite'].includes(k))
        window.shots.push({dest,hit,miss,paint,travel,finish,interactive:getComputedStyle(svg).pointerEvents})
      }
    }).observe(document.body, {childList:true})
  })
  return state
}
async function go(page, path) {
  await page.evaluate(path => document.getElementById('__nuxt').__vue_app__.config.globalProperties.$router.push(path), path)
  await page.locator('.overview .title-shelf button').first().waitFor()
}

async function expectShot(page,dest,count) {
  await page.waitForFunction(n => window.shots.length === n, count)
  const shot = await page.evaluate(() => window.shots.at(-1))
  assert.equal(shot.dest,dest)
  assert.ok(shot.hit < 1 && shot.miss < 1,JSON.stringify(shot))
  assert.equal(shot.interactive,'none')
  assert.deepEqual(shot.paint,[])
  assert.ok(Math.abs(shot.travel - 335) < 1)
  assert.ok(Math.abs(shot.finish - 580) < 1)
  await page.locator('.action-flight').waitFor({state:'detached'})
}

for (const engine of [webkit, chromium]) {
  test(engine.name() + ' sends confirmed actions to the correct navigation icon and honors reduced motion', async () => {
    const browser = await engine.launch()
    try {
      const page = await browser.newPage({viewport:{width:402,height:874}, isMobile:true,hasTouch:true,serviceWorkers:'block'})
      const state = await setup(page)
      await go(page,'/novels/night-train')
      const shots = () => page.evaluate(() => window.shots)
      const directory = () => page.locator('#chapters').boundingBox()
      const initial = await directory()
      // The directory can still be showing its skeleton. Its top should be stable,
      // while the total height depends on the number of chapters returned.
      await page.locator('[data-chapter-row]').first().waitFor()
      const before = await directory()
      assert.ok(Math.abs(initial.y - before.y) < 1)
      const save = page.getByRole('button',{name:'Save offline'})
      await page.evaluate(() => {
        const original = Storage.prototype.setItem
        Storage.prototype.setItem = function(key,value) {
          if (!key.startsWith('inkrail-epub-export:')) return original.call(this,key,value)
          Storage.prototype.setItem = original
          throw new DOMException('No space','QuotaExceededError')
        }
      })
      await save.tap()
      await page.getByText('This device is full.',{exact:false}).waitFor()
      assert.deepEqual(await shots(),[])
      assert.deepEqual(await directory(),before)
      await save.tap({position:{x:17,y:20}})
      await page.getByRole('link',{name:'Open EPUB exports'}).waitFor()
      assert.ok(!state.requests.some(u => /\/(epub|offline)$/.test(u.pathname)))
      assert.equal(new URL(page.url()).pathname,'/novels/night-train')
      await expectShot(page,'offline',1)
      assert.deepEqual(await directory(),before)
      await go(page,'/sources/pictures/books/m')
      await page.getByRole('button',{name:'Add to Reading'}).tap()
      await expectShot(page,'library',2)
      const queue = page.locator('[data-title-download] .save')
      await queue.tap()
      await expectShot(page,'workspace',3)
      await page.setViewportSize({width:1180,height:820})
      await queue.click()
      await expectShot(page,'workspace',4)
      state.queued = 0
      await queue.click()
      await page.getByText('All available downloads are saved or queued.').waitFor()
      assert.equal((await shots()).length,4)
      state.queued = 1
      await page.emulateMedia({reducedMotion:'reduce'})
      await queue.click()
      await page.getByText(/^Queued 1/).waitFor()
      assert.equal((await shots()).length,4)
      assert.deepEqual(state.errors,[])
    } finally { await browser.close() }
  })

  test(engine.name() + ' starts the EPUB on Save offline, tracks building and transfer, and recovers on retry', async () => {
    const browser = await engine.launch()
    try {
      const page = await browser.newPage({viewport:{width:402,height:874},isMobile:true,hasTouch:true,serviceWorkers:'block'})
      const state = await setup(page)
      await go(page,'/novels/night-train')
      const started = page.waitForResponse(r => r.url().endsWith('/api/library/epub-exports'))
      await page.getByRole('button',{name:'Save offline'}).tap()
      await started
      assert.deepEqual(state.exportRequest.slugs, [novel.slug])
      assert.ok(!state.requests.some(u => /\/(epub|offline)$/.test(u.pathname)))
      await page.getByRole('link',{name:'Open EPUB exports'}).tap()
      await page.getByRole('heading',{name:'EPUB exports',exact:true}).waitFor()
      const incomplete = page.getByRole('link',{name:'Finish downloading The Last Train Home'})
      assert.equal(await incomplete.getAttribute('href'),'/novels/night-train#chapters')
      assert.equal(await page.locator('.export-row').count(),1)
      state.unavailable = true
      await page.reload()
      const retry = page.getByRole('link',{name:'Retry export for The Last Train Home'})
      await retry.waitFor()
      state.unavailable = false
      state.packing = true
      await retry.tap()
      const building = page.getByRole('progressbar',{name:'Building EPUB The Last Train Home'})
      assert.equal(await building.getAttribute('aria-valuenow'),'50')
      assert.equal(state.exportRequest.retry, true)
      await page.reload()
      await building.waitFor()
      assert.equal(await page.locator('.export-action[href]').count(),0)
      state.packing = false
      state.ready = true
      const ready = page.getByRole('link',{name:'Download EPUB for The Last Train Home'})
      assert.equal(await ready.getAttribute('href'),'/api/novels/night-train/epub')
      assert.ok(!state.requests.some(u => /\/(epub|offline)$/.test(u.pathname)))
      state.failTransfer = true
      await ready.tap()
      await page.getByText('Download interrupted.').waitFor()
      state.failTransfer = false
      await retry.tap()
      const file = page.waitForEvent('download')
      await ready.tap()
      const receiving = page.getByRole('progressbar',{name:'Downloading The Last Train Home'})
      await receiving.waitFor()
      await page.locator('.export-meter[aria-valuenow="50"]').waitFor()
      const download = await file
      assert.equal(download.suggestedFilename(),'night-train.epub')
      assert.deepEqual(readFileSync(await download.path()), Buffer.concat([Buffer.alloc(64*1024,1),Buffer.alloc(64*1024,2)]))
      const fallback = page.getByRole('link',{name:'Save EPUB for The Last Train Home'})
      const savedAgain = page.waitForEvent('download')
      await fallback.tap()
      assert.deepEqual(readFileSync(await (await savedAgain).path()), readFileSync(await download.path()))
      assert.equal(state.requests.filter(u => u.pathname.endsWith('/epub')).length,2)
      await page.getByRole('button',{name:'Remove The Last Train Home from exports'}).tap()
      await page.getByRole('button',{name:'Remove from list'}).tap()
      await page.getByRole('heading',{name:'Add a novel to export'}).waitFor()
      await page.reload()
      await page.getByRole('link',{name:'Open Library'}).waitFor()
      await page.goto(new URL('/offline.html',page.url()).href)
      await page.getByRole('heading',{name:'Offline library',exact:true}).waitFor()
      assert.equal(await page.title(),'Offline library · Inkrail')
      assert.deepEqual(state.errors,[])
    } finally { await browser.close() }
  })

  test(engine.name() + ' runs one manga check without creating or toggling a daily schedule', async () => {
    const browser = await engine.launch()
    try {
      const page = await browser.newPage({viewport:{width:402,height:874},isMobile:true,hasTouch:true,serviceWorkers:'block'})
      const state = await setup(page)
      state.chapters = [{sourceChapterId:'ch',sourcePageIds:['p'],titleOriginal:'Last departure'}]
      const sync = page.getByRole('button',{name:'Sync now'})
      await go(page,'/sources/pictures/books/m')
      assert.equal(await sync.count(),0)
      await go(page,'/manga/platform')
      for (const width of [320,375,402]) {
        await page.setViewportSize({width,height:874})
        const items = await page.locator('.overview .options .btn').evaluateAll(nodes => nodes.map(el=>el.getBoundingClientRect().top))
        assert.equal(items.length,3)
        assert.ok(Math.max(...items)-Math.min(...items)<2)
      }
      let release
      state.hold = new Promise(resolve => {release=resolve})
      await sync.tap()
      assert.ok(await sync.isDisabled())
      release()
      await page.getByText('1 new chapter. Download queued.').waitFor()
      await expectShot(page,'workspace',1)
      state.queued=0
      await sync.tap()
      await page.getByText('Chapter list is up to date.').waitFor()
      state.rejectSync=true
      await sync.tap()
      await page.getByText('Sync unavailable').waitFor()
      assert.deepEqual(state.schedules,{})
      assert.equal(await page.evaluate(()=>window.shots.length),1)
      state.saved=true
      state.rejectSync=false
      await go(page,'/sources/pictures/books/m')
      await page.setViewportSize({width:320,height:874})
      const tops = await page.locator('.overview .options .btn').evaluateAll(nodes => nodes.map(el=>el.getBoundingClientRect().top))
      assert.equal(tops.length,3)
      assert.ok(Math.max(...tops)-Math.min(...tops)<2)
      await sync.tap()
      await page.getByText('Chapter list is up to date.').waitFor()
      assert.equal(state.requests.filter(u=>u.pathname==='/api/manga/platform/sync').length,4)
      assert.deepEqual(state.schedules,{})
      assert.deepEqual(state.errors,[])
    } finally { await browser.close() }
  })

  test(engine.name() + ' daily sync flies to More from both library indexes and to the desktop calendar', async () => {
    const browser = await engine.launch()
    try {
      const page = await browser.newPage({viewport:{width:402,height:874},isMobile:true,hasTouch:true,serviceWorkers:'block'})
      const state = await setup(page)
      state.chapters = [{sourceChapterId:'ch',sourcePageIds:['p'],titleOriginal:'Last departure'}]
      const sync = page.getByRole('button',{name:'Schedule daily sync'})
      const saved = page.getByRole('link',{name:'Daily sync scheduled'})
      await go(page,'/novels/night-train')
      const before = await sync.boundingBox()
      const mode = page.getByRole('combobox',{name:'New chapters'})
      const submit = page.getByRole('button',{name:'Schedule',exact:true})
      await sync.tap()
      assert.equal(await mode.inputValue(),'translate')
      await mode.selectOption('download')
      await page.getByRole('button',{name:'Cancel',exact:true}).tap()
      assert.deepEqual(state.schedules,{})
      await sync.tap()
      assert.equal(await mode.inputValue(),'translate')
      await mode.selectOption('download')
      await page.getByLabel('Daily time').fill('08:35')
      state.rejectSync = true
      await submit.tap()
      await page.getByText('Sync unavailable').waitFor()
      assert.deepEqual(await page.evaluate(() => window.shots),[])
      assert.equal(await mode.inputValue(),'download')
      state.rejectSync = false
      await submit.tap({position:{x:15,y:17}})
      await expectShot(page,'more',1)
      assert.equal(state.schedules.novel.translateAfterDownload,false)
      assert.equal(state.schedules.novel.localTime,'08:35')
      assert.equal(await saved.getAttribute('href'),'/schedules/novels#sync-novel')
      assert.deepEqual(await saved.boundingBox(),before)
      await go(page,'/manga/platform')
      await sync.tap()
      await expectShot(page,'more',2)
      assert.equal(await saved.getAttribute('href'),'/schedules/manga#sync-manga')
      state.saved = true
      await page.setViewportSize({width:1180,height:820})
      await go(page,'/sources/pictures/books/m')
      await sync.click()
      await expectShot(page,'more',3)
      assert.deepEqual(state.errors,[])
    } finally { await browser.close() }
  })

  test(engine.name() + ' animates manga copies, tags, bookmarks, pages and chapters in library and source', async () => {
    const browser = await engine.launch()
    try {
      const page = await browser.newPage({viewport:{width:402,height:874}, isMobile:true,hasTouch:true,serviceWorkers:'block'})
      const state = await setup(page)
      const tap = name => page.getByRole('button',{name,exact:true}).tap()
      const link = name => page.getByRole('link',{name,exact:true}).tap()
      state.saved = true
      await go(page,'/manga/platform')
      await tap('In Reading, change library')
      await tap('Weekend')
      await expectShot(page,'library',1)
      await tap('Download page 1')
      await expectShot(page,'workspace',2)
      await link('View source entry')
      await expectShot(page,'browse',3)
      await tap('Download page 1')
      await expectShot(page,'workspace',4)
      state.chapters = [{sourceChapterId:'ch',sourcePageIds:['p'],titleOriginal:'Last departure'}]
      await link('Open library copy')
      await expectShot(page,'library',5)
      await tap('Download Last departure')
      await expectShot(page,'workspace',6)
      await link('Rail & Sky')
      await expectShot(page,'search',7)
      await go(page,'/sources/pictures/books/m')
      await tap('Download Last departure')
      await expectShot(page,'workspace',8)
      await link('Haru Mori')
      await expectShot(page,'browse',9)
      assert.deepEqual(state.errors,[])
    } finally {await browser.close()}
  })

  test(engine.name() + ' keeps a large directory usable while a download is pending', async () => {
    const browser = await engine.launch()
    try {
      const page = await browser.newPage({viewport:{width:402,height:874}, isMobile:true,hasTouch:true,serviceWorkers:'block'})
      const state = await setup(page)
      state.chapters = Array.from({length:300}, (_,i) => ({
        sourceChapterId:'rail +' + i + '/1?x&y', titleOriginal:'Chapter ' + (i+1), sourcePageIds:['p'+i]
      }))
      let accept
      state.hold = new Promise(resolve => { accept = resolve })
      await go(page,'/manga/platform')
      const rows = page.locator('[aria-label="Manga chapters"] li')
      const queue = page.locator('[data-title-download] .save')
      await queue.waitFor()
      assert.equal(await rows.count(),300)
      await rows.last().locator('button').waitFor({state:'attached'})
      assert.equal(await rows.locator('button').count(),300)
      assert.ok(await rows.locator('svg').count() < 60)
      const first = await rows.first().locator('button svg').elementHandle()
      await queue.tap()
      await page.locator('[data-title-download] [aria-busy=true]').waitFor()
      assert.ok(await rows.first().locator('button').isDisabled())
      assert.ok(await rows.last().locator('button').isDisabled())
      assert.ok(await queue.evaluate(button => getComputedStyle(button, '::after').animationName !== 'none'))
      assert.deepEqual(await page.evaluate(() => window.shots),[])
      accept()
      await expectShot(page,'workspace',1)
      await page.locator('[data-title-download] .save:enabled').waitFor()
      assert.equal(await first.evaluate(icon => icon.isConnected),true)
      const end = rows.last()
      await end.scrollIntoViewIfNeeded()
      await end.locator('button svg').waitFor()
      assert.equal(await end.locator('button').isEnabled(),true)
      const link = end.getByRole('link')
      assert.equal(new URL(await link.getAttribute('href'),page.url()).searchParams.get('chapter'),'rail +0/1?x&y')
      await end.locator('button').press('Enter')
      await expectShot(page,'workspace',2)
      assert.deepEqual(state.errors,[])
    } finally { await browser.close() }
  })

  test(engine.name() + ' searches the right catalog from both indexes with stale search preferences', async () => {
    const browser = await engine.launch()
    try {
      const page = await browser.newPage({viewport:{width:402,height:874}, isMobile:true,hasTouch:true,serviceWorkers:'block'})
      const state = await setup(page)
      const tapTerm = async label => {
        await page.getByRole('link',{name:label,exact:true}).first().tap()
      }
      const nextQuery = async (label,path) => {
        const query = page.waitForRequest(r=>new URL(r.url()).pathname === path)
        await tapTerm(label)
        return new URL((await query).url()).searchParams
      }
      await go(page,'/novels/night-train')
      const global = await nextQuery('Rail & Sky','/api/search')
      assert.equal(global.get('q'),'Rail & Sky')
      assert.equal(new URL(page.url()).pathname,'/search')
      await page.waitForFunction(() => document.querySelector('.search-form select')?.value === 'all')
      await go(page,'/manga/platform')
      assert.equal(await page.getByRole('link',{name:'Haru Mori'}).getAttribute('href'),'/search?q=Haru+Mori')
      await go(page,'/sources/pictures/books/m')
      const artist = await nextQuery('Haru Mori','/api/sources/pictures/browse')
      assert.equal(artist.get('artist'),'Haru Mori')
      assert.ok(!artist.get('tag') && !artist.get('query'))
      assert.equal(artist.get('page'),'1')
      await page.getByRole('button',{name:'Clear artist filter'}).waitFor()
      await go(page,'/sources/pictures/books/m')
      const tag = await nextQuery('Rail & Sky','/api/sources/pictures/browse')
      assert.equal(tag.get('tag'),'Rail & Sky')
      assert.ok(!tag.get('artist'))
      await go(page,'/sources/stories/books/night')
      const category = await nextQuery('Fantasy','/api/sources/stories/browse')
      assert.equal(category.get('query'),'Fantasy')
      await page.getByRole('heading',{name:'From this source in your library'}).waitFor()
      await go(page,'/sources/catalog/books/night')
      const local = await nextQuery('Haru Mori','/api/search')
      assert.equal(local.get('scope'),'local')
      assert.equal(local.get('source'),'catalog')
      assert.ok(!state.requests.some(url => url.pathname === '/api/sources/catalog/browse'))
      assert.deepEqual(state.errors,[])
    } finally { await browser.close() }
  })
}
