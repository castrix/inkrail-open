// Start an isolated Inkrail build and set INKRAIL_TEST_PORT to exercise the actual shell.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium, webkit } from 'playwright'
import { summary, catalog } from './browse-fixture.mjs'

const origin = 'http://127.0.0.1:' + (process.env.INKRAIL_TEST_PORT || 4023)
const primary = ['library', 'browse', 'search', 'workspace', 'more']
const tools = ['bookmark', 'folder', 'extension', 'calendar', 'novels', 'manga', 'grid', 'guide', 'speed', 'filter', 'settings', 'lock']

for (const engine of [webkit, chromium]) test(engine.name() + ' navigation poses, gestures, badge clearance and reduced motion', async () => {
  const browser = await engine.launch()
  try {
    const p = await browser.newPage({
      viewport:{ width:402, height:874 }, isMobile:true, hasTouch:true,
      serviceWorkers:'block', reducedMotion:'reduce', deviceScaleFactor:3
    })
    p.setDefaultTimeout(9000)
    const errors = []
    p.on('pageerror', err => errors.push(err.message))
    await p.route('**/api/**', r => {
      const path = new URL(r.request().url()).pathname
      if (path === '/api/jobs/worker-count') return r.fulfill({json:123})
      if (path.startsWith('/api/sources/') && path.endsWith('/browse')) return r.fulfill({json:{results:[]}})
      if (path === '/api/browse') return r.fulfill({json:summary})
      if (path === '/api/browse/catalog') return r.fulfill({json:catalog})
      if (r.request().method() !== 'GET') return r.fulfill({json:{}})
      return r.continue()
    })
    await p.goto(origin + '/library')
    await p.locator('.room-primary .worker-count').waitFor()
    await p.evaluate(() => document.fonts.ready)
    const bar = p.locator('.room-primary')
    const menu = p.locator('.room-tools-trigger')
    const names = selector => p.locator(selector + ' .nav-portrait').evaluateAll(items => items.map(el => el.dataset.portrait))
    assert.deepEqual(await names('.room-primary'), primary)
    assert.deepEqual(await names('.room-secondary'), tools)
    const offline = 'a[href="/offline.html"]'
    assert.equal(await p.locator('.room-secondary ' + offline).innerText(), 'Offline library')
    assert.equal(await p.locator('.room-utilities ' + offline).getAttribute('aria-label'), 'Offline library')
    assert.equal(await p.locator('.room-utilities ' + offline).getAttribute('title'), 'Offline library')
    assert.equal(await bar.locator(':scope > *').count(), 5)
    assert.equal(await menu.innerText(), 'More')
    assert.equal(await bar.locator('[aria-label="123 active workers"]').count(), 1)
    assert.equal(await p.locator('.room-utilities svg[data-hint=bookmark]:not([data-portrait])').count(), 1)
    const verifyArt = async () => {
      // The compact sidebar and the open Tools sheet share the same sprite.
      const issues = await p.locator('.nav-portrait').evaluateAll(icons => {
        const failures = []
        const ids = [...document.querySelectorAll('defs [id^="ir-nav-"]')].map(el => el.id)
        if (!ids.length || ids.length !== new Set(ids).size) failures.push('shared illustration definitions')
        for (const svg of icons) {
          const name = svg.dataset.portrait
          if (svg.getAttribute('aria-hidden') !== 'true' || svg.getAttribute('focusable') !== 'false') failures.push(name + ' accessibility')
          for (const layer of ['.nav-head', '.nav-eye', '.nav-star', '.nav-prop', '.nav-shine']) {
            if (!svg.querySelector(layer)) failures.push(name + ' missing ' + layer)
          }
          for (const part of svg.querySelectorAll('use')) {
            const ref = part.getAttribute('href')
            if (!ref?.startsWith('#ir-nav-') || !ids.includes(ref.slice(1))) failures.push(name + ' external or missing art')
          }
          for (const part of svg.querySelectorAll('[fill^="url("]')) {
            const paint = part.getAttribute('fill')
            if (!paint.startsWith('url(#ir-nav-') || !ids.includes(paint.slice(5, -1))) failures.push(name + ' missing paint')
          }
          if (svg.getBoundingClientRect().width && svg.querySelector('.nav-head').getBBox().width < 10) failures.push(name + ' blank')
        }
        return failures
      })
      assert.deepEqual(issues, [])
    }
    await verifyArt()
    const bounds = () => bar.evaluate(el => [...el.children].map(child => child.getBoundingClientRect().toJSON()))
    const still = await bounds()
    assert.equal((await bar.boundingBox()).height, 49)
    await p.evaluate(() => {
      window.navEvents = []
      document.addEventListener('animationstart', e => {
        const svg = e.target.closest('.nav-portrait')
        if (svg) window.navEvents.push(svg.dataset.portrait + '/' + e.animationName)
      }, true)
    })
    const go = async (href, icon, gesture) => {
      await p.evaluate(() => { window.navEvents = [] })
      await bar.locator('a[href="' + href + '"]').tap()
      await p.waitForURL(origin + href)
      await bar.locator('.chosen [data-portrait="' + icon + '"]').waitFor()
      if (gesture) await p.waitForFunction(key => window.navEvents.includes(key), icon + '/' + gesture)
      assert.deepEqual(await bounds(), still)
    }
    await go('/search', 'search')
    assert.deepEqual(await p.evaluate(() => window.navEvents), [])
    await p.emulateMedia({ reducedMotion:'no-preference' })
    await go('/sources', 'browse', 'nav-stride')
    await p.waitForFunction(() => window.navEvents.includes('browse/nav-north'))
    await go('/search', 'search', 'nav-zoom')
    await go('/search', 'search', 'nav-zoom')
    await go('/library', 'library', 'nav-flip')
    const idle = await bar.evaluate(root => root.getAnimations({subtree:true})
      .filter(a => a.effect.getComputedTiming().iterations === Infinity)
      .map(a => [a.effect.target.closest('.nav-portrait')?.dataset.portrait, a.animationName]))
    assert.deepEqual([...new Set(idle.map(([name]) => name))], ['library'])
    assert.deepEqual([...new Set(idle.map(([,motion]) => motion))].sort(), ['nav-blink','nav-glint'])
    await go('/admin', 'workspace', 'nav-turn')
    await p.waitForFunction(() => window.navEvents.includes('workspace/nav-type'))
    await menu.tap()
    await p.waitForFunction(() => window.navEvents.includes('more/nav-wave'))
    assert.equal(await menu.getAttribute('aria-expanded'), 'true')
    assert.deepEqual(await names('.room-tool-links'), tools)
    assert.equal(await p.locator('.room-tool-links ' + offline).innerText(), 'Offline library')
    await p.waitForFunction(() => {
      const animations = document.querySelector('.room-primary').getAnimations({subtree:true})
        .filter(a => a.effect.getComputedTiming().iterations === Infinity)
      return animations.length > 0 && animations.every(a => a.playState === 'paused')
    })
    await p.waitForFunction(() => [
      'bookmark/nav-drop', 'folder/nav-open', 'extension/nav-fit', 'calendar/nav-write',
      'grid/nav-snap', 'guide/nav-gleam', 'speed/nav-north', 'filter/nav-swap', 'settings/nav-turn', 'lock/nav-latch'
    ].every(name => window.navEvents.includes(name)))
    await p.locator('.room-tool-links .daily-branch button').tap()
    await p.locator('.room-tool-links .branches').waitFor()
    await p.waitForFunction(() => ['novels/nav-drop', 'manga/nav-write'].every(name => window.navEvents.includes(name)))
    await verifyArt()
    const sheet = p.locator('.room-tool-links')
    // Chromium can keep :active through the first animation frame after tap().
    // The return from the pressed scale begins only after that state clears.
    await p.waitForFunction(() => {
      const list = document.querySelector('.room-tool-links')
      return !list.querySelector(':active') && !list.getAnimations({subtree:true}).length
    })
    const checkSheet = async () => {
      const issues = await sheet.evaluate(el => {
        const problems = []
        if (el.scrollWidth > el.clientWidth || document.documentElement.scrollWidth > innerWidth) problems.push('horizontal overflow')
        for (const row of el.querySelectorAll('a,button')) {
          const box = row.getBoundingClientRect()
          const art = row.querySelector('.nav-portrait')
          const rect = art.getBoundingClientRect()
          const child = !!row.closest('.branches')
          if (row.offsetHeight !== 44 || art.clientWidth !== (child ? 45 : 54) || art.clientHeight !== (child ? 30 : 36) ||
            rect.y < box.y || rect.bottom > box.bottom || rect.x < box.x) problems.push(art.dataset.portrait)
        }
        return problems
      })
      assert.deepEqual(issues, [])
    }
    await checkSheet()
    assert.equal(await sheet.locator('.nav-journal .nav-ribbon').count(), 1)
    await p.evaluate(() => { window.navEvents = [] })
    await p.locator('.room-tool-links a[href="/settings"]').tap()
    await p.waitForURL(origin + '/settings')
    await menu.locator('[data-portrait="settings"]').waitFor()
    await p.waitForFunction(() => window.navEvents.includes('settings/nav-twist'))
    assert.equal(await menu.getAttribute('aria-expanded'), 'false')
    await p.waitForFunction(() => document.querySelector('.room-primary').getAnimations({subtree:true})
      .some(a => a.animationName === 'nav-blink' && a.playState === 'running'))
    assert.equal(await menu.innerText(), 'More')
    assert.deepEqual(await names('.settings-links'), ['filter', 'repositories', 'guide'])
    await verifyArt()
    await go('/library', 'library', 'nav-flip')
    await p.emulateMedia({ reducedMotion:'reduce' })
    await p.waitForFunction(() => !document.querySelector('.room-primary').getAnimations({subtree:true}).length)

    await menu.tap()
    await p.locator('.room-tool-links .daily-branch button').tap()
    await p.locator('.room-tool-links .branches').waitFor()
    await p.setViewportSize({width:320,height:640})
    await p.waitForFunction(() => innerWidth === 320)
    await checkSheet()
    assert.ok(await sheet.locator('.nav-portrait').evaluateAll(icons => icons.every(el => el.getAnimations({subtree:true}).length === 0)))
    await p.getByRole('button', {name:'Close dialog'}).tap()
    await sheet.waitFor({state:'hidden'})

    for (const [width,height] of [[320,640],[390,844],[402,874],[430,932],[640,375],[874,402],[1280,900]]) {
      await p.setViewportSize({width,height})
      await p.waitForFunction(expected => innerWidth === expected &&
        (innerWidth >= 960 || Math.abs(document.querySelector('.room-primary').getBoundingClientRect().bottom - innerHeight) < 1), width)
      const failures = await p.evaluate(() => {
        const outside = (box, parent) => box.x < parent.x - 1 || box.right > parent.right + 1 || box.y < parent.y - 1 || box.bottom > parent.bottom + 1
        const issues = []
        for (const el of document.querySelectorAll('.room-rail a, .room-rail button')) {
          const box = el.getBoundingClientRect()
          if (!box.width) continue
          const art = el.querySelector('.nav-portrait')
          const rect = art.getBoundingClientRect()
          const label = document.createRange()
          // The Daily sync label sits between its portrait and a disclosure arrow.
          // WebKit returns an empty text range when the last child is an SVG.
          const caption = [...el.childNodes].find(n => n.nodeType === Node.TEXT_NODE && n.textContent.trim())
          if (!caption) { issues.push('missing caption'); continue }
          label.selectNodeContents(caption)
          const arrow = el.querySelector('.branch-arrow')?.getBoundingClientRect()
          if (arrow && outside(arrow,box)) issues.push('disclosure arrow')
          const text = label.getBoundingClientRect()
          const name = art.dataset.portrait
          if (box.height < 44 || box.width < 44 || outside(text, box) || outside(rect, box) || text.height > 23) issues.push(name + ' target or label')
          if (art.querySelector('.nav-head').getBBox().width < 10) issues.push(name + ' blank')
          const count = el.querySelector('.worker-count')?.getBoundingClientRect()
          if (count) {
            const overlaps = rect => count.bottom > rect.y && count.y < rect.bottom && count.x < rect.right && count.right > rect.x
            const parts = [...art.querySelectorAll('.nav-head,.nav-laptop')].map(part => part.getBoundingClientRect())
            if (outside(count, box) || overlaps(text) || parts.some(overlaps)) issues.push(name + ' count')
          }
        }
        const saved = document.querySelector('.room-utilities a')
        if (outside(saved.querySelector('svg').getBoundingClientRect(), saved.getBoundingClientRect())) issues.push('bookmark')
        return issues
      })
      assert.deepEqual(failures, [], engine.name() + ' at ' + width + 'px ' + failures)
    }
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
})
