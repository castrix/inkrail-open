import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium, webkit } from 'playwright'
import { fixture as galleryServer } from './fixtures/gallery-server.mjs'

function fixture(site, size) {
  const pages = Array.from({length:size}, (_,i) => ({
    id:'pg'+i, position:i+1, sourcePageId:'part '+(i+1)+'.jpg', downloadStatus:'COMPLETED'
  }))
  return { id:'book', slug:'illustrations', sourceSite:site, mediaType:'MANGA', sourceLanguage:'en',
    sourceNovelId:'demo', titleOriginal:'A book of illustrations', tags:[], contentRating:'SAFE',
    pages, mangaPages:pages, mangaChapters:[], libraryEntries:[{library:{id:'s',name:'Fiction'}}] }
}

for(const engine of [webkit,chromium]) test(engine.name() + ' keeps gallery and ZIP jumps, keyboard and direct reader links aligned', async () => {
  const browser=await engine.launch()
  const host=await galleryServer()
  try {
    const page=await browser.newPage({viewport:{width:402,height:874},isMobile:true,hasTouch:true,serviceWorkers:'block'})
    page.setDefaultTimeout(10000)
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    const grid=page.locator('#gallery-page-previews')
    const cards=grid.locator('article')
    const controls=page.locator('.gallery-jump')
    const number=controls.locator('input[inputmode=numeric]')
    const open=async (site,size,target)=>{
      host.state.book=fixture(site,size)
      await page.goto(host.origin+'/login')
      await page.waitForFunction(()=>document.getElementById('__nuxt')?.__vue_app__?.config.globalProperties.$router)
      await page.evaluate(to=>document.getElementById('__nuxt').__vue_app__.config.globalProperties.$router.push(to),target)
      await grid.waitFor()
      await page.waitForFunction(()=>document.querySelector('#gallery-page-previews img')?.naturalWidth)
      assert.equal(await cards.count(),Math.min(size,21))
      assert.equal(await controls.count(),size>21?1:0)
      assert.equal(await page.locator('button[aria-expanded][aria-controls="gallery-page-previews"]').count(),0)
    }
    const card=n=>grid.locator('article[data-index="'+(n-1)+'"]')
    for(const [site,path] of [['archive','/manga/illustrations'],['art','/manga/illustrations'],['art','/sources/art/books/demo']]){
      await open(site,442,path)
      const unit=site==='archive'?'file':'page'
      const totalHeight=await grid.evaluate(g=>g.getBoundingClientRect().height)
      assert.equal(await number.getAttribute('aria-label'),'Jump to '+unit)
      await controls.locator('.jump-last').tap()
      await card(442).waitFor()
      assert.equal(await number.inputValue(),'442')
      assert.match(await card(442).locator('a').getAttribute('href'),/page=442&pageId=part%20442\.jpg/)
      assert.ok(await cards.count()<40)
      assert.equal(await card(1).count(),0)
      await number.fill('999')
      await number.press('Enter')
      assert.equal(await number.getAttribute('aria-invalid'),'true')
      await number.fill('351')
      await controls.getByRole('button',{name:'Go to '+unit}).tap()
      await card(351).waitFor()
      assert.equal(await number.inputValue(),'351')
      assert.match(await card(351).locator('a').getAttribute('href'),/page=351&pageId=part%20351\.jpg/)
      assert.ok(Math.abs(await grid.evaluate(g=>g.getBoundingClientRect().height)-totalHeight)<1)
      assert.ok((await card(351).boundingBox()).y>=(await controls.boundingBox()).y+44)
      if(site!=='archive') {
        const label=path.includes('/sources/')?'Download page 351':'Delete download for page 351'
        assert.equal(await card(351).locator('button').getAttribute('aria-label'),label)
      }
      await card(351).locator('a').press('ArrowDown')
      await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Read from page 354')
      await page.keyboard.press('End')
      await card(442).waitFor()
      await controls.locator('.jump-first').tap()
      await card(1).waitFor()
      assert.equal(await number.inputValue(),'1')
      // The jump exposes more rows than the initial view under the title.
      // Wait for every visible tile, including any individual fallback.
      await page.waitForFunction(()=>{
        const main=document.querySelector('main').getBoundingClientRect()
        const top=document.querySelector('.gallery-jump').getBoundingClientRect().bottom
        const shown=[...document.querySelectorAll('#gallery-page-previews article a')].filter(a=>{
          const rect=a.getBoundingClientRect()
          return rect.top<main.bottom && rect.bottom>top
        })
        return shown.length>0 && shown.every(a=>a.querySelector('img')?.naturalWidth)
      })
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    }
    await open('archive',21,'/manga/illustrations')
    await open('art',20,'/manga/illustrations')
    await open('archive',22,'/manga/illustrations')
    await controls.locator('.jump-last').click()
    await card(22).waitFor()
    assert.deepEqual(errors,[])
  } finally { await browser.close(); host.close() }
})
