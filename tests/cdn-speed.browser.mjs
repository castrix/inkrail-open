// Run on Inkrail's isolated test server only. The signed links and providers
// here are synthetic and never contact a live storage account.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { webkit, chromium } from 'playwright'

const enabled = process.env.INKRAIL_R2_TEST === 'isolated' && !!process.env.INKRAIL_TEST_PORT
const origin = 'http://127.0.0.1:' + process.env.INKRAIL_TEST_PORT
const samples = { r2: 'https://speed.example.invalid/probe', baidu: 'https://fixture.baidupcs.com/test' }
const bytes = 1024 ** 2
const options = { viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' }

async function picture(page, name) {
  if (process.env.INKRAIL_TEST_SCREENSHOTS) await page.screenshot({
    path: resolve(process.env.INKRAIL_TEST_SCREENSHOTS, name + '.png'), animations: 'disabled'
  })
}
async function checkWidths(page, name) {
  for (const [width, height] of [[320, 568], [375, 667], [874, 402], [1024, 820], [402, 874]]) {
    await page.setViewportSize({ width, height })
    const fits = await page.evaluate(() => {
      const controls = document.querySelectorAll('.speed-test button:not([hidden]), .speed-test nav a')
      const boxes = document.querySelectorAll('.speed-test, .value, .meter, .controls, .feedback, #read-details')
      return document.documentElement.scrollWidth <= window.innerWidth &&
        [...boxes].every(el => el.scrollWidth <= el.clientWidth + 1) &&
        [...controls].every(el => el.getBoundingClientRect().height >= 44)
    })
    assert.ok(fits, 'No clipping or small controls at ' + width)
    if ([320, 402, 1024].includes(width)) await picture(page, name + '-' + width)
  }
}

for (const engine of [webkit, chromium]) {
  test(engine.name() + ' tests one selected provider or the real host, with stop, retry and no upload', { skip: !enabled }, async () => {
    const browser = await engine.launch()
    try {
      const page = await browser.newPage(options)
      page.setDefaultTimeout(18000)
      const downloads = [], errors = [], calls = []
      let provider = 'r2', broken = false, preparing = false
      const body = Buffer.alloc(bytes, 70)
      page.on('pageerror', e => errors.push(e.name))
      page.on('request', r => {
        if (new URL(r.url()).pathname.startsWith('/api/speedtest/')) calls.push(r.method() + ' ' + new URL(r.url()).pathname)
      })
      await page.route('**/api/speedtest/cdn', route => route.fulfill({ json: { provider, ready: !preparing, bytes, urls: [samples[provider]] } }))
      for (const [id, url] of Object.entries(samples)) await page.route(url, async route => {
        if (broken) return route.fulfill({ status: 403, headers: { 'Access-Control-Allow-Origin': origin } })
        const request = route.request()
        downloads.push([id, request.method(), request.headers().range])
        const ping = request.headers().range === 'bytes=0-0'
        await wait(ping ? 11 : 150)
        await route.fulfill({ status: 206, body: ping ? body.subarray(0, 1) : body, headers: {
          'Access-Control-Allow-Origin': origin, 'Access-Control-Expose-Headers': 'Content-Range',
          'Content-Range': 'bytes 0-' + (ping ? 0 : bytes-1) + '/' + bytes, 'Content-Type': 'application/octet-stream'
        } }).catch(() => {})
      })
      await page.goto(origin + '/settings')
      const link = page.getByRole('link', { name: 'Test read speed' })
      await link.waitFor()
      await page.waitForFunction(() => document.querySelector('#__nuxt').__vue_app__?.config.globalProperties.$nuxt?.isHydrating === false)
      await link.tap()
      await page.getByRole('heading', { name: 'Read speed', exact: true }).waitFor()
      const stop = page.getByRole('button', { name: 'Stop test' })
      const retry = page.getByRole('button', { name: 'Test again' })
      await page.getByRole('link', { name: 'Cloudflare R2', exact: true }).waitFor()
      const active = () => page.waitForFunction(() => Number.parseFloat(document.querySelector('[data-target="cdn"] strong')?.textContent) > 0)
      await active()
      await page.getByRole('button', { name: 'Show details' }).tap()
      await page.getByText('Parallel reads').waitFor()
      await page.waitForFunction(() => Number(document.querySelector('#read-details tbody tr:last-child td')?.textContent) >= 2)
      assert.match(await page.locator('.cdn.meter .ping b').innerText(), /ms/)
      await page.getByRole('row', { name: /Loaded ping.*ms/ }).first().waitFor()
      await picture(page, engine.name() + '-progress')
      await stop.tap()
      await page.getByText('Test stopped', { exact: true }).waitFor()
      await retry.waitFor()
      assert.ok(downloads.some(([p]) => p === 'r2'))
      assert.equal(await page.getByRole('button', { name: /^(Enable|Disable) CDN$/ }).count(), 0)
      provider = 'baidu'
      await page.getByRole('link', { name: 'CDN', exact: true }).tap()
      await page.getByRole('heading', { name: 'CDN read speed' }).waitFor()
      await page.getByRole('link', { name: 'Baidu Netdisk', exact: true }).waitFor()
      await active()
      await stop.tap()
      await retry.waitFor()
      for (const providerName of ['r2', 'baidu']) {
        assert.ok(downloads.filter(([p,, range]) => p === providerName && range === 'bytes=0-0').length >= 6)
        assert.ok(downloads.some(([p,, range]) => p === providerName && range === 'bytes=0-1048575'))
      }
      assert.ok(downloads.every(([, method, range]) => method === 'GET' && ['bytes=0-0', 'bytes=0-1048575'].includes(range)))
      broken = true
      provider = 'r2'
      await retry.tap()
      await page.getByRole('alert').filter({ hasText: 'Could not read from the CDN' }).waitFor()
      assert.equal(await page.locator('.meter strong').textContent(), '—')
      preparing = true
      await retry.tap()
      await page.getByText(/Preparing test file/).waitFor()
      await stop.tap()
      await wait(1100)
      assert.deepEqual(calls, Array(4).fill('POST /api/speedtest/cdn'))
      const host = page.getByRole('link', { name: 'Inkrail server', exact: true })
      assert.equal(await host.getAttribute('href'), '/speedtest?target=inkrail')
      await host.tap()
      await page.getByRole('heading', { name: 'Inkrail read speed' }).waitFor()
      await page.locator('.feedback b', { hasText: /read speed/i }).waitFor()
      assert.ok(Number.parseFloat(await page.locator('.meter strong').textContent()) > 0)
      assert.match(await page.locator('.secondary').textContent(), /Mbps/)
      assert.match(await page.locator('.value').textContent(), /MB\/s/)
      assert.match(await page.locator('.meter .ping b').innerText(), /ms/)
      const pings = calls.filter(c => c === 'GET /api/speedtest/ping').length
      assert.ok(pings >= 6 && pings <= 11)
      assert.ok(calls.length > 4 + pings && calls.length <= 36 + pings)
      assert.ok(calls.slice(4).every(c => c === 'GET /api/speedtest/download' || c === 'GET /api/speedtest/ping'))
      assert.equal(await page.getByRole('button', { name: /^(Enable|Disable) CDN$/ }).count(), 0)
      await checkWidths(page, engine.name() + '-server')
      await page.getByRole('button', { name: 'Hide details' }).tap()
      await page.setViewportSize({ width: 320, height: 568 })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.getByRole('button', { name: 'Show details' }).tap()
      await page.waitForFunction(() => {
        const table = document.querySelector('#read-details table')
        return table.getBoundingClientRect().bottom <= document.querySelector('main').getBoundingClientRect().bottom + 1
      })
      await picture(page, engine.name() + '-short-details')
      assert.deepEqual(errors, [])
    } finally { await browser.close() }
  })

  test(engine.name() + ' compares sequential reads and changes the shared switch only by request', { skip: !enabled }, async () => {
    const browser = await engine.launch()
    try {
      const page = await browser.newPage(options)
      page.setDefaultTimeout(20000)
      const patches = [], errors = []
      let lock = false, changed = false, reject = false
      page.on('pageerror', e => errors.push(e.name))
      await page.route('**/api/speedtest/cdn', route => route.fulfill({ json: {
        provider: 'r2', ready: true, bytes: 16 * bytes, urls: [samples.r2]
      } }))
      await page.route('**/api/settings/cloud', async route => {
        if (route.request().method() === 'PATCH') {
          patches.push(route.request().postDataJSON())
          if (reject) return route.fulfill({ status: 409, json: {} })
        } else if (lock || changed) {
          const response = await route.fetch()
          const json = await response.json()
          if (lock) json.mount = { provider: 'r2', mode: 'stream' }
          if (changed) json.provider = 'baidu'
          return route.fulfill({ response, json })
        }
        await route.continue()
      })
      // Control only the two sample reads. Real timers, estimator, auth, settings
      // mutations and the header are exercised on the isolated Inkrail instance.
      await page.addInitScript(({ sample, bytes }) => {
        const raw = window.fetch
        const state = window.testReads = { delays: { cdn: 125, inkrail: 14 }, calls: [], open: 0, overlap: false }
        const data = new Uint8Array(4 * bytes)
        window.fetch = async function (url, options) {
          const target = url === sample ? 'cdn' : String(url).startsWith('/api/speedtest/download?') ? 'inkrail' : null
          if (!target) return raw.apply(this, arguments)
          if (target === 'cdn' && options.headers.Range === 'bytes=0-0') {
            await new Promise(resolve => setTimeout(resolve, state.open ? 30 : 15))
            return new Response(data.subarray(0, 1), { status: 206, headers: { 'content-range': 'bytes 0-0/' + 16 * bytes } })
          }
          if (state.open && state.calls.at(-1) !== target) state.overlap = true
          state.calls.push(target)
          const delay = state.delays[target]
          if (delay < 0) throw new TypeError('Offline')
          const headers = { 'content-type': 'application/octet-stream' }
          if (target === 'cdn') headers['content-range'] = options.headers.Range.replace('=', ' ') + '/' + 16 * bytes
          return new Response(new ReadableStream({
            start(c) {
              state.open++
              const done = () => {
                state.open--
                options.signal.removeEventListener('abort', cancel)
              }
              const cancel = () => { clearTimeout(timer); done(); c.error(options.signal.reason) }
              const timer = setTimeout(() => { done(); c.enqueue(data); c.close() }, delay)
              options.signal.addEventListener('abort', cancel, { once: true })
            }
          }), { headers, status: target === 'cdn' ? 206 : 200 })
        }
      }, { sample: samples.r2, bytes })
      const set = (cdn, inkrail) => page.evaluate(delays => { window.testReads.delays = delays }, { cdn, inkrail })
      await page.goto(origin + '/speedtest')
      const disable = page.getByRole('button', { name: 'Disable CDN' })
      const enable = page.getByRole('button', { name: 'Enable CDN' })
      const again = page.getByRole('button', { name: 'Test again' })
      const stop = page.getByRole('button', { name: 'Stop test' })
      const toggle = page.getByRole('switch', { name: 'Cloudflare R2 CDN' })
      const correct = page.getByText('You’re using the faster connection.')
      await page.waitForFunction(() => document.querySelector('.stage')?.textContent.includes('1 of 2'))
      const initial = await stop.boundingBox()
      await page.waitForFunction(() => document.querySelector('.stage')?.textContent.includes('2 of 2'))
      await disable.waitFor()
      assert.ok(Math.abs(initial.y - (await again.boundingBox()).y) <= 1)
      const reads = await page.evaluate(() => window.testReads)
      assert.ok(!reads.open && !reads.overlap)
      assert.deepEqual(reads.calls, [...Array(32).fill('cdn'), ...Array(32).fill('inkrail')])
      assert.equal(await toggle.isChecked(), true)
      assert.deepEqual(patches, [])
      assert.equal(await page.locator('.graph g').count(), 2)
      assert.ok((await page.locator('.ping b').allInnerTexts()).every(ms => ms.includes('ms')))
      assert.equal(await page.locator('.history tbody td small').count(), 2)
      await checkWidths(page, engine.name() + '-disable')
      await disable.tap()
      await correct.waitFor()
      assert.equal(await toggle.isChecked(), false)
      assert.deepEqual(patches, [{ cdn: false }])
      await set(14, 125)
      await again.tap()
      await enable.waitFor()
      await checkWidths(page, engine.name() + '-enable')
      assert.equal(await toggle.isChecked(), false)
      await page.getByRole('button', { name: 'Show details' }).tap()
      assert.equal(await page.locator('.history tbody tr').count(), 2)
      await checkWidths(page, engine.name() + '-details')
      await page.getByRole('button', { name: 'Hide details' }).tap()
      reject = true
      await enable.tap()
      await page.getByRole('alert').filter({ hasText: 'Could not save cloud settings' }).waitFor()
      assert.equal(await toggle.isChecked(), false)
      reject = false
      await enable.tap()
      await correct.waitFor()
      assert.equal(await toggle.isChecked(), true)
      assert.deepEqual(patches, [{ cdn: false }, { cdn: true }, { cdn: true }])
      await toggle.tap()
      await enable.waitFor()
      await toggle.tap()
      await correct.waitFor()
      const total = patches.length
      await set(16, 130)
      await again.tap()
      await page.waitForFunction(() => document.querySelector('.stage')?.textContent.includes('2 of 2'))
      await stop.tap()
      await page.getByText('Test stopped').waitFor()
      await page.waitForFunction(() => !window.testReads.open)
      assert.equal(await page.getByRole('button', { name: /^(Enable|Disable) CDN$/ }).count(), 0)
      assert.equal(await page.locator('.history tbody tr').count(), 2)
      await set(-1, 16)
      await again.tap()
      await page.getByText('Comparison incomplete').waitFor()
      assert.equal(await page.getByRole('link', { name: 'CDN settings', exact: true }).getAttribute('href'), '/settings#cdn')
      assert.equal(await page.getByRole('button', { name: /^(Enable|Disable) CDN$/ }).count(), 0)
      assert.ok(Number.parseFloat(await page.locator('.inkrail.meter strong').textContent()) > 0)
      await picture(page, engine.name() + '-failed')
      await set(16, -1)
      await again.tap()
      await page.getByText('Could not read from the Inkrail server.', { exact: false }).waitFor()
      assert.equal(await page.getByRole('button', { name: /^(Enable|Disable) CDN$/ }).count(), 0)
      assert.equal(await page.locator('.history tbody tr').count(), 2)
      await set(100, 12)
      lock = true
      await again.tap()
      await page.getByText('CDN is required for cloud-only books.').waitFor()
      assert.equal(await disable.count(), 0)
      await picture(page, engine.name() + '-stream')
      lock = false
      changed = true
      await again.tap()
      await page.getByText('CDN provider changed. Test again to compare.').waitFor()
      assert.equal(await disable.count(), 0)
      changed = false
      await again.tap()
      await disable.waitFor()
      changed = true
      await disable.tap()
      await page.getByText('CDN provider changed. Test again to compare.').waitFor()
      assert.equal(patches.length, total)
      changed = false
      await page.reload()
      await page.waitForFunction(() => document.querySelector('.stage')?.textContent.includes('1 of 2'))
      await stop.tap()
      await page.getByRole('button', { name: 'Show details' }).tap()
      assert.equal(await page.locator('.history tbody tr').count(), 5)
      assert.equal(await page.getByRole('button', { name: /^(Enable|Disable) CDN$/ }).count(), 0)
      assert.ok(!await page.evaluate(() => localStorage.getItem('inkrail-read-comparisons-v1').includes('http')))
      await again.tap()
      await page.waitForFunction(() => window.testReads.open > 0)
      await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { value: true, configurable: true })
        document.dispatchEvent(new Event('visibilitychange'))
      })
      await page.waitForFunction(() => window.testReads.open === 0)
      await page.getByText('Test stopped').waitFor()
      await page.evaluate(() => {
        delete document.hidden
        document.dispatchEvent(new Event('visibilitychange'))
      })
      await again.tap()
      await page.waitForFunction(() => document.querySelector('.stage')?.textContent.includes('1 of 2'))
      await page.locator('.speed-test .source').tap()
      await page.waitForURL('**/settings#cdn')
      await page.waitForFunction(() => !window.testReads.open)
      assert.ok(!await page.evaluate(() => window.testReads.overlap))
      assert.deepEqual(errors, [])
    } finally { await browser.close() }
  })
}
