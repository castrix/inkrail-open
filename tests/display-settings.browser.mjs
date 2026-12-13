import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium, webkit } from 'playwright'
import { catalog, summary } from './browse-fixture.mjs'

const host = 'http://127.0.0.1:' + (process.env.INKRAIL_TEST_PORT || 4023)
const tagged = (item) => item.id === 'twkan' ? { ...item, language: 'zh-Hant' } : item
const state = { ...summary, sources: summary.sources.map(tagged), installed: summary.installed.map(tagged) }
const library = (id, name, isPrivate = false) => ({ id, name, isPrivate, _count: {novels: 1} })
const shelves = [library('pub', 'Reading'), library('priv', 'Vault', true)]
const feature = (shelf) => ({
  id: shelf.id, slug: shelf.id, titleOriginal: shelf.name + ' story', mediaType: 'NOVEL',
  contentRating:'ADULT', sourceSite:'demo', author:'A. Writer', libraries:[shelf]
})

for (const engine of [webkit, chromium]) test(engine.name() + ' keeps display preferences separate and recovers a language-filtered TWKAN', async () => {
  const browser = await engine.launch()
  try {
    const context = await browser.newContext({viewport:{width:402,height:874},isMobile:true,hasTouch:true,serviceWorkers:'block'})
    context.setDefaultTimeout(8500)
    const errors = [], edits = []
    context.on('page', page => page.on('pageerror',error => errors.push(error.message)))
    await context.route('**/api/**', async route => {
      const req = route.request(), {pathname, searchParams:q} = new URL(req.url())
      const send = json => route.fulfill({json}).catch(() => {})
      if (req.method() !== 'GET') { edits.push(pathname); return send({}) }
      if (pathname === '/api/jobs/worker-count') return send(0)
      if (pathname === '/api/browser/sessions') return send({sources:[]})
      if (pathname === '/api/browse') return send(state)
      if (pathname === '/api/browse/catalog') return send({...catalog,languages:[...catalog.languages, 'zh-Hans','zh-TW']})
      if (pathname === '/api/sources') return send(state.sources)
      if (pathname.endsWith('/browse')) return send({results:[]})
      if (pathname === '/api/libraries/recycle-bin') return send([])
      if (q.has('adultLibrary') || q.has('adultPrivateLibrary')) errors.push('Display preference in URL')
      // WebKit attaches the Cookie header after the route interception hook.
      const cookies = new Map((await context.cookies(req.url())).map(c => [c.name,c.value]))
      const visible = () => cookies.get('inkrail-adult-library') !== 'false'
      if (pathname === '/api/libraries') return send(shelves.map(s=>({...s,visibleCount:Number(visible(s))})))
      if (pathname === '/api/library') {
        const shelf = shelves.find(s => s.id === q.get('libraryId'))
        const all = shelves.filter(s => visible(s) && cookies.get('inkrail-all-adult') === 'true' &&
          (!s.isPrivate || cookies.get('inkrail-all-private') === 'true')).map(feature)
        const items = shelf ? (visible(shelf) ? [feature(shelf)] : []) : all
        return send({total:items.length, items, hasMore:false, allCount:all.length})
      }
      if (pathname === '/api/search') return send({
        sources:[],errors:[],local:shelves.filter(s=>visible(s)&&(!s.isPrivate||q.get('includePrivate')==='1')).map(feature)
      })
      return send({})
    })
    const open = async p => {
      await p.goto(host+'/login')
      await p.waitForFunction(()=>document.getElementById('__nuxt')?.__vue_app__?.config.globalProperties.$router)
    }
    const go = (p, path) => p.evaluate(path=>document.getElementById('__nuxt').__vue_app__.config.globalProperties.$router.push(path), path)
    const p = await context.newPage()
    const button = name => p.getByRole('button',{name,exact:true})
    const toggle = name => p.getByRole('switch',{name,exact:true})
    const source = toggle('Show adult sources and extensions')
    const regular = toggle('Show adult titles in all libraries')
    const privateTabs = toggle('Show private library tabs')
    const twkan = p.locator('a.browse-main[href="/sources/twkan"]').first()
    await open(p)
    await p.evaluate(()=>{
      localStorage.setItem('inkrail:show-adult-content','true')
      localStorage.setItem('inkrail:browse-options',JSON.stringify({languages:['en','zh-Hans','id','all'],pinned:['twkan']}))
    })
    await go(p, '/settings')
    await source.waitFor()
    assert.ok(await source.isChecked())
    assert.ok(await regular.isChecked() && await privateTabs.isChecked())
    for(const width of [320,375,402]) {
      await p.setViewportSize({width,height:874})
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth &&
        [...document.querySelectorAll('#display label')].every(el=>el.clientHeight>=44)))
    }
    await source.uncheck()
    await privateTabs.uncheck()
    await go(p,'/sources')
    await twkan.waitFor()
    assert.equal(await p.getByText('Hidden entry',{exact:true}).count(),0)
    await button('Languages').tap()
    await toggle('Chinese').waitFor({state:'attached'})
    assert.ok(await toggle('Chinese').isChecked())
    assert.equal(await p.getByRole('switch',{name:/Chinese/i}).count(),1)
    await p.getByLabel('Find language').fill('traditional')
    assert.ok(await toggle('Chinese').isVisible())
    await toggle('Chinese').uncheck()
    await button('Apply').tap()
    await button('Show TWKAN').waitFor()
    assert.equal(await twkan.count(),0)
    await button('Show TWKAN').tap()
    await twkan.waitFor()
    assert.deepEqual((await p.evaluate(()=>JSON.parse(localStorage.getItem('inkrail:browse-options')).languages)).sort(), ['all','en','id','zh'])
    await button('Source filters').tap()
    await button('Manga').tap()
    await button('Done').tap()
    await button('Review').tap()
    await button('Show TWKAN').tap()
    await twkan.waitFor()
    assert.equal(await p.getByText('Hidden entry',{exact:true}).count(),0)
    await go(p,'/extensions')
    assert.ok(!await toggle('Show adult sources').isChecked())
    await toggle('Show adult sources').check()
    await go(p,'/settings')
    assert.ok(await source.isChecked())
    assert.ok(await regular.isChecked())
    assert.ok(!await privateTabs.isChecked())
    await source.uncheck()
    const q = await context.newPage()
    // Interception happens after Vue has flushed every watcher. Take a
    // snapshot when the browser actually starts the request to catch a
    // partial cookie reset even in a mocked library.
    await q.addInitScript(() => {
      const send = window.fetch
      window.allRequests = []
      window.fetch = function (input, init) {
        const url = new URL(input instanceof Request ? input.url : input, location.href)
        if (url.pathname === '/api/library' && !url.searchParams.has('libraryId')) {
          window.allRequests.push(document.cookie.split('; ').filter(s => s.startsWith('inkrail-all-')).sort())
        }
        return send.call(window, input, init)
      }
    })
    await open(q)
    await go(q,'/library')
    const title = name=>q.getByText(name+' story',{exact:true})
    const tab = name=>q.locator('.library-shelf-strip button').filter({hasText:name})
    const check = q.getByRole('button',{name:'Check filters'})
    const adultInAll = q.getByRole('switch',{name:'Include adult titles in All'})
    const privateInAll = q.getByRole('switch',{name:'Include private libraries in All'})
    const neutralEmpty = async () => {
      await q.getByText('Filters may be hiding some titles.',{exact:true}).waitFor()
      assert.doesNotMatch(await q.locator('.empty-shelf').innerText(), /adult|18\+|private/i)
      assert.equal(await q.locator('.collection-page > [role="status"], .collection-page > div > span[role="status"]').count(),0)
    }
    await check.waitFor()
    assert.equal(await tab('Vault').count(),0)
    await neutralEmpty()
    await q.locator('.shelf-search-art').waitFor()
    await check.tap()
    const note = q.locator('#all-display-note')
    const settingsLink = note.getByRole('link',{name:'Display settings'})
    assert.equal(await settingsLink.getAttribute('href'),'/settings#display')
    assert.equal(await note.innerText(),'Adult titles also follow Display settings.')
    assert.ok(!await adultInAll.isChecked() && !await privateInAll.isChecked())
    await adultInAll.check()
    await q.getByRole('button',{name:'Show 1 title',exact:true}).tap()
    await title('Reading').waitFor()
    await regular.uncheck()
    await title('Reading').waitFor({state:'detached'})
    await check.waitFor()
    await neutralEmpty()
    assert.equal(await tab('Vault').count(),0)
    await q.getByRole('button',{name:'Switch library'}).tap()
    await q.locator('.pick-shelf').filter({hasText:'Vault'}).tap()
    await q.getByRole('button',{name:'Library options'}).tap()
    assert.equal(await adultInAll.count(),0)
    assert.equal(await privateInAll.count(),0)
    assert.equal(await note.count(),0)
    await q.getByRole('button',{name:'Close dialog'}).tap()
    await q.getByText('No visible titles').waitFor()
    await neutralEmpty()
    assert.equal(await tab('Vault').count(),0)
    await q.getByRole('button',{name:'Switch library'}).tap()
    await q.getByRole('button',{name:'Delete library Vault'}).tap()
    await q.getByText(/hidden by your display settings/).waitFor()
    assert.deepEqual(edits,[])
    await q.keyboard.press('Escape')
    await privateTabs.check()
    await tab('Vault').waitFor()
    assert.match(await tab('Vault').innerText(),/0/)
    await regular.check()
    await title('Vault').waitFor()
    assert.match(await tab('Vault').innerText(),/1/)
    await privateTabs.uncheck()
    await tab('Vault').waitFor({state:'detached'})
    await title('Reading').waitFor()
    await regular.uncheck()
    await check.waitFor()
    assert.equal(await title('Vault').count(),0)
    await tab('All').tap()
    assert.ok(await adultInAll.isChecked())
    assert.equal(await note.innerText(),'Adult titles are hidden by Display settings.')
    await privateInAll.check()
    assert.equal(await note.innerText(),'Adult titles are hidden by Display settings.')
    await regular.check()
    await q.getByRole('button',{name:'Show 2 titles',exact:true}).tap()
    await title('Vault').waitFor()
    assert.deepEqual(await q.evaluate(() => window.allRequests.at(-1)), ['inkrail-all-adult=true','inkrail-all-private=true'])
    await q.getByRole('button',{name:'Clear filters',exact:true}).tap()
    await check.waitFor()
    assert.deepEqual(await q.evaluate(() => window.allRequests.at(-1)), ['inkrail-all-adult=false','inkrail-all-private=false'])
    await check.tap()
    assert.ok(!await adultInAll.isChecked() && !await privateInAll.isChecked())
    await settingsLink.tap()
    await q.locator('#display-heading').waitFor()
    assert.equal(new URL(q.url()).hash,'#display')
    await go(p,'/search?q=story&adult=1')
    await p.locator('.search-form summary').tap()
    assert.ok(!await toggle('Include adult sources').isChecked())
    await toggle('Include private libraries').check()
    await p.getByText('Vault story',{exact:true}).waitFor()
    await p.getByText('Reading story',{exact:true}).waitFor()
    assert.equal(await p.evaluate(()=>localStorage.getItem('inkrail:show-adult-content')),'false')
    assert.deepEqual(errors,[])
  } finally { await browser.close() }
})
