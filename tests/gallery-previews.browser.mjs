import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium, webkit } from 'playwright'

const origin = 'http://127.0.0.1:' + (process.env.INKRAIL_TEST_PORT || 4024)

function fixture(site, size) {
  const pages = Array.from({length:size}, (_,i) => ({
    id:'pg'+i, position:i+1, sourcePageId:'part '+(i+1)+'.jpg', downloadStatus:'COMPLETED'
  }))
  return { id:'book', slug:'illustrations', sourceSite:site, mediaType:'MANGA', sourceLanguage:'en',
    sourceNovelId:'demo', titleOriginal:'A book of illustrations', tags:[], contentRating:'SAFE',
    pages, mangaPages:pages, mangaChapters:[], libraryEntries:[{library:{id:'s',name:'Fiction'}}] }
}

for(const engine of [webkit,chromium]) test(engine.name() + ' limits ZIP and gallery indexes to seven mobile rows, then expands or collapses', async () => {
  const browser=await engine.launch()
  try {
    const page=await browser.newPage({viewport:{width:402,height:874},isMobile:true,hasTouch:true,serviceWorkers:'block'})
    page.setDefaultTimeout(10000)
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    let title=fixture('archive',38)
    await page.route('**/api/**',async route=>{
      const path=new URL(route.request().url()).pathname
      if(route.request().resourceType()==='image')return route.fulfill({path:'public/dusk-rail.webp',contentType:'image/webp'})
      const json=path.startsWith('/api/manga/') || path.includes('/books/') ? title
        : path==='/api/libraries' ? [{id:'s',name:'Fiction'}]
        : path.endsWith('/worker-count') ? 0
        : path.endsWith('/preference') ? {remembered:false,libraryId:'s'} : {}
      return route.fulfill({json})
    })
    const grid=page.locator('#gallery-page-previews')
    const cards=grid.locator('article')
    const toggle=page.locator('button[aria-controls="gallery-page-previews"]')
    const open=async (site,size,target)=>{
      title=fixture(site,size)
      await page.goto(origin+'/login')
      await page.waitForFunction(()=>document.getElementById('__nuxt')?.__vue_app__?.config.globalProperties.$router)
      await page.evaluate(to=>document.getElementById('__nuxt').__vue_app__.config.globalProperties.$router.push(to),target)
      await grid.waitFor()
      assert.equal(await cards.count(),Math.min(size,21))
      assert.equal(await toggle.count(),size>21?1:0)
      assert.equal(await grid.locator(':scope > [aria-hidden="true"]').count(),size>21?1:0)
      if(size===21 || size>21) {
        const rows=await cards.evaluateAll(nodes=>new Set(nodes.map(n=>Math.round(n.getBoundingClientRect().top))).size)
        assert.equal(rows,7)
      }
    }
    for(const [site,path] of [['archive','/manga/illustrations'],['art','/manga/illustrations'],['art','/sources/art/books/demo']]){
      await open(site,38,path)
      assert.equal(await toggle.getAttribute('aria-expanded'),'false')
      assert.equal((await toggle.innerText()).trim(),site==='archive'?'Show all 38 files':'Show all 38 pages')
      await toggle.tap()
      assert.equal(await cards.count(),38)
      assert.equal(await toggle.getAttribute('aria-expanded'),'true')
      assert.equal(await grid.locator(':scope > [aria-hidden="true"]').count(),0)
      const last=await cards.last().locator('a').getAttribute('href')
      assert.match(last,/page=38&pageId=part%2038\.jpg/)
      await toggle.tap()
      assert.equal(await cards.count(),21)
      assert.equal(await toggle.getAttribute('aria-expanded'),'false')
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    }
    await open('archive',21,'/manga/illustrations')
    await open('art',20,'/manga/illustrations')
    await open('archive',22,'/manga/illustrations')
    assert.deepEqual(errors,[])
  } finally { await browser.close() }
})
