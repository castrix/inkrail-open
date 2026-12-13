// All requests are fixtures, even when the test uses an existing app build.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { webkit, chromium } from 'playwright'
import { summary, catalog } from './browse-fixture.mjs'
const origin = 'http://127.0.0.1:' + (process.env.INKRAIL_TEST_PORT || 4023)
for (const engine of [webkit,chromium]) test(engine.name() + ' reserves the top bar for navigation and shares adult source visibility', async () => {
  const browser = await engine.launch()
  try {
    const p = await browser.newPage({ viewport: { width: 402, height: 874 }, isMobile:true, hasTouch:true, serviceWorkers:'block' })
    const errors = [], requests = []
    p.on('pageerror',e => errors.push(e.message))
    p.setDefaultTimeout(9000)
    let authDelay = 10
    const extra = { ...catalog.entries[0], id: 'candidate', name: 'Adult example', contentRating: 'ADULT' }
    await p.route('**/api/**',async r => {
      const url = new URL(r.request().url()), path = url.pathname
      const send = async(json, delay = 0) => {
        if (delay) await new Promise(resolve => setTimeout(resolve,delay))
        await r.fulfill({json}).catch(()=>{})
      }
      if (path === '/api/auth/me') return send({}, authDelay)
      if (path === '/api/browse') return send(summary, 200)
      if (path === '/api/browse/catalog') {
        const adult = url.searchParams.get('adult') === '1'
        const q = url.searchParams.get('q') || ''
        const entries = (adult ? catalog.entries.concat(extra) : catalog.entries).filter(item => item.name.toLowerCase().includes(q.toLowerCase()))
        requests.push({adult,q})
        return send({...catalog,entries,total:entries.length}, 325)
      }
      if (path === '/api/sources') return send(summary.sources)
      if (path.endsWith('/browse')) return send({results:[]},200)
      if (path === '/api/search') return send({sources:[],local:[],errors:[]},300)
      if (path.endsWith('/worker-count')) return send(2, 350)
      if (path.endsWith('/features')) return send({translation:true})
      return send({})
    })
    const button = name => p.getByRole('button',{name,exact:true})
    const toggle = p.getByRole('switch',{name:'Show adult sources'})
    const go = url => p.evaluate(path => document.getElementById('__nuxt').__vue_app__.config.globalProperties.$router.push(path),url)
    const idle = async () => {
      assert.equal(await p.locator('.nuxt-loading-indicator:visible').count(),0)
      const main = p.locator('main')
      await main.focus()
      assert.equal(await main.evaluate(el=>getComputedStyle(el).outlineStyle),'none')
    }
    await p.goto(origin+'/login')
    await p.waitForFunction(()=>document.getElementById('__nuxt')?.__vue_app__?.config.globalProperties.$router)
    await go('/sources')
    await p.locator('#installed-sources').waitFor()
    authDelay = 970
    await p.locator('.browse-tabs a[href="/extensions"]').tap()
    const indicator = p.locator('.nuxt-loading-indicator')
    await p.waitForFunction(()=>{
      const bar = document.querySelector('.nuxt-loading-indicator')
      return Number(getComputedStyle(bar).opacity) > .15 && bar.getBoundingClientRect().width > 0
    })
    const rect = await indicator.boundingBox()
    assert.equal(rect.y,0)
    assert.equal(rect.height,3)
    await p.getByText('Comic Days',{exact:true}).waitFor()
    await idle()
    assert.ok(!await toggle.isChecked())
    assert.equal(await p.getByText('Adult example',{exact:true}).count(),0)
    await toggle.check()
    await p.locator('[aria-label="Available"] [data-skeleton]').waitFor()
    await idle()
    await p.getByText('Adult example',{exact:true}).waitFor()
    await p.getByText('Hidden entry',{exact:true}).waitFor()
    await button('Search extensions').tap()
    await p.getByRole('searchbox').fill('adult')
    await p.waitForTimeout(220)
    assert.equal(await p.locator('.nuxt-loading-indicator:visible').count(),0)
    await p.getByText('Adult example',{exact:true}).waitFor()
    assert.ok(requests.some(r=>r.adult&&r.q==='adult'))
    const query = go('/extensions?q=adult')
    await p.waitForTimeout(350)
    assert.equal(await p.locator('.nuxt-loading-indicator:visible').count(),0,'same path with a query')
    await query
    authDelay = 5
    await button('Close search').click()
    await p.locator('.browse-tabs a[href="/sources"]').click()
    await button('Source filters').tap()
    assert.ok(await toggle.isChecked())
    await button('Done').click()
    await go('/search')
    await p.locator('.search-form summary').tap()
    const searchToggle = p.getByRole('switch',{name:'Include adult sources'})
    assert.ok(await searchToggle.isChecked())
    await searchToggle.uncheck()
    await go('/extensions')
    await p.getByText('Comic Days',{exact:true}).waitFor()
    assert.ok(!await toggle.isChecked())
    assert.equal(await p.getByText('Adult example',{exact:true}).count(),0)
    assert.equal(await p.evaluate(()=>localStorage.getItem('inkrail:show-adult-content')), 'false')
    for (const width of [320,360,390,402]) {
      await p.setViewportSize({width,height:874})
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth && document.querySelector('.browse-top').scrollWidth<=document.querySelector('.browse-top').clientWidth))
    }
    await p.keyboard.press('Tab')
    assert.ok(await p.evaluate(()=>[...document.querySelectorAll(':focus-visible')].some(el=>getComputedStyle(el).outlineStyle!=='none')))
    assert.deepEqual(errors,[])
  } finally {await browser.close()}
})
