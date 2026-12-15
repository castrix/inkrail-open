// Run with INKRAIL_TEST_PORT pointing to an isolated server. No Baidu account is used.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium, webkit } from 'playwright'
import sharp from 'sharp'

const origin = 'http://127.0.0.1:' + process.env.INKRAIL_TEST_PORT
const edge = 'https://test.baidupcs.com'
const pageImage = 'img[alt="Page 2"]'

for (const engine of [webkit, chromium]) {
  test(engine.name() + ' loads delayed Webtoon pages, retries a real failure and preserves local reading', {
    skip: !process.env.INKRAIL_TEST_PORT
  }, async () => {
    const browser = await engine.launch()
    const pending = Promise.withResolvers()
    const first = Promise.withResolvers()
    try {
      const page = await browser.newPage({ viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' })
      page.setDefaultTimeout(10000)
      const errors = [], requests = [], direct = [], ranges = []
      page.on('pageerror', error => errors.push(error.name))
      const image = await sharp({ create: { width: 80, height: 1280, channels: 3, background: '#28384a' } }).webp().toBuffer()
      const pages = [1, 2, 3].map(position => ({
        position, sourcePageId: 'p' + position, archived: true,
        imageUrl: '/api/manga/pages/p' + position + '/image?v=1'
      }))
      let fail = false, cloud = true, stall = false
      await page.addInitScript(() => {
        localStorage.setItem('inkrail:reader-mode:demo', 'webtoon')
        window.emptyImageErrors = 0
        document.addEventListener('error', event => {
          if (event.target instanceof HTMLImageElement && !event.target.getAttribute('src')) window.emptyImageErrors++
        }, true)
      })
      await page.route('**/api/**', async route => {
        const url = new URL(route.request().url())
        if (url.pathname === '/api/manga/gallery') {
          return route.fulfill({ json: {
            mediaType: 'MANGA', id: 'gallery', slug: 'gallery', titleOriginal: 'Gallery', sourceSite: 'demo',
            sourceNovelId: 'test', cdn: true, mangaPages: pages.map(p => ({
              ...p, id: p.sourcePageId, downloadStatus: 'COMPLETED', downloadedAt: 1
            }))
          } })
        }
        if (url.pathname.startsWith('/api/manga/reader/')) {
          return route.fulfill({ json: {
            sourceSite: 'demo', sourceNovelId: 'test', titleOriginal: 'Reading test',
            pages: pages.map(p => ({ ...p, imageUrl: p.imageUrl + (cloud ? '&delivery=baidu' : '') }))
          } })
        }
        if (url.pathname.startsWith('/api/manga/pages/')) {
          const id = url.pathname.split('/')[4]
          if (url.searchParams.has('transfer')) {
            requests.push(id)
            await pending.promise
            if (id === 'p1') await first.promise
            if (fail && id === 'p2') return route.fulfill({ status: 503 })
            // A saved .jpg can contain WebP data. Baidu reports the file extension.
            return route.fulfill({ json: { file: { urls: [edge + '/' + id, 'https://other.baidupcs.com/' + id], size: image.length, contentType: 'image/jpeg' } } })
          }
          direct.push(id)
          if (cloud && url.searchParams.has('alternate')) {
            // The regular image loader can display the response without CORS.
            return route.fulfill({ status: 200, contentType: 'image/webp', body: image })
          }
          if (cloud) return route.fulfill({ status: 502 })
          return route.fulfill({ contentType: 'image/webp', body: image })
        }
        return route.fulfill({ json: url.pathname.endsWith('worker-count') ? 0 : {} })
      })
      await page.route('https://other.baidupcs.com/**', route => route.abort('failed'))
      await page.route(edge + '/**', async route => {
        if (stall) return route.abort('timedout')
        const headers = {
          'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'range,cache-control,pragma',
          'Access-Control-Expose-Headers': 'Content-Range'
        }
        if (route.request().method() === 'OPTIONS') return route.fulfill({ headers, status: 204 })
        ranges.push(route.request().headers().range)
        headers['Content-Range'] = 'bytes 0-' + (image.length - 1) + '/' + image.length
        return route.fulfill({ headers, status: 206, contentType: 'image/jpeg', body: image })
      })
      const navigate = async path => {
        await page.goto(origin + '/library')
        // A router push before hydration can leave the server-rendered Library
        // shell in place, unlike a tap on the interactive Library page.
        await page.waitForFunction(() => document.querySelector('#__nuxt')?.__vue_app__?.config.globalProperties.$nuxt?.isHydrating === false)
        await page.evaluate(path => document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$router.push(path)
          .then(() => undefined), path)
      }
      const open = async slug => {
        await navigate('/manga/' + slug + '/read?page=2')
        await page.locator('.comic-reader section [data-index="1"]').waitFor()
      }
      const loaded = async (selector = pageImage) => {
        await page.waitForFunction(s => document.querySelector(s)?.naturalHeight === 1280, selector)
      }
      const metadata = page.waitForRequest(r => r.url().includes('p2/image?') && r.url().includes('transfer=1'))
      await open('delayed')
      await metadata
      await page.getByText('Baidu CDN', { exact: false }).waitFor()
      assert.equal(await page.locator(pageImage).count(), 0)
      assert.equal(await page.evaluate(() => window.emptyImageErrors), 0)
      assert.equal(await page.getByText(/Tap to retry/).count(), 0)
      pending.resolve()
      await loaded()
      assert.equal(await page.locator(pageImage).evaluate(async img => (await (await fetch(img.src)).blob()).type), 'image/webp')
      first.resolve()
      await loaded('img[alt="Page 1"]')
      await page.waitForFunction(() => document.querySelector('[data-index="0"]').offsetHeight > 3000)
      assert.equal(await page.locator('[data-index="1"]').evaluate(el => Math.round(el.getBoundingClientRect().top)), 0)
      assert.ok(ranges.every(r => r === 'bytes=0-' + (image.length - 1)) && ranges.length >= 2)
      assert.deepEqual(direct, [])
      await page.getByRole('button', { name: 'Manga', exact: true }).tap()
      await loaded('.comic-reader section > ' + pageImage)
      await page.getByRole('button', { name: 'Webtoon', exact: true }).tap()
      await loaded('[data-index="1"] ' + pageImage)
      fail = true
      await open('failed')
      const retry = page.getByRole('button', { name: /Could not load page 2/ })
      await retry.waitFor()
      assert.equal(await retry.evaluate(el => Math.round(el.getBoundingClientRect().top)), 0)
      fail = false
      const attempts = requests.filter(id => id === 'p2').length
      await retry.tap()
      await loaded()
      assert.equal(requests.filter(id => id === 'p2').length, attempts + 1)
      assert.equal(await retry.count(), 0)
      assert.equal(await page.evaluate(() => window.emptyImageErrors), 0)
      stall = true
      await open('alternate')
      await loaded()
      assert.match(await page.locator(pageImage).getAttribute('src'), /[?&]alternate=1/)
      await page.getByRole('button', { name: 'Manga', exact: true }).tap()
      await loaded('.comic-reader section > ' + pageImage)
      assert.match(await page.locator(pageImage).getAttribute('src'), /[?&]alternate=1/)
      stall = false
      cloud = false
      const previous = requests.length
      await open('local')
      await loaded()
      await page.locator('header').getByText('Local', { exact: false }).waitFor()
      assert.equal(requests.length, previous)
      assert.equal(await page.locator(pageImage).evaluate(img => img.src.startsWith('blob:')), false)
      cloud = true
      await navigate('/manga/gallery')
      const thumbnail = '#gallery-page-previews ' + pageImage
      await page.locator('#gallery-page-previews').scrollIntoViewIfNeeded()
      await loaded(thumbnail)
      assert.equal(await page.locator(thumbnail).evaluate(img => img.src.startsWith('blob:')), true)
      assert.equal(await page.evaluate(() => window.emptyImageErrors), 0)
      assert.deepEqual(errors, [])
    } finally {
      first.resolve()
      pending.resolve()
      await browser.close()
    }
  })
}
