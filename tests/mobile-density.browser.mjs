// With a local Inkrail instance running, use node --test tests/mobile-density.browser.mjs.
// Only the library search response is substituted. No bookmarks or progress are written.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { webkit, chromium } from 'playwright'

const origin = 'http://127.0.0.1:' + (process.env.INKRAIL_TEST_PORT || 4010)
const items = Array.from({ length: 6 }, (_, i) => ({
  id: 'density-' + i, slug: 'density-' + i, mediaType: 'NOVEL',
  titleOriginal: 'Night Train ' + (i + 1), category: 'Adventure', author: 'Sam',
  chapterCount: 100, scrapedCount: 100, libraries: [{ name: 'Books' }]
}))

for (const engine of [webkit, chromium]) {
  test(engine.name() + ' compact mobile library fits six sample books with reachable navigation', async () => {
    const browser = await engine.launch()
    try {
      const page = await browser.newPage({
        viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true, serviceWorkers: 'block'
      })
      await page.route('**/api/library?**', route => route.fulfill({
        json: { items, total: items.length, allCount: items.length, hasMore: false }
      }))
      await page.goto(origin + '/library?view=list', { waitUntil: 'domcontentloaded' })
      await page.locator('.room-framed[style]').waitFor()
      await page.getByLabel('Search your library').fill('density-fixture')
      await page.getByText('Night Train 1', { exact: true }).waitFor()
      // Restore the default toolbar height after exercising the search input.
      await page.getByLabel('Search your library').fill('')
      await page.locator('.shelf-books[aria-busy="false"]').waitFor()
      for (const mode of ['List', 'Grid']) {
        await page.getByRole('button', { name: mode + ' view' }).click()
        await page.locator('.shelf-books.' + mode.toLowerCase()).waitFor()
        const visible = await page.locator('.book-link').evaluateAll(links => {
          const top = document.querySelector('.room-header').getBoundingClientRect().bottom
          const bottom = document.querySelector('.room-primary').getBoundingClientRect().top
          return links.filter(link => {
            const rect = link.getBoundingClientRect()
            return rect.top >= top && rect.bottom <= bottom && rect.height > 0
          }).length
        })
        assert.equal(visible, 6, mode)
      }
      for (const [width, height] of [[320, 640], [402, 530], [874, 402], [402, 874]]) {
        await page.setViewportSize({ width, height })
        await page.waitForFunction(() => {
          const nav = document.querySelector('.room-primary')
          return Math.abs(nav.getBoundingClientRect().bottom - innerHeight) < 1
        })
        assert.ok(await page.evaluate(() => {
          const main = document.querySelector('#main-content')
          return main.scrollWidth === main.clientWidth && document.documentElement.scrollWidth === innerWidth &&
            [...document.querySelectorAll('.room-primary > *, .view-switch button, .shelf-actions')].every(control => {
              const rect = control.getBoundingClientRect()
              return rect.width >= 44 && rect.height >= 44
            })
        }), 'layout at width ' + width)
      }
    } finally {
      await browser.close()
    }
  })
}
