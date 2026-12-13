// Use INKRAIL_TEST_PORT with a running build. All API calls are intercepted, including mutations.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium, webkit } from 'playwright'
import { summary, catalog, libraries, books } from './browse-fixture.mjs'

const origin = 'http://127.0.0.1:' + (process.env.INKRAIL_TEST_PORT || 4023)
for (const engine of [webkit, chromium]) test(engine.name() + ' keeps Browse compact, preserves publisher identity, pins and language filters', async () => {
  const browser = await engine.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' })
    page.setDefaultTimeout(8000)
    const errors = [], changes = []
    page.on('pageerror', e => errors.push(e.message))
    const capture = async name => {
      if (process.env.INKRAIL_SHOTS && engine === webkit) await page.screenshot({ path: process.env.INKRAIL_SHOTS + '-' + name + '.png', animations: 'disabled' })
    }
    await page.route('**/api/**', async route => {
      const req = route.request()
      const u = new URL(req.url()), path = u.pathname
      const respond = async (json, pause = 0) => {
        if (pause) await new Promise(finish => setTimeout(finish, pause))
        return route.fulfill({ json }).catch(() => {})
      }
      if (req.method() !== 'GET') {
        changes.push([path, req.postDataJSON()])
        return respond({ slug: 'new' })
      }
      if (path === '/api/browse') return respond(summary, 400)
      if (path === '/api/browse/catalog') {
        const q = u.searchParams.get('q') || ''
        const entries = catalog.entries.filter(e => e.name.toLowerCase().includes(q.toLowerCase()))
        return respond({ ...catalog, entries, total: entries.length }, 360)
      }
      if (path === '/api/libraries') return respond(libraries, 250)
      if (path === '/api/library') return respond({ items: books }, 310)
      if (path.endsWith('/browse')) return respond({ results: [{ sourceNovelId: 'new', titleOriginal: 'The Midnight Train' }] }, 150)
      if (path.endsWith('/worker-count')) return respond(0)
      if (path.endsWith('/features')) return respond({ translation: true })
      return respond({})
    })
    await page.goto(origin + '/login')
    await page.waitForFunction(() => document.querySelector('#__nuxt').__vue_app__?.config.globalProperties.$router)
    await page.evaluate(() => {
      localStorage.setItem('inkrail:browse-options', JSON.stringify({ last: 'novelping', pinned: ['twkan'] }))
      return document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$router.push('/sources')
    })
    const button = name => page.getByRole('button', { name, exact: true })
    const group = name => page.getByRole('region', { name, exact: true })
    const tab = name => page.locator('.browse-tabs a').filter({ hasText: name }).click()
    const text = name => page.getByText(name, { exact: true })
    const rows = group('All sources').locator('.browse-row')
    await page.locator('.browse-skeleton').first().waitFor()
    await rows.first().waitFor()
    assert.deepEqual(await rows.locator('strong').allTextContents(), ['Archive', 'MangaDex', 'MangaDex', 'MANGA Plus', 'NovelPing', 'TWKAN'])
    assert.equal(await group('Last used').locator('strong').textContent(), 'NovelPing')
    assert.deepEqual(await rows.filter({ hasText: 'MangaDex' }).locator('.repository-name').allTextContents(), ['Inkrail', 'KEI'])
    await button('Pin MangaDex · KEI').click()
    assert.deepEqual(await group('Pinned').locator('strong').allTextContents(), ['MangaDex', 'TWKAN'])
    const gear = group('All sources').getByRole('link',{ name:'TWKAN · Inkrail settings', exact:true })
    assert.equal(await gear.getAttribute('href'),'/extension-settings?source=twkan&from=sources')
    assert.ok(await gear.evaluate(el => el.offsetWidth >= 44 && el.offsetHeight >= 44))
    await capture('sources')
    for (const width of [320, 390, 402]) {
      await page.setViewportSize({ width, height: 874 })
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no overflow at ' + width)
      assert.ok(await rows.locator('.repository-name').evaluateAll(nodes => nodes.every(el => el.getBoundingClientRect().width > 15)))
      assert.ok(await rows.first().locator('button').evaluateAll(nodes => nodes.every(el => el.offsetHeight >= 44)))
    }
    await button('Search sources').click()
    await page.getByRole('searchbox', { name: 'Search sources' }).fill('mangadex')
    assert.equal(await group('Results').locator('.browse-row').count(), 2)
    await button('MangaDex · KEI details').click()
    await page.locator('dialog').getByText('Keiyoushi', { exact: true }).waitFor()
    await button('Close dialog').click()
    await button('Close search').click()
    await tab('Extensions')
    await group('Available').locator('.browse-row').first().waitFor()
    assert.equal(await group('Installed').getByRole('link',{name:'settings TWKAN · Inkrail',exact:true}).getAttribute('href'),'/extension-settings?source=twkan')
    await capture('extensions')
    assert.equal(await group('Updates pending').locator('strong').innerText(), 'MangaDex')
    await button('Languages').click()
    await button('Clear all').waitFor()
    await button('Clear all').click()
    await page.getByRole('switch', { name: 'Multi', exact: true }).check()
    await page.getByRole('switch', { name: 'English', exact: true }).check()
    await page.locator('.language-scroll').evaluate(el => { el.scrollTop = 0 })
    await capture('languages')
    await button('Apply').click()
    await page.locator('dialog').waitFor({ state: 'detached' })
    await button('Languages').click()
    await button('Select all').click()
    await button('Cancel').click()
    await tab('Sources')
    await rows.first().waitFor()
    assert.equal(await rows.filter({ hasText: 'TWKAN' }).count(), 0)
    assert.equal(await group('Pinned').locator('strong').innerText(), 'MangaDex')
    const preferences = await page.evaluate(() => JSON.parse(localStorage.getItem('inkrail:browse-options')))
    assert.deepEqual(preferences.languages.sort(), ['all', 'en'])
    assert.deepEqual(preferences.pinned, ['twkan','tachi-kei.10001'])
    await tab('Migrate')
    await text('The Midnight Train').click()
    await page.locator('.browse-main').filter({ hasText: 'KEI' }).click()
    await page.locator('button.browse-main').filter({ hasText: 'The Midnight Train' }).click()
    await button('Cancel').click()
    assert.deepEqual(changes, [])
    await page.locator('button.browse-main').filter({ hasText: 'The Midnight Train' }).click()
    await button('Copy bookmark').click()
    await text('Bookmark copied to Fiction').waitFor()
    assert.deepEqual(changes, [['/api/browse/migrate', { novelId: 'b', libraryId: 'fiction', sourceSite: 'tachi-kei.10001', sourceNovelId: 'new' }]])
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
})
