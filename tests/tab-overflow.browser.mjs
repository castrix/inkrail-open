// Built app, synthetic shelves and queue state. No worker or library writes.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { webkit, chromium } from 'playwright'

const origin = 'http://127.0.0.1:' + (process.env.INKRAIL_TEST_PORT || 4023)
const shelves = ['Default','History','New','Crime novels','Serials','Manga','Classic','Art books',
  'Graphic novels','Out on loan','Science fiction','To read','Trade paperbacks','Fantasy','Comics']
  .map((name,i) => ({ id:'shelf-' + i, name, _count:{novels:0} }))
const idle = {translation:0, novel:0, manga:0, torrent:0, image:0}
const defaults = {...idle, archive:1, novel:1, translation:2, torrent:1, manga:2}
const snapshot = {
  enabled:Object.keys(defaults), managed:true, defaults, desired:defaults, dynamic:['novel','manga','torrent','archive'],
  live:defaults, target:defaults, starting:idle, draining:idle, warning:'',
  budget:{cpuPercent:15, threads:16, freeMiB:7200, totalMiB:16384, estimated:9, limit:16, reservedMiB:2048, perWorkerMiB:512, memorySlots:9}
}

for (const engine of [webkit, chromium]) test(engine.name() + ' counts half-visible tabs on either side and prioritizes live work', async () => {
  const browser = await engine.launch()
  try {
    const p = await browser.newPage({ viewport:{width:402,height:874}, isMobile:true, hasTouch:true, serviceWorkers:'block' })
    p.setDefaultTimeout(8000)
    const errors = []
    let busy = {...idle, novel:1, torrent:3, image:2}
    p.on('pageerror', e => errors.push(e.message))
    await p.route('**/api/**', async route => {
      const url = new URL(route.request().url())
      const send = json => route.fulfill({json}).catch(()=>{})
      switch (url.pathname) {
        case '/api/libraries': return send(shelves)
        case '/api/library': return send({total:0, allCount:0, items:[], hasMore:false})
        case '/api/features': return send({translation:true})
        case '/api/jobs/worker-count': return send(0)
        case '/api/jobs/workers': return send({...snapshot, busy:{...busy,archive:0}})
        case '/api/jobs/active': return send({counts:busy,items:[],queued:100,blocked:35})
        case '/api/jobs': return send({
          category:url.searchParams.get('category'), items:[], counts:{...busy, translation:47, manga:115},
          queueTotal:0, history:{page:1,pageCount:1,total:0,pageSize:5}, hasMore:false, attention:0, resumable:0
        })
        default: return send({})
      }
    })
    await p.goto(origin + '/login')
    await p.waitForFunction(() => document.querySelector('#__nuxt')?.__vue_app__?.config.globalProperties.$router)
    const go = path => p.evaluate(url=>document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$router.push(url),path)
    await go('/library')
    await p.locator('.library-shelf-strip button').nth(shelves.length).waitFor()
    await p.evaluate(() => document.fonts.ready)
    const strip = p.locator('.tab-track')
    const scrollTo = async x => {
      await strip.evaluate(async (el,x) => {
        el.scrollLeft = x
        await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))
      },x)
      // During a digit roll both values are mounted. Wait for the outgoing
      // digit to leave instead of assuming a fixed browser frame rate.
      await p.waitForFunction(()=>!document.querySelector('.tab-edge.edge-enter-active, .tab-edge.edge-leave-active, .tab-edge [class*="-enter-active"], .tab-edge [class*="-leave-active"]'))
    }
    const check = async () => {
      const { expected, actual, shadows } = await strip.evaluate(el => {
        const left = el.getBoundingClientRect().left + el.clientLeft
        const midpoints = [...el.children].map(node=>{
          const box = node.getBoundingClientRect()
          return (box.left + box.right) / 2 - left
        })
        const edges = ['left','right'].map(side=>el.parentElement.querySelector('.tab-edge.' + side))
        return {
          expected:[midpoints.filter(x=>x<0).length, midpoints.filter(x=>x>el.clientWidth).length],
          actual:edges.map(edge=>Number(edge?.querySelector('.edge-digits b')?.innerText || 0)),
          shadows:edges.map(edge=>!!edge && getComputedStyle(edge,'::before').backgroundImage !== 'none')
        }
      })
      assert.deepEqual(actual, expected)
      assert.deepEqual(shadows, expected.map(Boolean), 'no edge glow without a count')
      return {actual,shadows}
    }
    await scrollTo(0)
    const start = await check()
    assert.deepEqual(start.shadows,[false,true])
    assert.ok(start.actual[1] >= 10)
    const digits = p.locator('.tab-edge.right .edge-digits')
    const twoDigits = await digits.boundingBox()
    const visual = await digits.evaluate(node => {
      const target = node.closest('button'), arrow = target.querySelector('.edge-chevron')
      const style = element => getComputedStyle(element)
      const path = arrow.querySelector('path')
      const [nudge] = path.getAnimations()
      nudge.pause()
      nudge.currentTime = 0
      const { x, y, width, height } = path.getBoundingClientRect()
      const number = node.getBoundingClientRect()
      const dx = x + width / 2 - (number.x + number.width / 2)
      const dy = y + height / 2 - (number.y + number.height / 2)
      nudge.currentTime = Number(nudge.effect.getTiming().duration) * .73
      const movement = path.getBoundingClientRect().x - x
      nudge.play()
      return {
        movement, dx, dy, restingColor:style(node).color,
        background:style(target).backgroundColor, digits:style(node).backgroundColor,
        shadow:style(target).boxShadow, arrows:arrow.getAnimations({subtree:true}).length,
        layered:!!(arrow.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING),
        fade:getComputedStyle(target.parentElement, '::before').backgroundImage
      }
    })
    assert.equal(visual.background,'rgba(0, 0, 0, 0)')
    assert.equal(visual.digits,'rgba(0, 0, 0, 0)')
    assert.equal(visual.shadow,'none')
    assert.equal(visual.arrows,1)
    assert.ok(visual.movement > 1 && visual.movement <= 2.1, 'right chevron nudges slightly outward')
    assert.ok(Math.abs(402 - twoDigits.x - twoDigits.width/2 - 18) < 1, 'centered near the edge')
    assert.ok(visual.layered)
    assert.ok(Math.abs(visual.dx) < .1 && Math.abs(visual.dy) < .1, 'chevron centered directly behind the digits')
    assert.match(visual.fade,/radial-gradient/)
    const { max, first, last } = await strip.evaluate(el => {
      const a = el.firstElementChild.getBoundingClientRect(), b = el.lastElementChild.getBoundingClientRect()
      const left = el.getBoundingClientRect().left + el.clientLeft
      window.rolls = []
      document.addEventListener('animationstart', e => {
        if (e.target.matches('.edge-digits b') && e.animationName.includes('roll-in')) {
          window.rolls.push({classes:e.target.className, color:getComputedStyle(e.target).color})
        }
      })
      return {max:el.scrollWidth-el.clientWidth,first:a.left+a.width/2-left,last:b.left+b.width/2-left-el.clientWidth}
    })
    // Reproduce a slight swipe on the All tab, then stop just inside both
    // half-visible boundaries. No leftover gradient or invisible tap target.
    await scrollTo(3)
    assert.deepEqual((await check()).shadows,[false,true])
    await scrollTo(first - 2)
    assert.equal((await check()).actual[0], 0)
    assert.equal(await p.locator('.tab-edge.left').count(), 0)
    await scrollTo(first + 2)
    assert.equal((await check()).actual[0], 1)
    await scrollTo(max / 2)
    const middle = await check()
    assert.ok(middle.actual.every(n=>n>1 && n<10))
    const oneDigit = await digits.boundingBox()
    for (const key of ['x','y','width','height']) {
      assert.ok(Math.abs(oneDigit[key] - twoDigits[key]) < .01, 'rolling 10 to 9 keeps the counter stable')
    }
    assert.deepEqual(middle.shadows,[true,true])
    const rolls = await p.evaluate(()=>window.rolls)
    const colors = ['count-up','count-down'].map(kind => rolls.find(r=>r.classes.includes(kind))?.color)
    assert.ok(colors.every(c=>c && c !== visual.restingColor))
    assert.notEqual(colors[0], colors[1], 'rise and fall briefly tint the new number differently')
    assert.equal(await digits.evaluate(el=>getComputedStyle(el.firstElementChild).color), visual.restingColor)
    await scrollTo(last - 2)
    assert.equal((await check()).actual[1], 1)
    await scrollTo(last + 2)
    assert.equal((await check()).actual[1], 0)
    assert.deepEqual((await check()).shadows,[true,false])
    assert.equal(await p.locator('.tab-edge.right').count(), 0)
    await scrollTo(max)
    assert.deepEqual((await check()).shadows,[true,false])
    await p.locator('.tab-edge.left button').tap()
    await p.waitForFunction(limit=>document.querySelector('.tab-track').scrollLeft < limit - 5, max)
    await p.waitForTimeout(550)
    await check()
    await p.emulateMedia({reducedMotion:'reduce'})
    await scrollTo(0)
    const previousRolls = await p.evaluate(()=>window.rolls.length)
    await p.locator('.tab-edge.right button').tap()
    assert.ok(await strip.evaluate(el=>el.scrollLeft>0))
    // Check the actual keyframes, independently of the global .01ms
    // reduced-motion transition on inherited properties like scrollbar-color.
    await strip.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))))
    await p.waitForFunction(()=>!document.querySelector('.tab-edge.edge-enter-active, .tab-edge.edge-leave-active, .edge-digits b[class*="-active"]'))
    const parts = p.locator('.edge-chevron path, .edge-digits b')
    assert.ok(await parts.count() >= 2)
    assert.equal(await p.evaluate(()=>window.rolls.length), previousRolls)
    assert.ok(await parts.evaluateAll(nodes=>nodes.every(el=>getComputedStyle(el).animationName==='none')))
    await p.waitForFunction(()=>Array.from(document.querySelectorAll('.tab-edge')).every(el=>!el.getAnimations({subtree:true}).length))
    await check()

    await go('/admin')
    const tabs = p.locator('.job-tabs button')
    const order = () => tabs.evaluateAll(nodes=>nodes.map(el=>el.firstChild.textContent.trim()))
    const selected = p.locator('.job-tabs button[aria-pressed=true]')
    const refresh = () => p.locator('.workspace-queue').getByRole('button',{name:'Refresh'}).tap()
    await p.waitForFunction(()=>document.querySelectorAll('.job-tabs button[data-working]').length === 3)
    assert.deepEqual(await order(), ['Novel downloads','Torrent downloads','Character art','Translating','Manga downloads'])
    assert.match(await selected.innerText(), /Novel downloads/)
    assert.equal(await tabs.last().locator('span').innerText(),'115')
    await check()
    await tabs.nth(1).tap()
    busy = {...idle, manga:1, translation:2}
    await refresh()
    await p.waitForFunction(()=>document.querySelectorAll('.job-tabs button[data-working]').length === 2)
    const original = ['Translating','Novel downloads','Manga downloads','Torrent downloads','Character art']
    assert.deepEqual(await order(), [original[0],original[2],original[1],...original.slice(3)])
    assert.match(await selected.innerText(), /Torrent downloads/)
    await p.waitForTimeout(150)
    await check()
    const visible = () => selected.evaluate(el=>{
      const b=el.getBoundingClientRect(), rail=el.parentElement.getBoundingClientRect()
      return b.left >= rail.left && b.right <= rail.right
    })
    assert.ok(await visible(), 'selection stays in view when work changes')
    for (const width of [1280,320,402]) {
      await p.setViewportSize({width,height:874})
      await p.waitForTimeout(230)
      assert.ok(await visible(), 'selection visible at '+width)
      const { actual } = await check()
      if (width === 1280) assert.deepEqual(actual,[0,0])
    }
    busy = idle
    await refresh()
    await p.waitForFunction(()=>!document.querySelector('.job-tabs button[data-working]'))
    assert.deepEqual(await order(),original)
    assert.match(await selected.innerText(), /Torrent downloads/)
    assert.deepEqual(errors,[])
  } finally { await browser.close() }
})
