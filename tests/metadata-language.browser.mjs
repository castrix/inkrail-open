import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { chromium, webkit } from 'playwright'
const origin = 'http://127.0.0.1:' + (process.env.INKRAIL_TEST_PORT || 4010)
const original = {
  titleOriginal: '夜晚的火車', description: '女孩在雨天的車站等最後一班火車。', category: '奇幻', author: '王小明', mediaType: 'NOVEL',
  sourceLanguage: 'zh-Hant', sourceSite: 'example', sourceNovelId: 's', sourceStatus: '連載中',
  id: 's', slug: 'sample', libraryEntries: [], wordCountLabel: '5萬字', chapters: []
}
const result = {
  title: 'Kereta Malam', description: 'Seorang gadis menunggu kereta terakhir di stasiun saat hujan.',
  author: 'Wang Xiaoming', category: 'Fantasi', sourceStatus: 'Berlanjut', wordCountLabel: '50 ribu kata', tags: []
}

for (const engine of [webkit, chromium]) test(engine.name() + ' preserves the original text while the ID worker is busy', async () => {
  const browser = await engine.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' })
    page.setDefaultTimeout(8500)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    let status = 'PENDING', posts = 0
    await page.route('**/api/**', async route => {
      const req = route.request()
      const path = new URL(req.url()).pathname
      const send = json => route.fulfill({ json })
      if (req.resourceType() === 'image') return route.fulfill({ path: 'public/dusk-rail.webp', contentType: 'image/webp' })
      if (path.endsWith('/overview')) return send(original)
      if (path.includes('/books/')) {
        const english = path.endsWith('/en')
        return send({ ...original, titleOriginal: english ? 'Night Train' : result.title, sourceLanguage: english ? 'en' : 'id',
          language: english ? 'en' : 'id', sourceNovelId: english ? 'en' : 'id', coverUrl: '/cover' })
      }
      if (path.endsWith('/chapters')) return send({ items: [], page: 1, pageCount: 1, total: 0, directoryCount: 0, localCount: 0 })
      if (path.endsWith('/novel-language')) {
        if (req.method() === 'POST') { posts++; return send({ status: 'PENDING' }) }
        return send({ status, result: status === 'READY' ? result : undefined })
      }
      if (path.endsWith('/features')) return send({ translation: true })
      if (path.endsWith('/worker-count')) return send(0)
      if (path.endsWith('/libraries')) return send([])
      return send({})
    })
    await page.goto(origin + '/login')
    await page.waitForFunction(() => document.getElementById('__nuxt')?.__vue_app__?.config.globalProperties.$router)
    const go = path => page.evaluate(path => document.getElementById('__nuxt').__vue_app__.config.globalProperties.$router.push(path), path)
    const button = text => page.locator('.locale-options button').filter({ hasText: text })
    const title = page.locator('.overview h1')
    const snapshot = () => page.locator('.overview h1,.overview .metadata p,.overview .synopsis')
      .evaluateAll(nodes => nodes.map(n => [n.textContent, getComputedStyle(n).color, n.getBoundingClientRect().top]))
    const shot = async state => {
      if (process.env.INKRAIL_SHOTS && engine === webkit) await page.screenshot({ path: process.env.INKRAIL_SHOTS + '-' + state + '.png' })
    }
    await go('/novels/sample')
    await button('ZH').waitFor()
    const baseline = await snapshot()
    await button('ID').click()
    await page.getByText('Queued', { exact: true }).waitFor()
    const pending = await snapshot()
    assert.deepEqual(pending.map(a => [a[0], a[2]]), baseline.map(a => [a[0], a[2]]))
    assert.ok(pending.every((a, i) => a[1] !== baseline[i][1]))
    await button('ZH').click()
    assert.deepEqual(await snapshot(), baseline)
    await button('ID').click()
    status = 'RUNNING'
    await page.getByText('Translating…', { exact: true }).waitFor()
    await shot('translating')
    status = 'READY'
    await title.filter({ hasText: result.title }).waitFor()
    assert.equal(await page.locator('.synopsis').textContent(), result.description)
    assert.equal(posts, 1)
    await shot('translated')
    await button('ZH').click()
    assert.deepEqual(await snapshot(), baseline)
    await go('/sources/example/books/en')
    await button('EN').waitFor()
    status = 'FAILED'
    await button('ID').click()
    await page.getByText('Failed · Tap ID to retry').waitFor()
    assert.equal(await title.textContent(), 'Night Train')
    status = 'READY'
    await button('ID').click()
    await title.filter({ hasText: result.title }).waitFor()
    assert.equal(posts, 3)
    await go('/novels/sample')
    await button('ZH').waitFor()
    await go('/sources/example/books/id')
    await title.filter({ hasText: result.title }).waitFor()
    assert.equal(await button('ID').count(), 0)
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
})
