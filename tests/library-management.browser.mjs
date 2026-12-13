// All requests, including mutations, are intercepted. Run against a built Inkrail server.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium, webkit } from 'playwright'

const root = 'http://127.0.0.1:' + (process.env.INKRAIL_TEST_PORT || 4010)
for (const engine of [webkit, chromium]) test(engine.name() + ' library switcher, move, delete, undo and restore', async () => {
  const browser = await engine.launch()
  try {
    const page = await browser.newPage({
      viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true, serviceWorkers: 'block'
    })
    page.setDefaultTimeout(8000)
    const shelves = ['Default', 'Mystery', 'Manga', 'Empty', ...Array.from({ length: 16 }, (_, i) => 'Series ' + i)]
      .map((name, i) => ({ id: 's' + i, name, isPrivate: i === 1, isDefault: i === 0, _count: { novels: i === 3 ? 0 : i + 1 } }))
    const bin = new Map()
    const errors = [], deletions = []
    let sequence = 0
    page.on('pageerror', e => errors.push(e.message))
    await page.route('**/api/**', async route => {
      const request = route.request(), verb = request.method()
      const path = new URL(request.url()).pathname
      const body = request.postData() ? request.postDataJSON() : {}
      const send = (json, status = 200) => route.fulfill({ status, json })
      if (path === '/api/libraries') return send(shelves)
      if (path === '/api/library') return send({ total: 0, allCount: 31, items: [], hasMore: false })
      if (path === '/api/libraries/recycle-bin') {
        await new Promise(resolve => setTimeout(resolve, 210))
        return send([...bin.entries()].map(([id, shelf]) => ({
          id, name: shelf.name, isPrivate: shelf.isPrivate, count: shelf._count.novels, deletedAt: new Date().toISOString()
        })))
      }
      if (path.startsWith('/api/libraries/recycle-bin/') && verb === 'POST') {
        const id = path.split('/').at(-2)
        const shelf = bin.get(id)
        if (!shelf) return send({ statusMessage: 'Expired' }, 410)
        bin.delete(id)
        shelves.splice(1, 0, shelf)
        return send({ name: shelf.name, restored: shelf._count.novels, skipped: 0 })
      }
      if (path.startsWith('/api/libraries/') && ['DELETE', 'PATCH'].includes(verb)) {
        const index = shelves.findIndex(shelf => shelf.id === path.split('/').at(-1))
        if (index < 0) return send({}, 404)
        const current = shelves[index]
        if (verb === 'PATCH') {
          if (shelves.some(shelf => shelf.name === body.name)) return send({ statusMessage: 'Name already exists' }, 409)
          current.name = body.name
          return send(current)
        }
        deletions.push(body)
        if (body.expectedCount !== current._count.novels) return send({ statusMessage: 'The library changed.' }, 409)
        shelves.splice(index, 1)
        if (body.action === 'recycle') {
          const recoveryId = 'deleted-' + (++sequence)
          bin.set(recoveryId, current)
          return send({ recycled: true, recoveryId })
        }
        return send({ recycled: false })
      }
      if (path.endsWith('worker-count')) return send(0)
      return send({})
    })
    await page.goto(root + '/login')
    await page.waitForFunction(() => document.getElementById('__nuxt')?.__vue_app__?.config.globalProperties.$router)
    await page.evaluate(() => document.getElementById('__nuxt').__vue_app__.config.globalProperties.$router.push('/library?library=s1'))
    const button = name => page.getByRole('button', { name, exact: true })
    const pane = page.getByRole('dialog')
    const radio = name => pane.getByRole('radio', { name })
    const remove = name => button('Delete library ' + name).click()
    const search = page.getByLabel('Find a library')
    const noOverflow = async () => assert.ok(await pane.evaluate(d => d.scrollWidth <= d.clientWidth + 1))
    await button('Switch library').click()
    await button('Rename library Mystery').waitFor()
    assert.equal(await button('Delete library All').count(), 0)
    const tally = async n => {
      const row = button('Recycle Bin')
      await row.locator('.bin-count').filter({ hasText: new RegExp('^' + n + '$') }).waitFor()
      assert.equal(await row.locator('.bin-art.filled').count(), n ? 1 : 0)
    }
    await tally(0)
    const bounds = () => button('Recycle Bin').boundingBox()
    // Compare settled positions. WebKit can still be moving the sheet a
    // fraction of a pixel when the initial count is returned from memory.
    await pane.evaluate(dialog => Promise.all([dialog, dialog.firstElementChild]
      .flatMap(el => el.getAnimations()).filter(a => a.effect.getTiming().iterations !== Infinity)
      .map(a => a.finished)))
    const emptyBounds = await bounds()
    // The PC can gain or lose recoverable snapshots while this tab is in the background.
    bin.set('outside-1', { ...shelves[1], _count: { novels: 700 } })
    bin.set('outside-2', shelves[2])
    const show = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await show()
    await tally(2)
    assert.deepEqual(await bounds(), emptyBounds)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    assert.ok(await button('Recycle Bin').locator('.bin-art .lid').evaluate(node => getComputedStyle(node).animationName === 'none'))
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    bin.clear()
    await show()
    await tally(0)
    assert.ok(await pane.locator('.shelf-tool').evaluateAll(nodes => nodes.every(el => el.offsetWidth >= 44 && el.offsetHeight >= 44)))
    assert.equal(await pane.locator('svg[data-hint="trash"]').count(), shelves.length)
    assert.equal(await pane.locator('svg[data-hint="rename"]').count(), shelves.length)
    await noOverflow()
    await search.fill('MySTe')
    assert.equal(await pane.locator('.shelf-row').count(), 1)
    await button('Rename library Mystery').click()
    const input = page.getByLabel('Library name', { exact: true })
    await input.fill('  ')
    assert.ok(await button('Save name').isDisabled())
    await input.fill('Manga')
    await button('Save name').click()
    await pane.getByRole('alert').filter({ hasText: 'already exists' }).waitFor()
    await input.fill('  Night train  ')
    await input.press('Enter')
    await button('Rename library Night train').waitFor()
    assert.equal(await search.inputValue(), '')
    assert.equal(shelves[1].isPrivate, true)
    await remove('Empty')
    await pane.getByText(/Deleted .Empty/).waitFor()
    assert.equal(deletions.at(-1).action, 'empty')
    assert.equal(await button('Undo').count(), 0)
    await remove('Night train')
    assert.ok(await button('Move & delete').isDisabled())
    assert.equal(await pane.getByText(/Recycle Bin/i).count(), 0)
    const selectedColor = () => pane.locator('.shelf-option.selected').evaluate(el => getComputedStyle(el).backgroundColor)
    const moveColor = await selectedColor()
    assert.equal(await page.locator('select[aria-label="Destination library"] option[value="s1"]').count(), 0)
    await button('Cancel').click()
    assert.equal(deletions.length, 1)
    await remove('Night train')
    await radio('Delete library and listings').check()
    await pane.getByText(/restore this library.*Recycle Bin/).waitFor()
    assert.notEqual(moveColor, await selectedColor())
    await button('Delete library').click()
    await button('Undo').waitFor()
    assert.equal(bin.size, 1)
    await tally(1)
    assert.equal(await button('Recycle Bin').locator('.bin-art.drop').count(), 1)
    await button('Undo').click()
    await pane.getByText(/Restored .Night train/).waitFor()
    assert.equal(bin.size, 0)
    await tally(0)
    assert.equal(await button('Recycle Bin').locator('.bin-art.lift').count(), 1)
    await pane.locator('.shelf-row.current').filter({ hasText: 'Night train' }).waitFor()
    await remove('Night train')
    await radio('Delete library and listings').check()
    await button('Delete library').click()
    await button('Undo').waitFor()
    await button('Recycle Bin').click()
    await button('Restore library Night train').click()
    await pane.getByText(/Restored .Night train/).waitFor()
    await remove('Night train')
    await page.getByLabel('Destination library').selectOption('s2')
    await pane.getByText(/visible in All/).waitFor()
    await page.setViewportSize({ width: 320, height: 568 })
    await noOverflow()
    await button('Move & delete').click()
    await pane.getByText(/Titles moved to/).waitFor()
    assert.deepEqual(deletions.at(-1), {
      action: 'move', expectedName: 'Night train', expectedCount: 2, expectedPrivate: true,
      destinationId: 's2', destinationPrivate: false
    })
    assert.equal(await button('Undo').count(), 0)
    await tally(0)
    await button('Recycle Bin').click()
    await pane.getByText('No deleted libraries').waitFor()
    assert.equal(bin.size, 0)
    await button('Back to libraries').click()
    await search.fill('Series 15')
    await noOverflow()
    await page.keyboard.press('Tab')
    await page.keyboard.press('Escape')
    await pane.waitFor({ state: 'hidden' })
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
})
