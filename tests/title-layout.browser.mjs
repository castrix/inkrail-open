// Run with INKRAIL_TEST_PORT set to a running test build. All API responses are fixtures.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { webkit, chromium } from 'playwright'

const origin = 'http://127.0.0.1:' + (process.env.INKRAIL_TEST_PORT || 4010)
const chapters = [{ id: 'c1', sourceChapterId: 'c1', position: 1, titleOriginal: 'A new beginning', scrapeStatus: 'COMPLETED', translations: [] }]
const pages = [{ id: 'p1', sourcePageId: '1', position: 1, downloadStatus: 'COMPLETED', thumbnailUrl: '/dusk-rail.webp' }]
const item = {
  id: 'demo', slug: 'sample', sourceNovelId: 'sample', titleOriginal: 'The Last Train Home', author: 'Haru Mori',
  sourceStatus: 'Ongoing', category: 'Adventure', sourceLanguage: 'English', language: 'English',
  description: 'A young conductor must guide the last passengers home. '.repeat(5),
  coverUrl: '/dusk-rail.webp', contentRating: 'SAFE', chapterCount: 1, wordCountLabel: '112k words',
  tags: ['Travel', 'Drama'], libraries: [], chapters, firstChapter: chapters[0], libraryEntries: [{ library: { id: 'l', name: 'Reading' } }]
}
const novel = { ...item, sourceSite: 'novelping', mediaType: 'NOVEL', pages: [] }
const manga = { ...item, sourceSite: 'example', mediaType: 'MANGA', pages, mangaPages: pages, mangaChapters: [
  { sourceChapterId: '1', titleOriginal: 'Departure', sourcePageIds: ['1'] }
] }
const entries = [
  ['/novels/sample', ['Save offline', 'Source', 'Daily sync'], 'Read'],
  ['/manga/sample', ['Sync now', 'Daily sync', 'Source'], 'Read manga'],
  ['/sources/novelping/books/sample', [], 'Library'],
  ['/sources/nhentai/books/sample', [], 'Read online']
]

for (const engine of [webkit, chromium]) test(engine.name() + ' retains compact V2 title actions inside the V3 shell', async () => {
  const browser = await engine.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/api/**', async r => {
      const path = new URL(r.request().url()).pathname
      if (r.request().resourceType() === 'image') return r.fulfill({ path: 'public/dusk-rail.webp', contentType: 'image/webp' })
      const answer = (json, delay = 0) => new Promise(ok => setTimeout(ok, delay)).then(() => r.fulfill({ json })).catch(() => {})
      if (path.endsWith('/overview')) return answer({ ...novel, chapterCount:621, downloaded:616, unavailable:5 }, 550)
      if (path.endsWith('/chapters')) {
        // The directory can discover one more chapter after the overview has loaded.
        const discovered = new URL(r.request().url()).searchParams.get('filter') === 'ready'
        return answer({ items:chapters, page:1, pageCount:1, total:1, directoryCount:discovered ? 622 : 621, localCount:616 }, discovered ? 80 : 760)
      }
      if (path.endsWith('/reference')) return answer({ entries: [], characterVisuals: [] })
      if (path.includes('/books/')) return answer(path.includes('/novelping/') ? { ...novel, localNovel: { slug: 'sample', libraries: [] } } : { ...manga, mangaChapters: [] }, 550)
      if (path.startsWith('/api/manga/')) return answer(manga, 550)
      if (path === '/api/libraries') return answer([{ id: 'a', name: 'Reading' }], 750)
      if (path.endsWith('/preference')) return answer({ remembered: false, libraryId: 'a' }, 980)
      if (path.endsWith('/worker-count')) return answer(0)
      if (path.endsWith('/features')) return answer({ translation: true })
      return answer({})
    })
    await page.goto(origin + '/login')
    await page.waitForFunction(() => document.querySelector('#__nuxt').__vue_app__?.config.globalProperties.$router)
    for (const [path, buttons, primary] of entries) {
      await page.evaluate(path => document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$router.push(path), path)
      await page.locator('[data-skeleton="title"]').waitFor({ timeout: 4000 })
      const placeholder = await page.locator('.sk-panel').boundingBox()
      await page.locator('.overview').waitFor()
      const overview = page.locator('.overview')
      const bounds = await overview.boundingBox()
      assert.ok(Math.abs(placeholder.height - bounds.height) < 16, path + ' skeleton height')
      const controls = await overview.locator('.options .btn').allInnerTexts()
      assert.deepEqual(controls.map(s => s.trim()), buttons, path)
      if (path.startsWith('/novels/')) {
        assert.equal(await overview.locator('.options .btn svg').count(), 3)
        assert.equal(await overview.locator('a[href="#chapters"]').count(), 0)
        assert.equal(await overview.locator('.overview-body > .btn-primary svg').count(), 1)
      }
      const shelfButton = page.locator('.overview .identity .title-shelf button').first()
      await shelfButton.waitFor()
      assert.equal(await shelfButton.getAttribute('aria-label'), path.startsWith('/sources/') ? 'Add to library' : 'In Reading, change library')
      const reading = page.locator('.overview-body > .btn')
      assert.equal((await reading.innerText()).trim(), primary)
      const top = await page.locator(buttons.length ? '.overview .options' : '.overview .identity').boundingBox()
      const icon = page.locator('[data-title-download] button').first()
      await icon.waitFor()
      assert.equal(await icon.innerText(), '')
      assert.equal((await icon.boundingBox()).height, 44)
      const synopsis = await page.locator('.synopsis').boundingBox()
      assert.ok(top.y < synopsis.y && synopsis.y < (await reading.boundingBox()).y)
      assert.equal(await page.locator('.room-primary > *').count(), 5)
      assert.equal(await page.locator('.room-primary .room-tools-trigger').innerText(), 'More')
      assert.equal(await reading.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(255, 171, 137)')
      for (const width of [320, 390, 402]) {
        await page.setViewportSize({ width, height: 874 })
        if (path.startsWith('/novels/')) {
          await page.locator('[data-chapter-row]').first().waitFor()
          const number = await page.locator('[data-chapter-row] .font-mono').first().boundingBox()
          assert.ok(number.height < 24, 'chapter number stays on one line at ' + width)
          const row = await overview.locator('.options').boundingBox()
          assert.equal(row.height, 32, 'three labeled actions in one row at ' + width)
          const sizes = await overview.locator('.options .btn').evaluateAll(els => els.map(el => el.getBoundingClientRect().width))
          assert.ok(sizes[0] <= 114 && sizes[1] <= 95 && sizes[2] <= 138, 'preserve compact action widths')
          assert.equal(await overview.locator('.options .btn[aria-label]').count(),3)
          const primary = await reading.boundingBox()
          assert.ok(primary.width >= row.width - 1 && primary.height >= 44, 'separate reading row')
          const actions = page.getByRole('group',{name:'Novel actions'})
          const bar = await actions.boundingBox()
          const tabs = await page.getByRole('navigation',{name:'Novel sections'}).boundingBox()
          assert.ok(primary.y + primary.height <= bar.y && bar.y + bar.height <= tabs.y, 'actions above tabs at '+width)
          assert.equal(await actions.locator('[data-title-download]').count(),1)
          await actions.getByRole('button',{name:'Sync and download new chapters'}).waitFor()
          await actions.locator('.chapter-translate').waitFor()
          const geometry = () => page.locator('.chapter-bar,.chapter-bar .download-actions,.chapter-bar .remove,.sync-button,.chapter-translate,.book-tabs')
            .evaluateAll(els=>els.map(el=>[el.offsetLeft,el.offsetTop,el.offsetWidth,el.offsetHeight]))
          const fixed = await geometry()
          const missing = actions.getByRole('button',{name:'Download missing'})
          assert.equal(await missing.count(),0)
          await page.getByLabel('Filter chapters').selectOption('ready')
          await missing.waitFor()
          assert.deepEqual(await geometry(),fixed,'new download action must not move the tabs or buttons at '+width)
          assert.ok(await actions.locator('.tally-label').evaluate(el=>el.scrollWidth<=el.clientWidth+1),'tally fits at '+width)
          await page.getByLabel('Filter chapters').selectOption('all')
          await missing.waitFor({state:'hidden'})
        }
        assert.ok(await page.evaluate(() => document.querySelector('main').scrollWidth === innerWidth), path + ' at ' + width)
      }
      if (path.startsWith('/novels/')) {
        const actions = page.getByRole('group',{name:'Novel actions'})
        const tabs = page.getByRole('navigation',{name:'Novel sections'})
        const bounds = () => actions.evaluate(el=>[el.offsetLeft,el.offsetTop,el.offsetWidth,el.offsetHeight])
        const before = await bounds()
        await tabs.getByRole('button',{name:/dictionary/i}).click()
        await page.getByRole('searchbox',{name:'Search dictionary'}).waitFor()
        assert.deepEqual(await bounds(),before,'switching to Dictionary keeps shared actions in place')
        const menu = actions.locator('.chapter-translate')
        await menu.click()
        await actions.getByRole('button',{name:/All untranslated/}).waitFor()
        await menu.press('Escape')
        assert.equal(await actions.locator('details[open]').count(),0)
        await tabs.getByRole('button',{name:/Chapters/}).click()
        await page.getByRole('searchbox',{name:'Search chapters'}).waitFor()
        assert.deepEqual(await bounds(),before,'returning to Chapters keeps the same controls')
      }
    }
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
})
