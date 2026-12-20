import test from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createVerificationView } from '../extensions/verification-view.mjs'

// Use isolated synthetic documents. No source site, saved profile or account
// is involved in testing pointer mapping and document boundaries.
test('verification view renders only its bound page, rejects stale input and restores the PC viewport', async () => {
  const browser = await chromium.launch()
  const origin = 'https://source.invalid'
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' })
  await context.route('**/*', route => route.fulfill({ contentType: 'text/html', body:
    '<body style="height:2500px"><button style="position:fixed;left:10%;top:10%;width:80%;height:30%" onclick="this.textContent=event.clientX+String.fromCharCode(44)+event.clientY">Press</button></body>' }))
  try {
    let tab = await context.newPage()
    await tab.goto(origin)
    const viewTab = createVerificationView(() => tab)
    const run = params => viewTab({ origin, ...params }, { signal: new AbortController().signal })
    const start = () => run({ action: 'start', width: 390, height: 700 })
    const { view } = await start()
    assert.deepEqual(tab.viewportSize(), { width: 390, height: 700 })
    const first = await run({ action: 'frame', view })
    assert.equal(Buffer.from(first.jpeg, 'base64').readUInt16BE(), 0xffd8)
    assert.deepEqual(await run({ action: 'frame', view, frame: first.frame }), { same: true })
    await tab.evaluate(() => { document.body.style.background = '#123456' })
    const repaint = await run({ action: 'frame', view, frame: first.frame })
    assert.notEqual(repaint.jpeg, first.jpeg)
    assert.equal(repaint.frame, first.frame, 'animations must not interrupt a gesture on the same document')
    const tap = { view, action: 'tap', x: .5, y: .25, frame: first.frame }
    await run(tap)
    assert.equal(await tab.locator('button').innerText(), '195,175')
    await assert.rejects(run(tap), { code: 'VIEW_CHANGED' })
    const second = await run({ action: 'frame', view })
    assert.notEqual(second.frame, first.frame)
    await run({ view, action: 'scroll', frame: second.frame, x: .5, y: .7, dx: 0, dy: .5 })
    await tab.waitForFunction(() => window.scrollY > 280, null, { timeout: 3000 })
    const third = await run({ action: 'frame', view })
    await tab.goto(origin + '/next')
    await assert.rejects(run({ ...tap, frame: third.frame }), { code: 'VIEW_CHANGED' })
    await run({ action: 'end', view })
    assert.deepEqual(tab.viewportSize(), { width: 1280, height: 900 })
    assert.equal(tab.isClosed(), false)
    await assert.rejects(run({ action: 'frame', view }), { code: 'VIEW_ENDED' })
    const next = await start()
    await assert.rejects(run({ action:'frame', view:next.view, target:'companion' }), { code:'VIEW_ENDED' })
    await assert.rejects(run({ action:'start', target:'companion', origin:'https://other.invalid', width:390, height:700 }), { code:'VIEW_ENDED' })
    assert.ok((await run({action:'frame',view:next.view})).jpeg)
    const other = await context.newPage()
    await other.goto(origin)
    const manual = tab
    tab = other
    await assert.rejects(run({ action: 'frame', view: next.view }), { code: 'VIEW_ENDED' })
    assert.deepEqual(other.viewportSize(), { width: 1280, height: 900 })
    tab = manual
    const last = await start()
    await tab.goto('https://different.invalid')
    await assert.rejects(run({ action: 'frame', view: last.view }), { code: 'VIEW_ENDED' })
    await assert.rejects(start(), { code: 'VIEW_ENDED' })
    await tab.close()
    await assert.rejects(start(), { code: 'VIEW_ENDED' })
  } finally { await browser.close() }
})
