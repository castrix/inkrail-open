import { test } from 'node:test'
import assert from 'node:assert/strict'
import { webkit, chromium } from 'playwright'
import { summary } from './browse-fixture.mjs'
const base = 'http://127.0.0.1:' + (process.env.INKRAIL_TEST_PORT || 4023)
for (const engine of [webkit, chromium]) test(engine.name() + ' presents live sources independently and cancels stale searches', async () => {
  const browser = await engine.launch()
  try {
    const p = await browser.newPage({ viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true, serviceWorkers:'block' })
    p.setDefaultTimeout(5500)
    const errors = []
    p.on('pageerror',e=>errors.push(e.message))
    const sources = summary.sources.slice(0,2)
    let release
    const gate = new Promise(finish => { release=finish })
    let waiting = false
    await p.route('**/api/**',async r => {
      const url = new URL(r.request().url()), path = url.pathname
      const respond = async json => r.fulfill({json}).catch(()=>{})
      if (path === '/api/sources') return respond(sources)
      if (path.endsWith('/worker-count')) return respond(0)
      if (path === '/api/search') {
        const site = url.searchParams.get('source'), q = url.searchParams.get('q')
        if (url.searchParams.get('scope') === 'local') return respond({ local:[] })
        if (site==='mangadex' && q==='train') {waiting = true;await gate}
        return respond({ sources: [{ sourceSite:site,sourceNovelId:'01',titleOriginal:q+' '+site }], errors:[] })
      }
      return respond({})
    })
    await p.goto(base+'/login')
    await p.waitForFunction(()=>document.getElementById('__nuxt')?.__vue_app__?.config.globalProperties.$router)
    await p.evaluate(()=>document.getElementById('__nuxt').__vue_app__.config.globalProperties.$router.push('/search?q=train'))
    await p.getByText('train novelping',{exact:true}).waitFor()
    assert.ok(waiting)
    assert.ok(await p.getByText('Searching live sources',{exact:true}).count())
    assert.equal(await p.getByText('train mangadex',{exact:true}).count(),0)
    const input = p.getByRole('searchbox')
    await input.fill('ocean')
    await p.locator('.search-form button.btn-primary').tap()
    await p.getByText('ocean mangadex',{exact:true}).waitFor()
    await p.getByText('ocean novelping',{exact:true}).waitFor()
    release()
    await p.waitForTimeout(380)
    assert.equal(await p.locator('.source-result-rail h4').count(),2)
    assert.equal(await p.getByText('train mangadex',{exact:true}).count(),0)
    assert.equal(await p.getByText('Searching live sources',{exact:true}).count(),0)
    assert.deepEqual(errors,[])
  } finally { await browser.close() }
})
