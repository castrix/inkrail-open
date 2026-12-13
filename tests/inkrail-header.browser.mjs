// Real CSS and SVG timelines in both browser engines. All API calls stay local.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium, webkit } from 'playwright'

const origin = 'http://127.0.0.1:' + (process.env.INKRAIL_TEST_PORT || 4023)
for (const engine of [webkit, chromium]) test(engine.name() + ' draws the header from pen to bookmark and back without moving controls', async () => {
  const browser = await engine.launch()
  try {
    const p = await browser.newPage({
      viewport:{width:402,height:874}, isMobile:true, hasTouch:true,
      serviceWorkers:'block', reducedMotion:'reduce'
    })
    p.setDefaultTimeout(9000)
    const errors = []
    p.on('pageerror', e=>errors.push(e.message))
    await p.route('**/api/**', route => route.request().method() === 'GET' ? route.continue() : route.abort())
    await p.goto(origin + '/admin')
    await p.waitForFunction(() => document.querySelector('#__nuxt')?.__vue_app__?.config.globalProperties.$router)
    await p.evaluate(() => document.fonts.ready)
    const logo = p.locator('.room-brand')
    const effect = p.locator('.ink-flight')
    const bounds = () => p.evaluate(() => ['.room-header','.room-brand','.room-utilities a','.room-utilities [role=switch]','main']
      .map(s => document.querySelector(s).getBoundingClientRect().toJSON()))
    const still = await bounds()
    assert.equal(still[0].height, 46)
    assert.equal(await logo.getAttribute('href'), '/library')
    assert.equal(await p.locator('.room-utilities a').getAttribute('href'), '/offline.html')
    assert.equal(await logo.locator('.ink-pen').count(), 1)
    await p.waitForTimeout(760)
    assert.equal(await effect.count(), 0)

    await p.emulateMedia({reducedMotion:'no-preference'})
    const flying = selector => p.waitForFunction(sel => {
      const node = document.querySelector(sel)
      return node && Number(getComputedStyle(node).opacity) > .7 && node.getBoundingClientRect().width > 4
    }, selector)
    await flying('.ink-comet')
    assert.equal(await effect.evaluate(svg => getComputedStyle(svg).pointerEvents), 'none')
    assert.ok(await logo.evaluate(el => el.getAnimations({subtree:true}).length >= 6))
    assert.deepEqual(await bounds(), still)
    await flying('.ink-plane')
    assert.deepEqual(await bounds(), still)
    await effect.waitFor({state:'detached'})
    assert.deepEqual(await bounds(), still)
    await logo.tap()
    await p.waitForURL('**/library')
    await flying('.ink-comet')
    assert.equal(await effect.count(), 1)
    await p.emulateMedia({reducedMotion:'reduce'})
    await effect.waitFor({state:'detached'})
    await p.waitForFunction(() => document.querySelector('.room-brand').getAnimations({subtree:true}).length === 0)

    for (const width of [320, 1280]) {
      await p.setViewportSize({width, height:874})
      await p.emulateMedia({reducedMotion:'no-preference'})
      await flying('.ink-comet')
      const [head, brand, saved] = await bounds()
      const distance = await effect.evaluate(svg => {
        const motion = svg.querySelector('.ink-comet animateMotion')
        const path = document.createElementNS('http://www.w3.org/2000/svg','path')
        path.setAttribute('d',motion.getAttribute('path'))
        const matrix = svg.querySelector(':scope > g').getScreenCTM()
        return path.getPointAtLength(path.getTotalLength()).matrixTransform(matrix).x
      })
      assert.ok(Math.abs(distance - (saved.left + saved.width/2)) < 1, 'ink lands on bookmark')
      assert.ok(brand.right < saved.left && head.right <= width)
      await p.emulateMedia({reducedMotion:'reduce'})
      await effect.waitFor({state:'detached'})
    }
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
})
