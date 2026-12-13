// Run against a built server with INKRAIL_TEST_PORT. All shelf data is synthetic.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium, webkit } from 'playwright'

const root = 'http://127.0.0.1:' + (process.env.INKRAIL_TEST_PORT || 4010)
const shelves = ['Novels', 'Manga', 'Favorites'].map((name, i) => ({ id: 'shelf-' + i, name, _count: { novels: 9 } }))
const names = ['The Last Train Home', 'The Amber City', 'Paper Skies', 'Lantern Season', 'Sea Glass', 'Morning Light', 'After the Rain', 'Half Past June', 'An Open Window']
const items = names.map((name, i) => ({
  id: 'sample-' + i, slug: 'example-' + i, titleOriginal: name, author: ['Haru Mori', 'Wei Lin', 'Aki Sato'][i % 3],
  category: ['Adventure', 'Fantasy', 'Mystery'][i % 3], mediaType: 'NOVEL', chapterCount: 128 - i * 7,
  scrapedCount: 43 - i * 2, libraries: [shelves[0]]
}))

for (const engine of [webkit, chromium]) test(engine.name() + ' remembers shelf layouts without moving the toolbar', async () => {
  const browser = await engine.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' })
    page.setDefaultTimeout(8000)
    let resumeLoads = 0, updateProgress = false
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    await page.route('**/api/**', async r => {
      const { pathname: path, searchParams } = new URL(r.request().url())
      const send = json => r.fulfill({ json })
      if (path.endsWith('/resume')) resumeLoads++
      if (path === '/api/libraries') return send(shelves)
      if (path === '/api/library/download-counts' && updateProgress) {
        assert.equal(searchParams.get('totals'), '1')
        assert.ok(searchParams.get('ids').split(',').includes('sample-0'))
        return send({ 'sample-0': { chapters: { total: 132, completed: 65 }, pages: { total: 209, completed: 151 } } })
      }
      if (path === '/api/library') {
        await new Promise(resolve => setTimeout(resolve, 330))
        const manga = searchParams.get('libraryId') === 'shelf-1'
        return send({ total: 9, allCount: 27, hasMore: false, items: manga ? items.map(item => ({
          ...item, mediaType: 'MANGA', libraries: [shelves[1]], downloadedPageCount: item.chapterCount
        })) : items })
      }
      if (path.endsWith('worker-count')) return send(0)
      return send({})
    })
    const enter = async url => {
      await page.goto(root + '/login')
      await page.waitForFunction(() => document.getElementById('__nuxt')?.__vue_app__?.config.globalProperties.$router)
      await page.evaluate(path => document.getElementById('__nuxt').__vue_app__.config.globalProperties.$router.push(path), url)
    }
    const shelf = name => page.locator('.library-shelf-strip button').filter({ hasText: name })
    const layout = mode => page.getByRole('button', { name: mode + ' view' })
    const loaded = mode => page.locator('.shelf-books.' + mode.toLowerCase() + '[aria-busy="false"]').waitFor()
    const header = () => page.evaluate(() => ['.shelf-title', '.library-shelf-strip', '.collection-search'].map(s => document.querySelector(s).getBoundingClientRect().top))
    const photo = async label => {
      if (process.env.INKRAIL_SHOTS && engine === webkit) await page.screenshot({ path: process.env.INKRAIL_SHOTS + '-' + label + '.png' })
    }
    await enter('/library')
    await loaded('List')
    const initial = await header()
    await shelf('Novels').click()
    await loaded('List')
    await layout('List').click()
    await photo('list')
    updateProgress = true
    const checkProgress = async label => {
      const next = page.locator('.shelf-book').nth(1)
      const before = await next.boundingBox()
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
      await page.locator('.shelf-book').first().getByText(label, { exact: false }).waitFor({ state: 'attached' })
      assert.deepEqual(await next.boundingBox(), before)
    }
    await checkProgress('65/132 chapters')
    await shelf('Manga').click()
    await layout('Grid').click()
    await loaded('Grid')
    assert.deepEqual(await header(), initial)
    await photo('grid')
    await checkProgress('151/209 pages')
    updateProgress = false
    for (const [tab, view] of [['Novels', 'List'], ['Manga', 'Grid'], ['All', 'List'], ['Manga', 'Grid']]) {
      await shelf(tab).click()
      await loaded(view)
      assert.deepEqual(await header(), initial)
      assert.equal(await layout(view).getAttribute('aria-pressed'), 'true')
    }
    await enter('/library?library=shelf-1')
    await page.locator('.shelf-loading[data-skeleton="books"]').waitFor()
    await loaded('Grid')
    await page.getByRole('button', { name: 'Switch library' }).click()
    await page.locator('.picker-list button').filter({ hasText: 'Novels' }).click()
    await loaded('List')
    assert.deepEqual(await header(), initial)
    await layout('Grid').click()
    await shelf('Manga').click()
    await layout('List').click()
    await loaded('List')
    await enter('/library?library=shelf-0')
    await loaded('Grid')
    await shelf('Manga').click()
    await loaded('List')
    assert.equal(await page.locator('.rail-banner').count(), 0)
    assert.equal(resumeLoads, 0)
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
})
