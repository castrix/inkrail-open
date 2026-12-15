// Run only on the dedicated isolated server with synthetic R2 credentials.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { deflateRawSync } from 'node:zlib'
import { resolve } from 'node:path'
import { chromium, webkit } from 'playwright'
import sharp from 'sharp'

const origin = 'http://127.0.0.1:' + process.env.INKRAIL_TEST_PORT
const fixture = process.env.INKRAIL_R2_TEST === 'isolated' && !!process.env.INKRAIL_TEST_PORT
const edge = 'https://images.example.invalid'
const hydrate = page => page.waitForFunction(() => document.querySelector('#__nuxt')?.__vue_app__?.config.globalProperties.$nuxt?.isHydrating === false)
const settle = async page => page.waitForFunction(() => !document.querySelector('.cloud-row input:disabled'))
// Complete the unrelated startup requests before a hard reload. WebKit
// reports canceled page loads as access-control errors even on loopback.
const startup = page => Promise.all(['/api/browser/sessions', '/api/jobs/worker-count'].map(async path => {
  const response = await page.waitForResponse(r => new URL(r.url()).pathname === path)
  await response.finished()
  assert.ok(response.ok())
}))
async function getSettings() { return (await fetch(origin + '/api/settings/cloud')).json() }

for (const engine of [webkit, chromium]) {
  test(engine.name() + ' keeps the mobile header, cloud backups and CDN controls in sync', { skip: !fixture }, async () => {
    const browser = await engine.launch()
    try {
      const page = await browser.newPage({ viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' })
      const errors = []
      page.on('pageerror', error => errors.push(error.name))
      page.setDefaultTimeout(10000)
      const initial = startup(page)
      await page.goto(origin + '/settings')
      await hydrate(page)
      const area = page.locator('#cloud-backups')
      await area.getByText('Cloudflare R2').waitFor()
      await page.evaluate(() => document.querySelector('#cloud-backups').scrollIntoView({block:'start', behavior:'instant'}))
      const shot = async suffix => {
        if (process.env.INKRAIL_TEST_SCREENSHOTS) {
          await page.screenshot({ path: resolve(process.env.INKRAIL_TEST_SCREENSHOTS, engine.name() + '-settings-' + suffix + '.png'), animations: 'disabled' })
        }
      }
      await shot(402)
      const delivery = page.getByRole('switch', { name: 'Use CDN for reading' })
      const backup = area.getByRole('switch', { name: 'Sync downloads to Baidu Netdisk' })
      const r2 = area.getByRole('switch', { name: 'Sync downloads to Cloudflare R2' })
      assert.ok(await backup.isChecked() && await r2.isChecked() && await delivery.isChecked())
      assert.equal(await page.getByRole('switch', { name: 'Cloudflare R2 CDN' }).count(), 1)
      await backup.tap()
      await settle(page)
      let s = await getSettings()
      assert.ok(s.paused && s.r2.enabled && s.cdn && s.provider === 'r2')
      await page.locator('#cdn').getByRole('button', { name: 'Baidu Netdisk' }).tap()
      await page.getByRole('switch', { name: 'Baidu CDN' }).waitFor()
      await settle(page)
      await delivery.tap()
      await settle(page)
      s = await getSettings()
      assert.ok(s.paused && s.r2.enabled && !s.cdn && s.provider === 'baidu')
      await initial
      const reloaded = startup(page)
      await page.reload()
      await hydrate(page)
      assert.equal(await backup.isChecked(), false)
      assert.equal(await delivery.isChecked(), false)
      await page.getByRole('switch', { name: 'Baidu CDN' }).tap()
      await settle(page)
      assert.equal(await delivery.isChecked(), true)
      await backup.tap()
      await settle(page)
      await page.locator('#cdn').getByRole('button', { name: 'Cloudflare R2' }).tap()
      await settle(page)
      await r2.tap()
      await settle(page)
      s = await getSettings()
      assert.ok(!s.paused && !s.r2.enabled && s.cdn && s.provider === 'r2')
      await r2.tap()
      await settle(page)
      for (const width of [320, 375, 402, 1024]) {
        await page.setViewportSize({ width, height: 874 })
        await page.evaluate(() => document.querySelector('#cloud-backups').scrollIntoView({block:'start',behavior:'instant'}))
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
        assert.ok(await page.evaluate(() => [...document.querySelectorAll('.cloud-card, .cloud-row, .providers button')].every(el => el.scrollWidth <= el.clientWidth + 1)))
        if (width === 320 || width === 1024) await shot(width)
      }
      await reloaded
      await page.goto(origin + '/download-settings')
      await hydrate(page)
      assert.equal(await page.getByText(/Baidu Netdisk|Cloudflare R2/).count(), 0)
      await page.getByText('Rate limits', { exact: true }).waitFor()
      assert.deepEqual(errors, [])
    } finally { await browser.close() }
  })

  test(engine.name() + ' loads R2 pages, ZIP ranges, missing copies and a failed signed URL on an HTTP phone origin', { skip: !fixture }, async () => {
    const browser = await engine.launch()
    try {
      const page = await browser.newPage({ viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' })
      const errors = [], ranges = [], direct = []
      page.on('pageerror', error => errors.push(error.name))
      page.setDefaultTimeout(12000)
      const image = await sharp({ create: { width: 120, height: 1320, channels: 3, background: '#325348' } }).webp().toBuffer()
      const packed = deflateRawSync(image)
      let mode = 'direct'
      await page.addInitScript(() => localStorage.setItem('inkrail:reader-mode:demo', 'webtoon'))
      await page.route(edge + '/**', async route => {
        if (mode === 'fail') return route.fulfill({ status: 403 })
        if (mode === 'zip' || mode === 'torrent') {
          ranges.push(route.request().headers().range)
          return route.fulfill({ status: 206, body: packed, headers: {
            'Access-Control-Allow-Origin': origin, 'Access-Control-Expose-Headers': 'Content-Range',
            'Content-Range': 'bytes 87-' + (86 + packed.length) + '/20000'
          } })
        }
        return route.fulfill({ body: image, contentType: 'image/webp' })
      })
      await page.route('**/api/**', async route => {
        const url = new URL(route.request().url())
        if (url.pathname.startsWith('/api/manga/reader/')) return route.fulfill({ json: {
          sourceSite: 'demo', sourceNovelId: 'demo', titleOriginal: 'Demo',
          pages: [1,2,3].map(n => ({ position: n, sourcePageId: 'p' + n, archived: true,
            imageUrl: '/api/manga/pages/p' + n + '/image?v=' + mode + '&delivery=r2' + (mode === 'zip' ? '&cloudZip=1' : '') }))
        } })
        if (url.pathname.startsWith('/api/archives/page/') || (mode === 'torrent' && url.searchParams.has('transfer'))) return route.fulfill({ json: {
          member: { provider: 'r2', url: edge + '/demo.zip', start: 87, compressedSize: packed.length, size: image.length, contentType: 'image/webp', method: 8 }
        } })
        if (url.pathname.startsWith('/api/manga/pages/')) {
          if (url.searchParams.has('transfer')) return route.fulfill({ json: {
            file: mode === 'absent' ? null : { provider: 'r2', url: edge + '/' + mode + '/' + url.pathname.split('/')[4] }
          } })
          direct.push(url.searchParams.get('local'))
          return route.fulfill({ body: image, contentType: 'image/webp' })
        }
        return route.continue()
      })
      for (mode of ['direct', 'zip', 'torrent', 'fail', 'absent']) {
        await page.goto(origin + '/library')
        await hydrate(page)
        await page.evaluate(m => document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$router.push('/manga/' + m + '/read?page=2').then(() => undefined), mode)
        const loaded = () => page.waitForFunction(() => document.querySelector('img[alt="Page 2"]')?.naturalHeight === 1320)
        await loaded()
        const remote = ['direct', 'zip', 'torrent'].includes(mode)
        await page.locator('header').getByText(remote ? 'Cloudflare R2' : 'Local', { exact: false }).waitFor()
        if (remote) assert.equal(direct.length, 0)
        await page.getByRole('button', { name: 'Manga', exact: true }).tap()
        await loaded()
        await page.getByRole('button', { name: 'Webtoon', exact: true }).tap()
        await loaded()
        assert.equal(await page.getByText(/Tap to retry/).count(), 0)
      }
      assert.ok(ranges.length && ranges.every(r => r === 'bytes=87-' + (86 + packed.length)))
      assert.ok(direct.length && direct.every(local => local === '1'))
      assert.deepEqual(errors, [])
    } finally { await browser.close() }
  })
}
