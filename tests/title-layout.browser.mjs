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
      if (path.endsWith('/overview')) return answer(novel, 550)
      if (path.endsWith('/chapters')) return answer({ items: chapters, page: 1, pageCount: 1, total: 1, directoryCount: 1, localCount: 1 }, 760)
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
      const controls = await page.locator('.overview .options .btn').allInnerTexts()
      assert.deepEqual(controls.map(s => s.trim()), buttons, path)
      if (path.startsWith('/novels/')) {
        assert.equal(await overview.locator('.options .btn svg').count(), 3)
        assert.equal(await overview.locator('a[href="#chapters"]').count(), 0)
        assert.equal(await overview.locator('.overview-body > .btn svg').count(), 1)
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
          assert.equal(row.height, 32, 'one compact action row at ' + width)
          const sizes = await overview.locator('.options .btn').evaluateAll(els => els.map(el => el.getBoundingClientRect().width))
          assert.ok(sizes[0] <= 114 && sizes[1] <= 95 && sizes[2] <= 138, 'no wider than the old actions')
        }
        assert.ok(await page.evaluate(() => document.querySelector('main').scrollWidth === innerWidth), path + ' at ' + width)
      }
    }
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
})
