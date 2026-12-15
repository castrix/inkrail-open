import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium, webkit } from 'playwright'
import { fixture } from './fixtures/gallery-server.mjs'

const grid = '#gallery-page-previews'
const target = '/sources/ehentai/books/sample'

async function visible(page) {
  return page.evaluate(sel => {
    const main = document.querySelector('main').getBoundingClientRect()
    const toolbar = document.querySelector('.gallery-jump').getBoundingClientRect()
    return [...document.querySelectorAll(sel+' article a')].flatMap(a=>{
      const r = a.getBoundingClientRect()
      return r.top < Math.min(innerHeight,main.bottom) && r.bottom > Math.max(0,main.top,toolbar.bottom)
        ? [Number(new URL(a.href).searchParams.get('page'))] : []
    })
  }, grid)
}

async function open(page,host,path=target) {
  await page.goto(host.origin+'/login')
  await page.waitForFunction(()=>document.getElementById('__nuxt')?.__vue_app__?.config.globalProperties.$router)
  await page.evaluate(to=>document.getElementById('__nuxt').__vue_app__.config.globalProperties.$router.push(to),path)
  await page.locator(grid).waitFor()
}

async function waitForRequests(page, ready) {
  for(let i=0; i<80 && !ready(); i++) await page.waitForTimeout(25)
  assert.ok(ready(), 'Expected preview requests to reach the HTTP server')
}

async function rendered(page, ids) {
  await page.waitForFunction(indices=>indices.every(n=>document.querySelector('#gallery-page-previews article[data-index="'+(n-1)+'"] img')?.naturalWidth>0),ids)
}

for (const engine of [webkit,chromium]) test(engine.name()+' requests only visible gallery thumbnails',async()=>{
  const host=await fixture()
  const browser=await engine.launch()
  try {
    const page=await browser.newPage({viewport:{width:402,height:874},isMobile:true,hasTouch:true,serviceWorkers:'block'})
    page.setDefaultTimeout(10000)
    await open(page,host)
    const first=await visible(page)
    assert.ok(first.length>0 && first.length<21)
    await rendered(page,first)
    await page.waitForTimeout(180)
    console.log(engine.name(),'visible:',first.length,'requested:',host.started.length,'streams:',host.state.batches.length)
    assert.deepEqual(host.state.batches,[first])
    assert.deepEqual([...host.started].sort((a,b)=>a-b),first)
    assert.equal(await page.locator(grid+' article').count(),21)
    const fullHeight = await page.locator(grid).evaluate(el=>el.getBoundingClientRect().height)
    assert.ok(fullHeight>20000)
    assert.equal(await page.locator(grid+' img').count(),first.length)
    assert.ok(await page.locator(grid+' img').evaluateAll(images=>images.every(i=>i.loading==='lazy' && i.getAttribute('fetchpriority')==='low')))
    const jump = page.getByRole('textbox',{name:'Jump to page',exact:true})
    await jump.fill('351')
    await jump.press('Enter')
    const deep=page.locator(grid+' article[data-index="350"]')
    await deep.waitFor()
    assert.ok(await page.locator(grid+' article').count()<=33)
    assert.ok(Math.abs(await page.locator(grid).evaluate(el=>el.getBoundingClientRect().height)-fullHeight)<1)
    const middle=await visible(page)
    assert.ok(middle.includes(351))
    await rendered(page,middle)
    assert.deepEqual([...host.started].sort((a,b)=>a-b),[...first,...middle])
    assert.match(await deep.locator('a').getAttribute('href'),/page=351&pageId=351/)
    await page.locator('main').evaluate(el=>{el.scrollTop=0})
    await rendered(page,first)
    await page.waitForTimeout(100)
    assert.equal(host.started.length,first.length+middle.length)
    // Three failed frames must leave all healthy previews intact.
    host.state.broken=new Set([199,200,201])
    await jump.fill('200')
    await jump.press('Enter')
    await page.locator(grid+' article[data-index="199"]').waitFor()
    const next=await visible(page)
    await rendered(page,next.filter(n=>!host.state.broken.has(n)))
    await page.waitForFunction(()=>document.querySelectorAll('#gallery-page-previews .cover-monogram').length===3)
    assert.deepEqual([...host.started].sort((a,b)=>a-b),[...first,...next,...middle])
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
  } finally {await browser.close();host.close()}
})

for (const engine of [webkit, chromium]) test(engine.name()+' keeps HTTP requests and navigation responsive while thumbnails are stalled', async()=>{
  const host=await fixture()
  const browser=await engine.launch()
  try {
    const page=await browser.newPage({viewport:{width:402,height:874},isMobile:true,hasTouch:true,serviceWorkers:'block'})
    page.setDefaultTimeout(10000)
    host.state.hold=true
    await open(page,host)
    await page.waitForFunction(()=>document.querySelectorAll('#gallery-page-previews .loading-art').length>=3)
    const first=await visible(page)
    await waitForRequests(page,()=>host.started.length>=first.length)
    assert.deepEqual(host.started,first)
    assert.equal(host.inflight.size,1)
    const probe=()=>page.evaluate(async()=>{
      const start=performance.now()
      const response=await fetch('/api/probe',{signal:AbortSignal.timeout(2000)})
      if (!response.ok) throw new Error('API blocked')
      await response.text()
      return Math.round(performance.now()-start)
    })
    console.log(engine.name(),'API while full viewport stalled',await probe(),'ms')
    // Jump several screens while the initial requests are still open.
    await page.locator('.jump-last').tap()
    await page.locator(grid+' article[data-index="441"]').waitFor()
    const second=await visible(page)
    await waitForRequests(page,()=>host.started.length>=first.length+second.length && host.inflight.size<=Math.ceil(second.length/6))
    const latest=host.started.filter(n=>!first.includes(n))
    console.log(engine.name(),'stalled', {started:host.started, active:host.inflight.size})
    assert.ok(second.includes(442))
    assert.deepEqual(latest.sort((a,b)=>a-b),second.filter(n=>!first.includes(n)))
    assert.ok(host.inflight.size<=Math.ceil(second.length/6))
    await probe()
    const started=Date.now()
    await page.locator('.room-primary a[href="/search"]').tap()
    await page.waitForURL('**/search',{timeout:2500,waitUntil:'commit'})
    console.log(engine.name(),'navigation',Date.now()-started,'ms')
    await waitForRequests(page,()=>host.inflight.size===0)
    assert.equal(host.inflight.size,0)
  } finally {await browser.close();host.close()}
})

for (const engine of [webkit,chromium]) test(engine.name()+' observes saved previews before local images and cloud lookups',async()=>{
  const host=await fixture()
  const browser=await engine.launch()
  try {
    for (const [site, cloud] of [['art',false],['art',true],['archive',true]]) {
      const page=await browser.newPage({viewport:{width:402,height:874},isMobile:true,hasTouch:true,serviceWorkers:'block'})
      page.setDefaultTimeout(10000)
      host.state.site=site
      host.state.cloud=cloud
      host.started.length=0
      await open(page,host,'/manga/sample')
      const first=await visible(page)
      assert.ok(first.length>0 && first.length<21)
      await rendered(page,first)
      await page.waitForTimeout(120)
      // A missing hosted file should only fall back to local for a visible tile.
      assert.deepEqual([...new Set(host.started)].sort((a,b)=>a-b),first)
      assert.equal(host.started.length, first.length*(cloud?2:1))
      await page.close()
    }
  } finally {await browser.close();host.close()}
})

for (const engine of [webkit,chromium]) test(engine.name()+' renders fast images before a delayed first page and handles an older server',async()=>{
  const host=await fixture()
  const browser=await engine.launch()
  try {
    for (const unsupported of [false,true]) {
      host.state.unsupported=unsupported
      host.state.holdFirst=!unsupported
      host.state.hold=unsupported
      host.started.length=0
      host.state.batches.length=0
      const page=await browser.newPage({viewport:{width:402,height:874},isMobile:true,hasTouch:true,serviceWorkers:'block'})
      page.setDefaultTimeout(10000)
      await open(page,host)
      const first=await visible(page)
      if (unsupported) {
        await waitForRequests(page,()=>host.inflight.size>=5)
        assert.equal(host.inflight.size,5)
        assert.ok(await page.evaluate(()=>fetch('/api/probe',{signal:AbortSignal.timeout(2000)}).then(r=>r.ok)))
      } else {
        await rendered(page,first.slice(1))
        assert.equal(await page.locator(grid+' article:first-child img').count(),0)
        assert.equal(host.inflight.size,1)
      }
      host.release()
      await rendered(page,first)
      assert.deepEqual(host.state.batches,[first])
      assert.deepEqual([...host.started].sort((a,b)=>a-b),first)
      await page.close()
    }
  } finally {await browser.close();host.close()}
})

for (const engine of [webkit,chromium]) test(engine.name()+' can start all 21 visible source previews and still serve the API',async()=>{
  const host=await fixture()
  const browser=await engine.launch()
  try {
    const page=await browser.newPage({viewport:{width:402,height:1680},isMobile:true,hasTouch:true,serviceWorkers:'block'})
    page.setDefaultTimeout(10000)
    host.state.hold=true
    await open(page,host)
    const first=await visible(page)
    assert.equal(first.length,21)
    // No preview is released before all positions have reached the HTTP server.
    await waitForRequests(page,()=>host.started.length>=21)
    assert.deepEqual([...host.started].sort((a,b)=>a-b),first)
    assert.equal(host.inflight.size,4)
    const elapsed=await page.evaluate(async()=>{
      const start=performance.now()
      const response=await fetch('/api/probe',{signal:AbortSignal.timeout(2000)})
      if (!response.ok) throw new Error('API blocked')
      await response.text()
      return Math.round(performance.now()-start)
    })
    console.log(engine.name(),'all visible', {previews:host.started.length,requests:host.inflight.size,api:elapsed})
    await page.setViewportSize({width:402,height:874})
    await waitForRequests(page,()=>host.inflight.size===1)
    const stillVisible=await visible(page)
    assert.equal(stillVisible.length,6)
    assert.equal(host.inflight.size,1)
    host.release()
    await rendered(page,stillVisible)
    assert.equal(await page.locator(grid+' img').count(),stillVisible.length)
  } finally {await browser.close();host.close()}
})

for (const engine of [webkit,chromium]) test(engine.name()+' skips intermediate previews when scrubbing and preserves the selected page across widths', async()=>{
  const host=await fixture()
  const browser=await engine.launch()
  try {
    const page=await browser.newPage({viewport:{width:402,height:874},isMobile:true,hasTouch:true,serviceWorkers:'block'})
    page.setDefaultTimeout(10000)
    await open(page,host)
    const first=await visible(page)
    await rendered(page,first)
    const slider=page.getByRole('slider',{name:'Browse pages'})
    const box=await slider.boundingBox()
    const number=page.getByRole('textbox',{name:'Jump to page',exact:true})
    await page.mouse.move(box.x+8,box.y+22)
    await page.mouse.down()
    await page.mouse.move(box.x+box.width*.63,box.y+22,{steps:14})
    await page.waitForTimeout(150)
    const targetPage=Number(await number.inputValue())
    assert.ok(targetPage>240 && targetPage<320)
    assert.deepEqual(host.started,first)
    await page.mouse.up()
    await page.locator(grid+' article[data-index="'+(targetPage-1)+'"].jump-target').waitFor()
    const middle=await visible(page)
    assert.ok(middle.includes(targetPage))
    await rendered(page,middle)
    assert.deepEqual([...host.started].sort((a,b)=>a-b),[...first,...middle])
    for (const size of [{width:874,height:402},{width:1440,height:900},{width:390,height:844}]) {
      await page.setViewportSize(size)
      // WebKit can acknowledge the test viewport before the next layout.
      // Wait for the selected tile to land in the new scroll panel.
      await page.waitForFunction(({width, targetPage})=>{
        const main=document.querySelector('main').getBoundingClientRect()
        const top=document.querySelector('.gallery-jump').getBoundingClientRect().bottom
        const card=document.querySelector('#gallery-page-previews article[data-index="'+(targetPage-1)+'"].jump-target a')?.getBoundingClientRect()
        return innerWidth===width && card && card.top>=top && card.top<Math.min(innerHeight,main.bottom)
      },{width:size.width,targetPage})
      const now=await visible(page)
      assert.ok(now.includes(targetPage),'show selected '+targetPage+' at '+size.width+'px, got '+now)
      assert.equal(await number.inputValue(),String(targetPage))
      await rendered(page,now)
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
    }
    // A direct scrollbar jump must not require a preceding click or mount all cards.
    const prior=host.started.length
    await page.locator('main').evaluate(el=>{el.scrollTop=el.scrollHeight})
    await page.locator(grid+' article[data-index="441"]').waitFor()
    const bottom=await visible(page)
    assert.ok(bottom.includes(442))
    await rendered(page,bottom)
    assert.deepEqual(host.started.slice(prior).sort((a,b)=>a-b),bottom)
    assert.equal(await number.inputValue(),'442')
    assert.ok(await page.locator(grid+' article').count()<40)
  } finally {await browser.close();host.close()}
})
