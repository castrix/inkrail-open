// Run with node --test tests/offline-novels.browser.mjs after installing Playwright browsers.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createServer } from 'node:http'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, webkit } from 'playwright'

const novel = {
  slug: 'flight-fixture', title: 'Flight fixture',
  chapters: ['Departure', 'Arrival'].map((title, index) => ({
    id: 'chapter-' + index, title,
    paragraphs: Array.from({ length: 60 }, (_, number) => 'Fixture paragraph ' + number)
  }))
}
for (const engine of [webkit, chromium]) {
  test(engine.name() + ' reopens saved novels after browser shutdown without a server', async () => {
    const assets = new Map(await Promise.all(['/offline.html', '/offline-books.js', '/offline-exports.js', '/offline.css', '/archive-worker.js'].map(async path =>
      [path, await readFile(new URL('../public' + path, import.meta.url))])))
    let online = true, complete = false
    const server = createServer((req, res) => {
      if (!online) return req.socket.destroy()
      if (assets.has(req.url)) {
        res.setHeader('Content-Type', req.url.endsWith('.js') ? 'application/javascript' : req.url.endsWith('.css') ? 'text/css' : 'text/html')
        res.end(assets.get(req.url))
      } else if (req.url === '/api/novels/flight-fixture/offline') {
        if (!complete) res.writeHead(409, {'Content-Type':'application/json'}).end(JSON.stringify({data:{ready:1,total:2}}))
        else res.writeHead(200, {'Content-Type':'application/json'}).end(JSON.stringify(novel))
      } else res.writeHead(404).end()
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const origin = 'http://127.0.0.1:' + server.address().port
    const profile = await mkdtemp(join(tmpdir(), 'inkrail-offline-test-'))
    const launch = () => engine.launchPersistentContext(profile, {
      viewport:{width:402, height:874}, isMobile:true, hasTouch:true, deviceScaleFactor:3
    })
    let context
    try {
      context = await launch()
      let page = await context.newPage()
      page.setDefaultTimeout(9000)
      await page.goto(origin + '/offline.html')
      await page.getByRole('heading',{name:'Offline library',exact:true}).waitFor()
      assert.equal(await page.title(), 'Offline library · Inkrail')
      await page.getByRole('link', {name:'Open Library'}).waitFor()
      assert.equal(await page.locator('ol li').count(), 3)
      assert.match(await page.locator('ol').innerText(), /Save offline/)
      // Seed a real v1-shaped cache record and reading position before installing the new shell.
      await page.evaluate(async book => {
        for (const version of ['v1','v2','v3']) {
          await (await caches.open('inkrail-offline-shell-' + version)).put('/offline.html', new Response('old shell'))
        }
        await (await caches.open('inkrail-saved-novels-v1')).put('/__saved_novels__/' + book.slug,
          new Response(JSON.stringify(book), {headers:{'x-title':encodeURIComponent(book.title),'x-count':'2'}}))
        localStorage.setItem('offline-position:' + book.slug, JSON.stringify({id:'chapter-0',y:230}))
      }, novel)
      await page.reload()
      await page.getByRole('link', { name:novel.title }).click()
      await page.getByRole('heading', { name:'Departure' }).waitFor()
      await page.waitForFunction(() => scrollY >= 225)
      await page.goto(origin + '/offline.html#save=' + novel.slug)
      await page.getByRole('button', {name:'Retry save'}).waitFor()
      assert.match(await page.getByRole('status').textContent(), /1 of 2 chapters/)
      assert.equal(await page.evaluate(async () => !!(await (await caches.open('inkrail-saved-novels-v1')).match('/__saved_novels__/flight-fixture'))), true)
      complete = true
      await page.getByRole('button', {name:'Retry save'}).click()
      await page.getByRole('heading', {name:'Departure'}).waitFor()
      await page.waitForFunction(async () => {
        const keys = await caches.keys()
        return keys.includes('inkrail-offline-shell-v4') && !keys.some(key => /^inkrail-offline-shell-v[123]$/.test(key))
      })
      assert.equal(await page.getByRole('button', {name:'Previous chapter'}).isDisabled(),true)
      online = false
      await page.getByRole('button', {name:'Next chapter'}).click()
      await page.getByRole('heading', {name:'Arrival'}).waitFor()
      await page.evaluate(() => scrollTo(0, 400))
      await page.waitForFunction(() => JSON.parse(localStorage.getItem('offline-position:flight-fixture'))?.y >= 390)
      await context.close()
      context = await launch()
      page = await context.newPage()
      page.setDefaultTimeout(9000)
      await page.goto(origin + '/library')
      await page.getByRole('link', {name:novel.title}).click()
      await page.getByRole('heading', {name:'Arrival'}).waitFor()
      await page.waitForFunction(() => scrollY >= 390)
      assert.equal(await page.locator('article p').count(),60)
      await page.getByRole('button', {name:'Previous chapter'}).click()
      await page.getByRole('heading', {name:'Departure'}).waitFor()
      await page.getByRole('combobox').selectOption('chapter-1')
      await page.getByRole('heading', {name:'Arrival'}).waitFor()
      assert.equal(await page.getByRole('button', {name:'Next chapter'}).isDisabled(), true)
      assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true)
      await page.getByRole('link',{name:'Offline library'}).click()
      await page.getByRole('button',{name:'Manage ' + novel.title}).click()
      await page.getByRole('button',{name:'Remove from device'}).click()
      await page.getByRole('button',{name:'Cancel'}).click()
      await page.getByRole('button',{name:'Manage ' + novel.title}).click()
      await page.getByRole('button',{name:'Remove from device'}).click()
      await page.getByRole('button',{name:'Remove offline copy'}).click()
      await page.getByRole('link',{name:'Open Library'}).waitFor()
      assert.equal(await page.evaluate(() => localStorage.getItem('offline-position:flight-fixture')),null)
    } finally {
      await context?.close()
      await new Promise(resolve => server.close(resolve))
      await rm(profile, { recursive:true, force:true })
    }
  })
}
