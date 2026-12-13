// Run against a built server. All API calls, including writes, use synthetic data.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium, webkit } from 'playwright'
import { summary, catalog } from './browse-fixture.mjs'

const origin = 'http://127.0.0.1:' + (process.env.INKRAIL_TEST_PORT || 4023)
const publicIndex = 'https://raw.githubusercontent.com/castrix/inkrail-sources/main/repository/index.json'
const publicKey = 'cfc683ef1fc8e8504bbdb899ba839116eb6deb120b7aa07e18ca91bf1f624436'
const keiyoushi = { id:'kei', name:'Keiyoushi', kind:'tachiyomi', url:'https://raw.githubusercontent.com/keiyoushi/extensions/repo/index.json',
  badge:'KEI', count:1730, fingerprint:'bc'.repeat(32), updated:Date.now() }
const native = { id:publicKey, name:'Inkrail sources', kind:'inkrail', url:publicIndex, badge:'Inkrail',
  count:4, fingerprint:publicKey, updated:Date.now() }
const extra = { id:'ad'.repeat(8), name:'Paperback project', kind:'tachiyomi', url:'https://publisher.example/index.min.json',
  badge:'PB', count:27, fingerprint:'ad'.repeat(32) }
for (const engine of [webkit, chromium]) test(engine.name() + ' manages repositories directly from Browse and keeps settings separate', async () => {
  const browser = await engine.launch()
  try {
    const page = await browser.newPage({ viewport:{ width:402, height:874 }, isMobile:true, hasTouch:true, serviceWorkers:'block' })
    page.setDefaultTimeout(10000)
    const errors = [], mutations = []
    page.on('pageerror', e => errors.push(e.message))
    const capture = async name => {
      if (process.env.INKRAIL_SHOTS && engine === webkit) await page.screenshot({ path:process.env.INKRAIL_SHOTS + '-' + name + '.png', animations:'disabled' })
    }
    let owner = true, items = [keiyoushi, native], fail = ''
    let summaries = 0
    await page.route('**/api/**', async route => {
      const req = route.request()
      const u = new URL(req.url()), path = u.pathname
      const respond = async (json, delay = 0, status = 200) => {
        if (delay) await new Promise(r => setTimeout(r, delay))
        return route.fulfill({ json, status }).catch(() => {})
      }
      if (req.method() !== 'GET') {
        const body = req.postDataJSON()
        mutations.push([path, body])
        if (path === '/api/extensions/repositories') {
          if (body.action === 'inspect') return respond(body.url === native.url ? native : extra)
          if (body.action === 'add') items.push(body.kind === 'inkrail' ? native : extra)
          if (body.action === 'remove') items = items.filter(i => i.id !== body.id)
          if (body.action === 'refresh' && body.id === fail) return respond({ data:{ message:'Publisher changed.' } }, 80, 400)
        }
        return respond({ ok:true }, 80)
      }
      if (path === '/api/browse/repositories') return respond({ owner, items }, 290)
      if (path === '/api/browse') { summaries++; return respond({ ...summary, repositories:[keiyoushi,native], installed:summary.installed.map(p => p.bridge ? { ...p, repoId:'kei' } : p) }) }
      if (path === '/api/browse/catalog') return respond(catalog)
      if (path === '/api/extensions') {
        if (u.searchParams.get('source') !== 'example') return respond({},0,400)
        return respond({ installed:[{ manifest:{ id:'example', name:'Example', version:'1.0', capabilities:[],
          settings:[{ key:'token', label:'API key', type:'secret' },{ key:'format', label:'Format', type:'text' }] },
        publisher:publicKey, configuredKeys:['token'], settings:{ format:'PDF' }, enabled:true }] })
      }
      if (path.endsWith('/worker-count')) return respond(0)
      if (path.endsWith('/features')) return respond({ translation:true })
      return respond({})
    })
    await page.goto(origin + '/login')
    await page.waitForFunction(() => document.querySelector('#__nuxt').__vue_app__?.config.globalProperties.$router)
    const go = path => page.evaluate(p => document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$router.push(p), path)
    const button = name => page.getByRole('button', { name, exact:true })
    const link = name => page.getByRole('link', { name, exact:true })
    const fit = async () => {
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
      assert.deepEqual(await page.locator('.repo-card, .repo-entry, .repo-sheet, .repo-actions, .app-dialog').evaluateAll(nodes =>
        nodes.filter(n => n.scrollWidth > n.clientWidth + 1).map(n => n.className)), [])
    }
    await go('/extensions')
    await link('Manage repositories').click()
    await page.waitForURL('**/repositories')
    const loading = page.locator('.repo-loading').first(), cards = page.locator('article.repo-card')
    await loading.waitFor()
    const top = (await loading.boundingBox()).y
    await cards.first().waitFor()
    assert.ok(Math.abs(top - (await cards.first().boundingBox()).y) < 3)
    assert.equal(await cards.count(), 2)
    assert.equal(await page.locator('dialog, details, .browse-row').count(), 0)
    assert.doesNotMatch(await page.locator('.repo-page').innerText(), /installed|MangaDex/i)
    await capture('repositories')
    for (const width of [320,375,390,430,1280,402]) {
      await page.setViewportSize({ width, height:width === 320 ? 568 : 874 })
      await fit()
      if (width === 320 || width === 1280) await capture('repositories-' + width)
    }
    await link('See example').tap()
    await page.waitForURL('**/docs/browse#optional-repository-example')
    await page.waitForFunction(() => {
      const title = document.getElementById('optional-repository-example')?.getBoundingClientRect()
      const copy = document.querySelector('#optional-repository-example + p + ol .guide-copy')?.getBoundingClientRect()
      return title && copy && title.top >= 46 && copy.bottom < innerHeight - 60
    })
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
    assert.ok(await page.locator('#optional-repository-example + p + ol .guide-copy').evaluate(button => {
      const rect = button.getBoundingClientRect()
      return document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) === button
    }))
    await go('/repositories')
    await button('Keiyoushi details').click()
    assert.equal(await page.locator('dialog').getByText(keiyoushi.fingerprint).count(), 1)
    await button('Close dialog').click()
    const input = page.getByRole('textbox', { name:'Repository URL' })
    await input.fill('https://github.com/keiyoushi/extensions')
    await button('Add repository').click()
    await page.getByText(/already connected/).waitFor()
    assert.equal(mutations.length, 0)
    await input.fill(extra.url)
    await button('Add repository').click()
    await button('Trust and add').waitFor()
    await fit()
    await capture('review-repository')
    await button('Cancel').click()
    assert.deepEqual(mutations.map(([,b]) => b.action), ['inspect'])
    await button('Add repository').click()
    await button('Trust and add').click()
    await button('Update Paperback project').waitFor()
    assert.deepEqual(mutations.at(-1)[1], { action:'add', kind:'tachiyomi', url:extra.url, fingerprint:extra.fingerprint, trusted:true })
    await button('Update Paperback project').click()
    await page.getByText('Paperback project updated.').waitFor()
    assert.equal(mutations.at(-1)[1].id, extra.id)
    fail = extra.id
    await button('Update all').click()
    await page.getByText(/Publisher changed/).waitFor()
    assert.deepEqual(mutations.slice(-3).map(([,b]) => b.id).sort(), items.map(i => i.id).sort())
    await button('Delete Inkrail sources').click()
    await button('Cancel').click()
    assert.equal(await cards.count(), 3)
    await button('Delete Inkrail sources').click()
    await page.getByText('Installed sources stay in Browse.').waitFor()
    await capture('delete-repository')
    await button('Delete repository').click()
    await button('Delete Inkrail sources').waitFor({ state:'detached' })
    await page.locator('.repo-presets button').filter({ hasText:'Inkrail sources' }).click()
    await button('Trust and add').click()
    await button('Delete Inkrail sources').waitFor()
    assert.deepEqual(mutations.at(-1)[1], { action:'add', kind:'inkrail', url:native.url, fingerprint:publicKey, trusted:true })
    await button('Keiyoushi details').click()
    await link('View in Browse').click()
    await page.waitForURL('**/extensions?repo=kei')
    await button('Clear repository filter').waitFor()
    await page.locator('.browse-row').first().waitFor()
    assert.equal(await page.locator('.browse-row').filter({ hasText:'NovelPing' }).count(),0)
    await capture('repository-filter')
    await button('Clear repository filter').click()
    await page.locator('.browse-row').filter({ hasText:'NovelPing' }).first().waitFor()
    await page.locator('.browse-row').first().waitFor()
    assert.ok(summaries >= 2)
    await go('/extension-settings?source=example')
    await page.getByLabel('Format').fill('TXT')
    await button('Save settings').click()
    await page.getByText('Settings saved.').waitFor()
    assert.deepEqual(mutations.at(-1), ['/api/extensions',{ action:'configure', source:'example', config:{ format:'TXT' } }])
    owner = false
    await go('/extensions')
    await go('/extension-settings?add=1')
    await page.waitForURL('**/repositories')
    await link('Owner sign-in').waitFor()
    assert.equal(await button('Add repository').count(), 0)
    assert.equal(await button('Update all').count(), 0)
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
})
