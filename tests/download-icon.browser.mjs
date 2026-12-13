import { test } from 'node:test'
import assert from 'node:assert/strict'
import { webkit, chromium } from 'playwright'

const origin = 'http://127.0.0.1:' + (process.env.INKRAIL_TEST_PORT || 4010)
for (const engine of [webkit, chromium]) test(engine.name() + ' swaps the download and delete icons in one trailing position', async () => {
  const browser = await engine.launch()
  try {
    const p = await browser.newPage({ viewport:{width:402,height:874}, isMobile:true,hasTouch:true,serviceWorkers:'block' })
    p.setDefaultTimeout(8000)
    const library = { id:'shelf', name:'Tachimanga · manga' }
    let saved = 0, membership = false
    const writes = [], errors = []
    p.on('pageerror', e => errors.push(e.message))
    await p.route('**/api/**', async r=>{
      const req = r.request(), path = new URL(req.url()).pathname
      const reply = json => r.fulfill({json}).catch(()=>{})
      if (req.resourceType()==='image') return r.fulfill({path:'public/dusk-rail.webp', contentType:'image/webp'})
      if (req.method() !== 'GET') {
        const data=req.postDataJSON()
        writes.push([req.method(),path,data])
        if (path==='/api/downloads/example') { saved=92; membership=true }
        if (path==='/api/manga/downloads') saved=0
        return reply({queued:92,removed:92,cleanupFailed:0})
      }
      if (path.endsWith('/preference')) return reply({remembered:true,libraryId:library.id,name:library.name})
      if (path.endsWith('/worker-count')) return reply(0)
      if (path.includes('/books/') || path==='/api/manga/night') {
        const pages = Array.from({length:92},(_,i)=>({ id:String(i), position:i+1, sourcePageId:'p'+i, thumbnailUrl:'/dusk-rail.webp', downloadStatus:i < saved?'COMPLETED':'NOT_DOWNLOADED' }))
        return reply({ id:'night',slug:'night',titleOriginal:'The Last Train Home',sourceLanguage:'en',language:'en',sourceSite:'example',
          sourceNovelId:'abc',author:'Haru Mori',mediaType:'MANGA',contentRating:'SAFE',sourceStatus:'Ongoing',category:'Adventure',
          description:'The last train of the night appears at a forgotten station.',tags:['Railways','Adventure','Fantasy'], coverUrl:'/dusk-rail.webp',
          libraryEntries:membership?[{library}]:[],localNovel:membership?{id:'night',slug:'night',libraries:[library]}:null,
          pages:pages.map(page=>({...page,local:membership?page:null})), mangaPages:pages, mangaChapters:[] })
      }
      return reply({})
    })
    await p.goto(origin+'/login')
    await p.waitForFunction(()=>document.getElementById('__nuxt')?.__vue_app__?.config.globalProperties.$router)
    const go = path => p.evaluate(url=>document.getElementById('__nuxt').__vue_app__.config.globalProperties.$router.push(url),path)
    const title = p.locator('[data-title-download] button')
    const pageOne = p.locator('#gallery-page-previews article').first().locator('button')
    const label = name=>p.getByRole('button',{name,exact:true})
    const shot = async tag=>{
      if(process.env.INKRAIL_SHOTS && engine===webkit)await p.screenshot({path:process.env.INKRAIL_SHOTS+'-'+tag+'.png'})
    }
    const measure = async (b, name, color) => {
      await b.waitFor()
      assert.equal(await b.innerText(),'')
      assert.equal(await b.getAttribute('aria-label'),name)
      assert.equal(await b.evaluate(el=>getComputedStyle(el).color),color)
      const r=await b.boundingBox()
      assert.ok(r.width>=44 && r.height>=44)
      return b.evaluate(el=> {
        const rect=el.getBoundingClientRect()
        const row=el.closest('[data-title-download]')?.parentElement || el.parentElement.parentElement
        const area=row.getBoundingClientRect()
        return [Math.round(area.right-rect.right),Math.round(rect.top-area.top),Math.round(rect.x)]
      })
    }
    const mint='rgb(128, 235, 198)',coral='rgb(255, 158, 152)'
    await go('/sources/example/books/abc')
    await label('Add to '+library.name).waitFor()
    assert.equal(await p.locator('.overview .options').count(),0)
    for(const w of [320,375,390,402]) {
      await p.setViewportSize({width:w,height:874})
      assert.equal(await p.evaluate(()=>document.querySelector('main').scrollWidth),w)
      assert.equal((await measure(title,'Download',mint))[0],0)
    }
    assert.equal(await p.locator('.download-count').innerText(),'0 downloaded')
    assert.equal(await p.getByRole('heading', {name:'92 pages', exact:true}).innerText(),'92 pages')
    const spot=await measure(title,'Download',mint)
    const pageSpot=await measure(pageOne,'Download page 1',mint)
    await shot('gallery-ready')
    await title.tap()
    await label('Delete all downloads').waitFor()
    assert.deepEqual(writes,[['POST','/api/downloads/example',{sourceNovelId:'abc',allChapters:false,libraryId:'shelf'}]])
    assert.deepEqual(await measure(title,'Delete all downloads',coral),spot)
    assert.deepEqual(await measure(pageOne,'Delete download for page 1',coral),pageSpot)
    assert.equal(await p.locator('.download-count').innerText(),'92 downloaded')
    await go('/manga/night')
    await p.locator('.overview a[href="/sources/example/books/abc"]').waitFor()
    await shot('gallery-complete')
    assert.deepEqual(await measure(title,'Delete all downloads',coral),spot)
    await title.tap()
    await label('Delete downloads').tap()
    await label('Download').waitFor()
    assert.deepEqual(writes.at(-1),['DELETE','/api/manga/downloads',{novelId:'night',all:true}])
    assert.deepEqual(await measure(title,'Download',mint),spot)
    assert.equal(await p.locator('.download-count').innerText(),'0 downloaded')
    saved=7
    await go('/sources/example/books/abc')
    await label('Delete all downloads').waitFor()
    assert.equal(await p.locator('.download-count').innerText(),'7 downloaded')
    assert.deepEqual(await measure(label('Download'),'Download',mint),spot)
    assert.deepEqual(await measure(pageOne,'Delete download for page 1',coral),pageSpot)
    await shot('gallery-partial')
    for(const width of [320,375,390,402]){
      await p.setViewportSize({width,height:874})
      const area=await p.locator('.download-count').evaluate(el=>{
        const count=el.getBoundingClientRect()
        const group=el.parentElement.getBoundingClientRect()
        const heading=el.parentElement.previousElementSibling.getBoundingClientRect()
        return {right:group.right,overlap:heading.right-count.left,scroll:document.querySelector('main').scrollWidth}
      })
      assert.ok(area.right<=width && area.overlap<=0 && area.scroll===width, JSON.stringify({width,...area}))
    }
    assert.deepEqual(errors,[])
  }finally{await browser.close()}
})
