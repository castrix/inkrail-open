import assert from 'node:assert/strict'
import { join } from 'node:path'
import { chromium, webkit } from 'playwright'
import { launchReelServer } from './fixtures/reel-server.mjs'

const tags = ['Travel', 'Summer', 'Coastal Walks', 'View from the train', 'Forest', 'Evening', 'Ocean View',
  'An unusually long tag ' + 'with no line breaks '.repeat(4).trim(), 'Daylight', 'Last stop']
const server = await launchReelServer(process.argv[2] || '.output',{tags})
const { origin, headers } = server

async function check(engine) {
  const browser = await engine.launch()
  const page = await browser.newPage({ viewport: { width: 392, height: 853 }, isMobile: true, hasTouch: true })
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.context().addCookies([{ name: 'inkrail_session', value: headers.cookie.split('=')[1], url: origin }])
  await page.addInitScript(() => localStorage.setItem('inkrail:show-adult-content','true'))
  const button = name => page.getByRole('button',{name,exact:true})
  const dialog = page.getByRole('dialog')
  const results = dialog.locator('.results')
  const field = page.getByRole('searchbox')
  const related = dialog.locator('.related')
  const shot = async name => {
    if (process.env.REEL_SHOTS) await page.screenshot({path:join(process.env.REEL_SHOTS,engine.name()+'-search-'+name+'.png'),animations:'disabled'})
  }
  // Emulate an overlay keyboard independently of CSS viewport height, including
  // WebKit's viewport pan. A normal page resize alone would not reproduce this bug.
  const viewport = async (height, top=0, event='resize') => {
    await page.evaluate(({height,top,event})=>{
      const vv = window.visualViewport
      Object.defineProperties(vv, {height:{configurable:true,value:height}, offsetTop:{configurable:true,value:top}})
      vv.dispatchEvent(new Event(event))
    },{height,top,event})
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
  }
  const checkBounds = async (height,top=0) => {
    const data = await dialog.evaluate(el=>{
      const box = node => {
        const {left,right,top,bottom,width,height}=node.getBoundingClientRect()
        return {left,right,top,bottom,width,height}
      }
      const bounds = ['.searchbox','.choices','.results','.dialog-heading button'].map(s=>box(el.querySelector(s)))
      return {panel:box(el),bounds,overflow:el.scrollWidth-el.clientWidth}
    })
    assert.ok(data.panel.top>=top-1 && data.panel.bottom<=top+height+1,JSON.stringify(data))
    assert.ok(data.overflow<=1,JSON.stringify(data))
    for (const rect of data.bounds) {
      assert.ok(rect.left>=data.panel.left-1 && rect.right<=data.panel.right+1 && rect.top>=top-1 && rect.bottom<=top+height+1,JSON.stringify(data))
    }
    assert.ok(data.bounds[2].height>=99,JSON.stringify(data.bounds))
    assert.ok(data.bounds[1].height<=35,JSON.stringify(data.bounds[1]))
  }
  const checkStrip = async strip => {
    const metrics = await strip.evaluate(el=>{
      const buttons = Array.from(el.querySelectorAll('button'))
      const boxes = buttons.map(b=>b.getBoundingClientRect())
      const fits = buttons.every((b,i)=>{
        const r = document.createRange()
        r.selectNodeContents(b)
        const text=r.getBoundingClientRect()
        // Check actual contents. The invisible touch target extends beyond the chip.
        return text.left>=boxes[i].left && text.right<=boxes[i].right && text.top>=boxes[i].top-1 && text.bottom<=boxes[i].bottom+1
          && (!i || boxes[i].left>=boxes[i-1].right && Math.abs(boxes[i].top-boxes[0].top)<1)
      })
      return {fits,count:buttons.length,max:el.scrollWidth-el.clientWidth}
    })
    assert.ok(metrics.fits && metrics.max>50,JSON.stringify(metrics))
    await strip.evaluate(el=>{el.scrollLeft=el.scrollWidth})
    assert.ok(await strip.evaluate(el=>el.lastElementChild.getBoundingClientRect().right<=el.getBoundingClientRect().right+1))
    await strip.evaluate(el=>{el.scrollLeft=0})
  }
  try {
    await page.goto(origin+'/sources/reeldemo/explore',{waitUntil:'domcontentloaded'})
    await page.locator('.tile').first().waitFor()
    await button('Search Reel Studio').tap()
    await button('Combine Garden1').waitFor()
    await related.waitFor()
    await dialog.evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)))
    assert.ok(await field.evaluate(el=>document.activeElement===el))
    await viewport(502)
    await shot('keyboard')
    await checkBounds(502)
    await checkStrip(related)
    await related.locator('button').first().click({button:'right'})
    const menu=page.locator('dialog.tag-menu')
    await menu.waitFor()
    const position=await menu.boundingBox()
    assert.ok(position.x>=0 && position.x+position.width<=392 && position.y>=0 && position.y+position.height<=502)
    await shot('menu')
    await page.keyboard.press('Escape')
    await menu.waitFor({state:'hidden'})
    await checkBounds(502)
    if (engine===chromium) {
      const cdp=await page.context().newCDPSession(page)
      const b=await related.boundingBox()
      const send=(type,x)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:x?[{x,y:b.y+b.height/2,id:1}]:[]})
      await send('touchStart',325)
      for(let x=300;x>=75;x-=25) await send('touchMove',x)
      await send('touchEnd')
      await page.waitForFunction(()=>document.querySelector('.related').scrollLeft>60)
      assert.equal(await dialog.locator('.picked').count(),0)
    }
    await field.fill('Trail')
    await button('Combine Trail24').waitFor()
    await viewport(438,60)
    await checkBounds(438,60)
    await shot('typing')
    await viewport(438,83,'scroll')
    await checkBounds(438,83)
    const start=await field.boundingBox()
    await results.evaluate(el=>{el.scrollTop=el.scrollHeight})
    const last=await button('Combine Trail24').boundingBox()
    assert.ok(last.y+last.height<=521 && last.y>start.y)
    assert.deepEqual(await field.boundingBox(),start)
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
    await button('Combine Trail24').click()
    await button('Combine Garden1').waitFor()
    for(let i=1;i<=5;i++) await button('Combine Garden'+i).click()
    const selected=dialog.locator('.picked .tag-strip')
    assert.ok(await selected.evaluate(el=>el.lastElementChild.getBoundingClientRect().right<=el.getBoundingClientRect().right+1))
    await checkStrip(selected)
    await checkBounds(438,83)
    await shot('selected')
    const run=await button('Show clips').boundingBox()
    assert.ok(run.x+run.width<=392 && run.y+run.height<=521)
    await viewport(360,32)
    await checkBounds(360,32)
    await shot('compact')
    await viewport(853)
    await checkBounds(853)
    await shot('restored')
    await button('Show clips').click()
    await page.waitForURL(url=>url.searchParams.get('q')==='Trail24,Garden1,Garden2,Garden3,Garden4,Garden5')
    await button('Search Reel Studio').click()
    await button('Remove Garden1').waitFor()
    await page.setViewportSize({width:844,height:390})
    await viewport(216)
    await shot('landscape')
    await dialog.locator('.discover').evaluate(el=>{el.scrollTop=el.scrollHeight})
    const end=await button('Combine Garden24').boundingBox()
    assert.ok(end.y+end.height<=217 && end.y>45,JSON.stringify(end))
    await button('Close dialog').click()
    await page.setViewportSize({width:392,height:853})
    await viewport(853)
    await button('Filter clips').click()
    assert.equal(await dialog.locator('.results').count(),0)
    await shot('filters')
    assert.ok(await dialog.locator('.choices button').evaluateAll(nodes=>nodes.length>8 && nodes.every(node=>node.offsetHeight<=30)))
    assert.deepEqual(errors,[])
    console.log(engine.name(),'keyboard opening, pan, search, scrolling, long tags, selection, submit, restore and landscape passed')
  } catch(error) {
    await shot('error')
    throw error
  } finally {await browser.close()}
}
try {for(const engine of [chromium,webkit]) await check(engine)}
finally {await server.close()}
