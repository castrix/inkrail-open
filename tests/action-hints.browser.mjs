// A fixture gallery plus the real client router. Every API request is intercepted.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { webkit, chromium } from 'playwright'
import { books, libraries, summary, catalog } from './browse-fixture.mjs'

const origin = 'http://127.0.0.1:' + (process.env.INKRAIL_TEST_PORT || 4023)
const gallery = {
  titleOriginal: 'Last Train Home', mediaType: 'MANGA', author: 'Haru Mori',
  sourceSite: 'example', sourceNovelId: 'night', description: 'A train appears after midnight.',
  coverUrl: '/dusk-rail.webp', language: 'en', sourceStatus: 'Ongoing', mangaChapters: [],
  pages: Array.from({ length: 20 }, (_, i) => ({
    sourcePageId: 'p' + i, position: i + 1, thumbnailUrl: '/dusk-rail.webp',
    local: i === 1 ? { downloadStatus: 'PENDING' } : null
  }))
}

for (const engine of [webkit, chromium]) test(engine.name() + ' repeats idle hints one control at a time and respects interruptions', async () => {
  const browser = await engine.launch()
  try {
    const p = await browser.newPage({
      viewport: { width: 402, height: 874 }, hasTouch: true, isMobile: true,
      serviceWorkers: 'block', reducedMotion: 'no-preference'
    })
    p.setDefaultTimeout(14000)
    const errors = []
    p.on('pageerror', e => errors.push(e.message))
    await p.route('**/api/**', async route => {
      const request = route.request(), path = new URL(request.url()).pathname
      const send = json => route.fulfill({ json }).catch(() => {})
      if (request.resourceType() === 'image') return route.fulfill({ path: 'public/dusk-rail.webp', contentType: 'image/webp' })
      if (request.method() !== 'GET') return send({})
      if (path.endsWith('/preference')) return send({ remembered: true, libraryId: 'a', name: 'Tachimanga · manga' })
      // Keep the header on its own long enough to play its first cue.
      if (path.includes('/books/')) {
        await new Promise(resolve => setTimeout(resolve, 1650))
        return send(path.endsWith('/pending') ? { ...gallery, sourceNovelId: 'pending', activity: { busy: true } } : gallery)
      }
      if (path === '/api/browse') return send(summary)
      if (path === '/api/browse/catalog') return send(catalog)
      if (path === '/api/libraries') return send(libraries.map(shelf => ({ ...shelf, _count: { novels: books.length } })))
      if (path === '/api/library') return send({ items: books.map(book => ({ ...book, chapterCount: 42, downloadedPageCount: 3 })), total: books.length, allCount: books.length, hasMore: false })
      if (path.endsWith('/worker-count')) return send(0)
      return send({})
    })
    await p.goto(origin + '/login')
    await p.waitForFunction(() => document.getElementById('__nuxt')?.__vue_app__?.config.globalProperties.$router)
    const go = path => p.evaluate(url => document.getElementById('__nuxt').__vue_app__.config.globalProperties.$router.push(url), path)
    await p.evaluate(() => {
      window.hints = []
      const observer = new MutationObserver(() => {
        if (!document.querySelector('[data-title-download] button svg[data-hint]')) return
        window.titleReady = performance.now()
        observer.disconnect()
      })
      observer.observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-hint'] })
      window.playing = new Set()
      window.ripples = new Set()
      // Listen to real SVG playback. A single icon can animate several shapes.
      document.addEventListener('beginEvent', event => {
        const svg = event.target.closest('svg[data-hint]')
        if (!svg || svg.querySelector('[begin]') !== event.target) return
        const button = svg.closest('button, a')
        const overlapping = [...window.playing].some(other => other !== svg && other.isConnected)
        window.hints.push({ start: Math.round(performance.now()), label: button.getAttribute('aria-label'),
          kind: svg.dataset.hint, disabled: button.matches(':disabled'), overlapping })
        const ring = svg.querySelector('circle')
        const started = performance.now()
        const sample = () => {
          if (!svg.isConnected) return
          if (ring?.r.animVal.value > 6 && +getComputedStyle(ring).opacity > 0) window.ripples.add(svg.dataset.hint)
          else if (performance.now() - started < 360) requestAnimationFrame(sample)
        }
        requestAnimationFrame(sample)
        window.playing.add(svg)
      }, true)
      document.addEventListener('endEvent', event => {
        const svg = event.target.closest('svg[data-hint]')
        if (svg && svg.querySelector('[begin]') === event.target) window.playing.delete(svg)
      }, true)
    })
    const history = () => p.evaluate(() => window.hints)
    const reset = () => p.evaluate(() => { window.hints = [] })
    const seen = (name, count = 1) => p.waitForFunction(([label, n]) =>
      window.hints.filter(h => h.label === label).length >= n, [name, count])
    const stop = () => p.evaluate(() => document.dispatchEvent(new Event('scroll')))
    const active = () => p.evaluate(() => [...window.playing].filter(svg => svg.isConnected).length)

    await go('/sources/example/books/night')
    const arrow = p.locator('[data-title-download] button')
    await arrow.waitFor()
    const ready = await p.evaluate(() => window.titleReady)
    const box = await arrow.boundingBox()
    const count = await p.locator('.download-count').boundingBox()
    // A stale page status alone must not disable retries after the job has stopped.
    assert.equal(await p.locator('button.queued').count(), 0)
    assert.equal(await p.getByRole('button', { name: 'Download page 2', exact: true }).isEnabled(), true)
    await seen('Download')
    const wait = Math.round((await history()).find(h => h.label === 'Download').start - ready)
    assert.ok(wait >= 450 && wait < 900, 'a late title must get the next idle cue within 900 ms')
    const y = () => arrow.locator('path').evaluateAll(paths => paths.map(path =>
      path.transform.animVal.numberOfItems ? path.transform.animVal.getItem(0).matrix.f : 0))
    await p.waitForFunction(() => {
      const move = document.querySelector('[data-title-download] path').transform.animVal
      return move.numberOfItems && move.getItem(0).matrix.f > 1
    }, undefined, { timeout: 1200 })
    const [offset, tray] = await y()
    assert.ok(offset > 0)
    assert.equal(tray, 0)
    await stop()
    await p.waitForTimeout(90)
    assert.equal(await active(), 0)
    assert.deepEqual(await y(), [0, 0], 'interrupting restores the SVG to its resting state')
    await seen('Add to Tachimanga · manga')
    await p.waitForFunction(() => {
      const ring = document.querySelector('.title-shelf circle')
      return ring.r.animVal.value > 6 && +getComputedStyle(ring).opacity > 0 && ring.closest('svg').querySelector('path').getBBox().width > 14
    }, undefined, { timeout: 1200 })
    await seen('Download page 1')
    await seen('Download', 2)
    await seen('Download', 3)
    const times = (await history()).filter(h => h.label === 'Download').map(h => h.start)
    const cycle = times[2] - times[1]
    assert.ok(cycle >= 3200 && cycle < 4500, 'four actions should repeat in about 3.6 seconds')
    assert.deepEqual(await arrow.boundingBox(), box)
    assert.deepEqual(await p.locator('.download-count').boundingBox(), count)
    assert.ok((await history()).every(h => !h.disabled && !h.overlapping))

    await p.emulateMedia({ reducedMotion: 'reduce' })
    await p.waitForFunction(() => matchMedia('(prefers-reduced-motion: reduce)').matches)
    await p.waitForTimeout(150)
    assert.equal(await active(), 0)
    await reset()
    await stop()
    await p.waitForTimeout(1300)
    assert.deepEqual(await history(), [])
    await p.emulateMedia({ reducedMotion: 'no-preference' })
    await go('/library')
    await p.locator('.shelf-actions').first().waitFor()
    assert.match(await p.locator('.download-info').innerText(), /3\/42 pages/)
    assert.equal(await p.locator('.download-info [data-hint]').count(), 0)
    await seen('New library')
    await seen('Switch library')
    await seen('Options for The Midnight Train')
    await seen('Library options')
    await p.getByRole('button', { name: 'New library', exact: true }).tap()
    const close = p.getByRole('dialog').getByRole('button', { name:'Close dialog' })
    await close.focus()
    await reset()
    await p.waitForTimeout(1300)
    assert.deepEqual(await history(), [], 'no idle hints behind the dialog')
    await close.tap()
    await p.getByLabel('Search your library').focus()
    await reset()
    await p.waitForTimeout(1300)
    assert.deepEqual(await history(), [])
    await p.getByLabel('Search your library').blur()
    await go('/sources')
    await seen('Source filters')
    await seen('Languages')
    await p.waitForFunction(() => window.ripples.has('pin'))
    await reset()
    await go('/extensions')
    await seen('Manage repositories')
    assert.ok((await history()).every(h => !h.disabled && !h.overlapping))
    await go('/repositories')
    await p.locator('.repo-back').waitFor()
    await reset()
    await p.mouse.move(28, 290)
    await p.mouse.down()
    await p.waitForTimeout(800)
    assert.deepEqual(await history(), [], 'no hints during a long press')
    await p.mouse.up()
    await seen('Offline library', 2)
    const [a, b] = await history()
    const solo = b.start - a.start
    assert.ok(solo >= 1900 && solo < 2500, 'a single action should repeat in about two seconds')
    console.log(engine.name(), { firstMs: wait, downloadCycleMs: cycle, singleIconMs: solo })
    const ripples = await p.evaluate(() => [...window.ripples].sort())
    assert.deepEqual(ripples, ['bookmark', 'down', 'download', 'filter', 'language', 'more', 'pin', 'plus'])
    assert.equal(await p.locator('svg:not([data-hint]) circle > animate[begin]').count(), 0)
    await go('/sources/example/books/pending')
    const queued = p.getByRole('button', { name: 'Queued · Download page 2', exact: true })
    await queued.waitFor()
    assert.equal(await queued.isDisabled(), true)
    assert.equal(await queued.locator('svg[data-hint]').count(), 0)
    assert.equal(await p.getByRole('link', { name: 'Downloading, open workspace' }).getAttribute('href'), '/admin')
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
})
