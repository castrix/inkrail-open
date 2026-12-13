// Fixture-only requests. Start a build with INKRAIL_TEST_PORT pointing to it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { webkit, chromium } from 'playwright'

const root = 'http://127.0.0.1:' + (process.env.INKRAIL_TEST_PORT || 4010)
const reading = { id: 'r', name: 'Reading', _count: { novels: 2 } }
const weekend = { id: 'w', name: 'Weekend', _count: { novels: 0 } }
const common = {
  author: 'Haru Mori', category: 'Adventure', sourceStatus: 'Ongoing', sourceLanguage: 'en', language: 'en',
  tags: ['Travel','Fantasy','Drama'], libraries: [reading], chapterCount: 2, contentRating: 'SAFE', coverUrl: '/dusk-rail.webp',
  description: 'The last train of the night arrives at a platform that no longer exists. A young conductor must guide the last passengers home.'
}

for (const engine of [webkit, chromium]) test(engine.name() + ' keeps shelf and download actions consistent across both indexes and the library menu', async () => {
  const browser = await engine.launch()
  try {
    const page = await browser.newPage({ viewport: { width:402, height:874 }, hasTouch:true, isMobile:true, serviceWorkers:'block' })
    page.setDefaultTimeout(9000)
    const changes = [], errors = []
    const manga = { ...common, id:'ma', slug:'night', titleOriginal:'The Last Train Home', mediaType:'MANGA', sourceSite:'example', sourceNovelId:'m', downloadedPageCount:1 }
    const novel = { ...common, id:'no', slug:'summer', titleOriginal:'The Summer Platform', mediaType:'NOVEL', sourceSite:'stories', sourceNovelId:'n', scrapedCount:2 }
    let remembered = false, fresh = true
    const state = () => {
      const pages = [1,2].map(position => ({ position, id:'p'+position, sourcePageId:'p'+position, downloadStatus:position <= manga.downloadedPageCount ? 'COMPLETED' : 'NOT_DOWNLOADED' }))
      const mangaChapters = pages.map(({position, sourcePageId}) => ({ sourceChapterId:String(position), sourcePageIds:[sourcePageId], titleOriginal:position === 1 ? 'Departure' : 'Arrival' }))
      const chapters = [1,2].map(position => ({ position, id:'c'+position, sourceChapterId:String(position), titleOriginal:position === 1 ? 'Prologue' : 'Across the river', scrapeStatus:position <= novel.scrapedCount ? 'COMPLETED' : novel.unavailable ? 'UNAVAILABLE' : 'NOT_DOWNLOADED', translations:[] }))
      return { pages, mangaChapters, chapters }
    }
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/api/**', async r => {
      const req = r.request(), url = new URL(req.url()), path = url.pathname
      if (req.resourceType() === 'image') return r.fulfill({ path:'public/dusk-rail.webp', contentType:'image/webp' })
      const reply = json => r.fulfill({ json }).catch(() => {})
      const { pages, mangaChapters, chapters } = state()
      if (req.method() !== 'GET') {
        const body = req.postDataJSON()
        changes.push([req.method(),path,body])
        if (path === '/api/library/bookmark') {
          fresh = false
          if (req.method() === 'DELETE') manga.libraries = []
          else manga.libraries = [body.libraryId === reading.id ? reading : weekend]
          remembered = true
          return reply({})
        }
        if (path === '/api/manga/downloads') manga.downloadedPageCount = 0
        if (path === '/api/novels/downloads') novel.scrapedCount = body.all ? 0 : 1
        if (path === '/api/downloads/example') manga.downloadedPageCount = 2
        if (path === '/api/downloads/stories') novel.scrapedCount = 2
        return reply({ removed:1, queued:1, cleanupFailed:0 })
      }
      if (path === '/api/libraries') return reply([reading,weekend])
      if (path.endsWith('/preference')) return reply({ remembered, libraryId:'r', name:reading.name })
      if (path === '/api/library') return reply({ total:2, allCount:2, hasMore:false, items:[manga,novel] })
      if (path.endsWith('/overview')) return reply({ ...novel, firstChapter:novel.scrapedCount ? chapters[0] : null, downloaded:novel.scrapedCount, libraryEntries:novel.libraries.map(library=>({library})) })
      if (path.endsWith('/chapters')) return reply({ items:chapters, page:1, pageCount:1, directoryCount:2, localCount:2, total:2, pageSize:50 })
      if (path.startsWith('/api/manga/')) return reply({ ...manga, mangaPages:pages, mangaChapters, libraryEntries:manga.libraries.map(library=>({library})) })
      if (path.includes('/books/')) {
        if (path.includes('stories')) return reply({ linkedSlug:novel.slug })
        return reply({ ...manga, mangaChapters, pages:pages.map(p=>({...p,local:p})), localNovel:fresh ? null : { id:manga.id,slug:manga.slug,libraries:manga.libraries } })
      }
      if (path.endsWith('/features')) return reply({ translation:true })
      if (path.endsWith('/worker-count')) return reply(0)
      return reply({})
    })
    await page.goto(root + '/login')
    await page.waitForFunction(() => document.getElementById('__nuxt')?.__vue_app__?.config.globalProperties.$router)
    const go = async path => {
      await page.evaluate(dest => document.getElementById('__nuxt').__vue_app__.config.globalProperties.$router.push(dest),path)
      await page.locator(path === '/library' ? '.shelf-book' : '.overview .title-shelf button').first().waitFor()
      await page.waitForTimeout(120)
    }
    const shot = async label => {
      await page.waitForTimeout(285)
      if (process.env.INKRAIL_SHOTS && engine === webkit) await page.screenshot({path:process.env.INKRAIL_SHOTS+'-'+label+'.png'})
    }
    const button = name => page.getByRole('button', { name, exact:true })
    const dialog = name => page.locator('dialog[open]').getByRole('button', { name, exact:true })
    const identity = () => page.locator('.overview .title-shelf button').first().evaluate(el => {
      const rect = el.getBoundingClientRect()
      const box = el.closest('.identity').getBoundingClientRect()
      const style = getComputedStyle(el)
      return [el.textContent.trim(),el.getAttribute('aria-label'),style.color,style.fontSize,rect.x-box.x,rect.y-box.y,rect.height]
    })
    const rememberedName = 'Tachimanga · manga'
    remembered = true
    const prior = manga.libraries
    manga.libraries = []
    manga.downloadedPageCount = 0
    const nameBefore = reading.name
    reading.name = rememberedName
    await go('/sources/example/books/m')
    const quick = button('Add to ' + rememberedName)
    await quick.waitFor()
    assert.equal(await quick.innerText(),rememberedName)
    assert.equal(await quick.locator('svg').count(),1)
    const addColor = await quick.evaluate(el=>getComputedStyle(el).color)
    for (const width of [320,360,390,402]) {
      await page.setViewportSize({ width, height:874 })
      const bounds = await quick.boundingBox()
      assert.ok(bounds.width > 60 && bounds.x >= 0 && bounds.x + bounds.width < width)
      assert.ok(await page.evaluate(() => document.querySelector('main').scrollWidth === innerWidth))
    }
    await shot('remembered')
    await button('Choose library').click()
    await dialog('Weekend').waitFor()
    assert.equal(changes.length,0)
    await dialog('Close dialog').click()
    await quick.click()
    await button('In ' + rememberedName + ', change library').waitFor()
    assert.equal(changes.length,1)
    assert.deepEqual(changes.pop(),['POST','/api/library/bookmark',{sourceSite:manga.sourceSite,sourceNovelId:manga.sourceNovelId,libraryId:reading.id}])
    assert.notEqual((await identity())[2],addColor)
    await shot('added')
    reading.name = nameBefore
    manga.libraries = prior
    manga.downloadedPageCount = 1
    await go('/manga/night')
    const shelf = await identity()
    const controls = () => page.locator('.overview .options button').allTextContents()
    const actions = await controls()
    await shot('manga-saved')
    await go('/sources/example/books/m')
    assert.deepEqual(await identity(),shelf)
    assert.deepEqual(await controls(),actions)
    await shot('manga-source')
    await button('In Reading, change library').click()
    await dialog('Weekend').click()
    await button('In Weekend, change library').waitFor()
    await button('In Weekend, change library').click()
    await dialog('Remove from library').click()
    await dialog('Remove bookmark').click()
    await button('Add to Reading').waitFor()
    await button('Add to Reading').click()
    await button('In Reading, change library').waitFor()
    assert.deepEqual(changes.map(c=>c[0]),['PATCH','DELETE','PATCH'])
    await button('Delete download for Departure').click()
    await dialog('Cancel').click()
    assert.equal(changes.length,3)
    await button('Delete download for Departure').click()
    await dialog('Delete downloads').click()
    await button('Download Departure').waitFor()
    assert.deepEqual(changes.at(-1),['DELETE','/api/manga/downloads',{novelId:'ma',sourcePageIds:['p1']}])
    await go('/library')
    const options = () => button('Options for ' + manga.titleOriginal)
    await options().click()
    await dialog('Download').click()
    await dialog('Download').click()
    await page.locator('dialog[open]').waitFor({state:'hidden'})
    assert.deepEqual(changes.at(-1),['POST','/api/downloads/example',{sourceNovelId:'m'}])
    await go('/manga/night')
    await button('Delete all downloads').waitFor()
    await go('/library')
    await options().click()
    await shot('menu')
    await dialog('Delete downloads').click()
    await shot('confirm')
    await dialog('Delete downloads').click()
    await page.getByText('0/2 pages',{exact:false}).first().waitFor({state:'attached'})
    assert.deepEqual(changes.at(-1),['DELETE','/api/manga/downloads',{novelId:'ma',all:true}])
    assert.equal(manga.libraries[0].id,'r')
    await go('/novels/summer')
    const novelShelf = await identity()
    const novelActions = await controls()
    await go('/sources/stories/books/n')
    assert.deepEqual(await identity(),novelShelf)
    assert.deepEqual(await controls(),novelActions)
    await shot('novel-source')
    await button('Delete download for Across the river').click()
    await dialog('Delete downloads').click()
    await button('Download missing').waitFor()
    assert.deepEqual(changes.at(-1),['DELETE','/api/novels/downloads',{novelId:'no',sourceChapterIds:['2']}])
    await button('Download missing').click()
    await button('Delete download for Across the river').waitFor()
    assert.deepEqual(changes.at(-1),['POST','/api/downloads/stories',{sourceNovelId:'n'}])
    await go('/library')
    await button('Options for ' + novel.titleOriginal).click()
    await dialog('Delete downloads').click()
    await dialog('Delete downloads').click()
    await page.getByText('0/2 chapters',{exact:false}).first().waitFor({state:'attached'})
    assert.deepEqual(changes.at(-1),['DELETE','/api/novels/downloads',{novelId:'no',all:true}])
    await go('/novels/summer')
    await button('Download all').waitFor()
    novel.scrapedCount=1
    novel.unavailable=1
    await go('/library')
    await go('/novels/summer')
    await page.getByText('1 downloaded · 1 unavailable',{exact:true}).waitFor()
    assert.equal(await button('Download missing').count(),0)
    const retry = button('Check availability of Across the river')
    await retry.scrollIntoViewIfNeeded()
    await shot('unavailable-chapter')
    await retry.click()
    await button('Delete download for Across the river').waitFor()
    assert.deepEqual(changes.at(-1),['POST','/api/downloads/stories',{sourceNovelId:'n',sourceChapterIds:['2']}])
    assert.deepEqual(errors,[])
  } finally { await browser.close() }
})
