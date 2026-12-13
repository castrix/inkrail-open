// Run against an isolated Inkrail build. Fixtures never contact third-party sources.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { webkit, chromium } from 'playwright'

const origin = 'http://127.0.0.1:' + (process.env.INKRAIL_TEST_PORT || 4024)
const fields = [
  { key:'sort', label:'Sort by', type:'select', default:'popular', options:['popular','latest'], browseOnly:true },
  { key:'genre', label:'Genre', type:'select', options:['all','Fantasy','Mystery'] },
  { key:'status', label:'Publication status', type:'select', options:['all','completed','ongoing'] },
  { key:'tag', label:'Tag', type:'text' }
]
const sources = ['novels','manga'].map((id,i) => ({
  id, name:i ? 'Ink panels' : 'Paper Garden', version:'1.0.0', icon:i ? 'IP' : 'PG', language:'en',
  mediaType:i ? 'MANGA' : 'NOVEL', capabilities:['search','browse','resolve'], repoBadge:'Inkrail', filters:fields
}))
for (const engine of [webkit, chromium]) test(engine.name() + ' shares the manga catalog with novels, keeping per-source presentation and search state', async () => {
  const browser = await engine.launch()
  try {
    const p = await browser.newPage({viewport:{width:402,height:874},isMobile:true,hasTouch:true,serviceWorkers:'block'})
    const errors = [], requests = []
    p.setDefaultTimeout(8500)
    p.on('pageerror',e=>errors.push(e.message))
    let release
    const gate = new Promise(resolve=>{ release = resolve })
    await p.route('**/api/**', async route => {
      const url = new URL(route.request().url())
      const reply = json=>route.fulfill({json})
      if (url.pathname === '/api/jobs/worker-count') return reply(0)
      if (url.pathname === '/api/sources') return reply(sources)
      if (url.pathname.includes('/cover/')) return route.fulfill({path:'public/dusk-rail.webp',contentType:'image/webp'})
      if (!url.pathname.endsWith('/browse')) return route.continue()
      const q = Object.fromEntries(url.searchParams)
      requests.push(q)
      await gate
      const page = Number(q.page)
      const results = Array.from({length:24},(_,i)=>({
        sourceNovelId:String(page*24+i), titleOriginal:(q.query || q.genre || 'Book')+' · page '+page+' · '+(i+1),
        category:q.genre || 'Fantasy', sourceStatus:'Completed', author:'Haru Mori', chapterCount:256,
        coverUrl:'/cover', tags:['Discovery','Friendship'], localStatus:i===0 ? 'Bookmarked' : i===1 ? 'Downloaded' : null
      }))
      return reply({results:q.query==='empty'?[]:results,hasNext:page<2 && q.query!=='empty'})
    })
    await p.goto(origin+'/login')
    await p.waitForFunction(()=>!!document.getElementById('__nuxt')?.__vue_app__?.config.globalProperties.$router)
    const go = path=>p.evaluate(path=>document.getElementById('__nuxt').__vue_app__.config.globalProperties.$router.push(path),path)
    const button = name=>p.getByRole('button',{name,exact:true})
    const heading = name=>p.getByRole('heading',{name,exact:true})
    const search = p.getByLabel('Search this source')
    const card = p.locator('.source-manga-card')
    const row = p.locator('.source-list-row')
    const checkWidth = async () => {
      assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth <= innerWidth + 1),true)
      assert.equal(await p.locator('.catalog-tools').evaluate(e=>e.scrollWidth <= e.clientWidth+1),true)
    }
    await go('/sources/novels')
    const skeleton = p.locator('[data-skeleton="books"]').first()
    await button('List view').waitFor()
    const top = (await skeleton.boundingBox()).y
    release()
    await heading('all · page 1 · 1').waitFor()
    assert.ok(Math.abs(top-(await card.first().boundingBox()).y)<2)
    assert.equal(await card.count(),24)
    assert.match(await card.first().innerText(),/256 ch\./i)
    assert.match(await card.first().innerText(),/Bookmarked/i)
    assert.match(await card.nth(1).innerText(),/Downloaded/i)
    assert.equal(await card.first().locator('a').getAttribute('href'),'/sources/novels/books/24')
    await checkWidth()
    await button('Pages').tap()
    await button('Next').tap()
    await heading('all · page 2 · 1').waitFor()
    await button('Previous').tap()
    await heading('all · page 1 · 1').waitFor()
    assert.equal(requests.length,2)
    await button('List view').tap()
    await row.first().waitFor()
    assert.equal(await row.count(),24)
    await button('Filters').tap()
    const form = p.getByRole('dialog',{name:'Filters'})
    await form.getByLabel('Genre').selectOption('Fantasy')
    await form.getByLabel('Publication status').selectOption('completed')
    await form.getByLabel('Tag').fill('Magic')
    await p.waitForTimeout(400)
    assert.equal(requests.length,2)
    await button('Apply filters').tap()
    await heading('Fantasy · page 1 · 1').waitFor()
    assert.equal(requests.length,3)
    assert.deepEqual(requests.at(-1),{page:'1',query:'',sort:'popular',genre:'Fantasy',tag:'Magic',status:'completed'})
    await button('Clear tag filter').tap()
    await p.waitForFunction(()=>!document.querySelector('.catalog [data-skeleton]'))
    await search.fill('orchard')
    await heading('orchard · page 1 · 1').waitFor()
    assert.equal(requests.at(-1).sort,undefined)
    assert.equal(requests.at(-1).tag,'')
    await button('Filters').tap()
    assert.equal(await form.getByLabel('Sort by').count(),0)
    await form.getByLabel('Genre').selectOption('Mystery')
    await button('Close filters').tap()
    await button('Clear genre filter').waitFor()
    await go('/sources/manga')
    await card.first().waitFor()
    await heading('all · page 1 · 1').waitFor()
    assert.equal(await search.inputValue(),'')
    await go('/sources/novels')
    await heading('orchard · page 1 · 1').waitFor()
    await row.first().waitFor()
    await button('Filters').tap()
    assert.equal(await form.getByLabel('Genre').inputValue(),'Fantasy')
    await button('Clear search and filters').tap()
    await heading('all · page 1 · 1').waitFor()
    assert.equal(await search.inputValue(),'')
    await p.setViewportSize({width:320,height:690})
    await checkWidth()
    await button('Infinite').tap()
    await p.locator('.catalog-list').last().evaluate(el=>el.lastElementChild.scrollIntoView({block:'end'}))
    await heading('all · page 2 · 1').waitFor()
    assert.equal(await row.count(),48)
    await search.fill('empty')
    await heading('No matching titles').waitFor()
    assert.equal(await row.count(),0)
    assert.deepEqual(errors,[])
  } finally { await browser.close() }
})
