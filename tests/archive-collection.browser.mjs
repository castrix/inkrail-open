// node tests/archive-collection.browser.mjs [build directory]
// All session and job changes take place on a disposable host with synthetic data.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { chromium, webkit } from 'playwright'
import { binServer } from './fixtures/cloud-bin-server.mjs'

const build = process.argv[2] || '.output'
const shots = process.env.INKRAIL_SHOTS
const sessionPath = '/api/archives/social-sign-in'
const sample = (domain, value = 'fixture-only') =>
  '# Netscape HTTP Cookie File\n#HttpOnly_.' + domain + '\tTRUE\t/\tTRUE\t4102444800\tdemo\t' + value + '\n'
const shot = async (page, name) => {
  if (!shots) return
  await mkdir(shots, { recursive: true })
  await page.screenshot({ path: join(shots, name + '.png'), animations: 'disabled' })
}
const button = (page, name) => page.getByRole('button', { name, exact: true })
async function cookieLayout(dialog) {
  return dialog.evaluate(async el => {
    // The opening animation is intentional. Later status updates should not move anything.
    await Promise.allSettled(el.getAnimations().map(animation => animation.finished))
    return [el, ...el.querySelectorAll('.dialog-heading, .providers, .cookie-panel, .choices, .privacy, .browser-links')].map(node => {
      const { x, y, width, height } = node.getBoundingClientRect()
      return [x, y, width, height].map(Math.round)
    })
  })
}
const topOf = locator => locator.evaluate(el => Math.round(el.getBoundingClientRect().top))
async function noOverflow(page) {
  const issues = await page.evaluate(() =>
    [...document.querySelectorAll('body,main,.archive-page,form,.history,article,.cookies-dialog,.cookie-panel,.providers')]
      .filter(el => el.clientWidth && el.scrollWidth > el.clientWidth + 1)
      .map(el => el.tagName + '.' + el.className + ' ' + el.scrollWidth + '/' + el.clientWidth))
  assert.deepEqual(issues, [])
}

function sampleHistory() {
  const results = [
    { title: 'Coastal field notes.cbz', source: 'Filester', status: 'RUNNING', progress: 19456, total: 51200 },
    { title: 'The last train to Kyoto', source: 'Instagram', kind: 'post', site: 'instagram', slug: 'kyoto' },
    { title: 'Evening light on the bay', source: 'Demo Forum', kind: 'image', thread: { number: 74, path: '/sources/forumdemo#thread-123-2-post-999' }, slug: 'light', progress: 630 },
    { title: 'X post · 1845835', source: 'X', site: 'x', kind: 'post', status: 'FAILED', error: 'This post requires sign-in.' },
    { title: 'Sunday piano session.mp3', source: 'media.example.org', kind: 'audio', slug: 'piano', progress: 3900 },
    { title: 'Seaside sketches.zip', source: 'files.example.org', status: 'CANCELED' },
    { title: 'Under the olive trees', source: 'Facebook', site: 'facebook', kind: 'post', slug: 'olive' },
    { title: 'VeryLongFilenameWithoutSpaces'.repeat(6) + '.mp4', source: 'media.example.org', kind: 'video', status: 'PAUSED', progress: 1024, total: 524288 }
  ]
  return results.map((item, i) => ({
    id: 'job-' + i, kind: 'archive', slug: null, status: 'COMPLETED', site: null, thread: null, offlineOnly: false,
    createdAt: '2026-12-19T04:00:00.000Z', total: item.progress || 0, progress: 0, error: null, ...item
  }))
}

test('Archive Collection import, owner sessions and download history', { timeout: 180_000 }, async t => {
  const { origin } = await binServer(t, build)
  const chromiumBrowser = await chromium.launch()
  t.after(() => chromiumBrowser.close())
  const page = await chromiumBrowser.newPage({ viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true, serviceWorkers: 'block' })
  page.setDefaultTimeout(9000)
  const issues = []
  page.on('pageerror', error => issues.push(error.message))
  const endpoint = origin + sessionPath
  const cookies = async (data, code = 200, from = origin) => {
    const response = await page.request.post(endpoint, { headers: { origin: from }, data })
    assert.equal(response.status(), code)
    assert.match(response.headers()['cache-control'], /no-store/)
    assert.ok(!(await response.text()).includes('fixture-only'))
    return response.json()
  }
  const status = (site = 'x') => cookies({ action: 'status', site })
  await page.goto(origin + '/sources/archive')
  await button(page, 'Source settings · Session cookies').waitFor()
  await cookies({ action: 'import', site: 'x', cookies: sample('x.com') }, 403, 'https://elsewhere.invalid')
  await cookies({ action: 'import', site: 'x' }, 400)
  await cookies({ action: 'import', site: 'x', cookies: 'fixture-only' }, 400)
  await cookies({ action: 'import', site: 'x', cookies: 'a'.repeat(1024 * 1024 + 1024) }, 413)
  assert.equal((await status()).imported, false)
  await page.goto(origin + '/sources')
  await button(page, 'Archive Collection · Built-in details').click()
  const details = page.getByRole('dialog', { name: 'Archive Collection' })
  await shot(page, 'source-details')
  await details.getByRole('link', { name: 'Session cookies' }).click()
  const dialog = page.getByRole('dialog', { name: 'Session cookies' })
  const settings = button(page, 'Source settings · Session cookies')
  const file = dialog.locator('input[type=file]')
  const setFile = (text) => file.setInputFiles({ name: 'cookies.txt', mimeType: 'text/plain', buffer: Buffer.from(text) })
  await dialog.getByText('Not saved', { exact: true }).waitFor()
  assert.equal(await dialog.getByText(/ClipDrop/).count(), 0)
  await noOverflow(page)
  await shot(page, 'cookies-import')
  if (process.platform === 'win32') {
    await setFile(sample('x.com'))
    await button(dialog, 'Import cookies').waitFor()
    assert.equal((await status()).imported, false)
    assert.ok(!(await dialog.innerHTML()).includes('fixture-only'))
    await button(dialog, 'Import cookies').click()
    await dialog.getByText('X cookies saved for downloads.').waitFor()
    const saved = await status()
    assert.ok(saved.imported && saved.revision)
    await cookies({ action: 'import', site: 'x', cookies: sample('x.com') }, 409)
    await cookies({ action: 'clear', site: 'x' }, 400)
    await cookies({ action: 'clear', site: 'x', revision: 'stale' }, 409)
    await cookies({ action: 'import', site: 'x', revision: saved.revision, cookies: sample('facebook.com') }, 400)
    assert.deepEqual(await status(), saved)
    await button(dialog, 'Replace cookies').click()
    await setFile(sample('x.com', 'fixture-only-new'))
    await button(dialog, 'Replace cookies').click()
    await button(dialog, 'Cancel').click()
    assert.deepEqual(await status(), saved)
    await button(dialog, 'Remove').click()
    await button(dialog, 'Cancel').click()
    assert.deepEqual(await status(), saved)
    await button(dialog, 'Replace cookies').click()
    await setFile(sample('x.com', 'fixture-only-new'))
    await button(dialog, 'Replace cookies').click()
    await button(dialog, 'Confirm replacement').click()
    await dialog.getByText('X cookies saved for downloads.').waitFor()
    const replaced = await status()
    assert.notEqual(replaced.revision, saved.revision)
    await cookies({ action: 'clear', site: 'x', revision: saved.revision }, 409)
    await button(dialog, 'Instagram').click()
    await button(dialog, 'Paste text').click()
    const box = dialog.getByRole('textbox', { name: 'Paste cookies.txt contents' })
    await box.fill(sample('instagram.com'))
    await button(dialog, 'Import cookies').click()
    await dialog.getByText('Instagram cookies saved for downloads.').waitFor()
    assert.ok((await status('instagram')).imported)
    await button(dialog, 'Remove').click()
    await button(dialog, 'Confirm removal').click()
    await dialog.getByText('Instagram cookies removed.').waitFor()
    assert.equal((await status('instagram')).imported, false)
    assert.deepEqual(await status(), replaced)
    assert.equal((await status('facebook')).imported, false)
    console.log('Isolated upload, paste, validation, replace, cancellation, provider separation and revision checks passed')
  }
  await button(dialog, 'Close dialog').click()
  await page.waitForURL(origin + '/sources/archive')
  await page.getByText('No downloads yet').waitFor()
  await shot(page, 'empty')
  const field = page.getByRole('textbox', { name: 'Post or archive URL' })
  await field.fill('https://www.filester.me/d/weekend-123?utm=fixture-only')
  await button(page, 'Download').click()
  await page.getByText('Download queued.', { exact: true }).waitFor()
  await page.getByRole('heading', { name: 'Filester · weekend-123' }).waitFor()
  const collection = await (await page.request.get(origin+'/api/archives?view=collection')).json()
  assert.equal(collection.owner,true)
  assert.ok(collection.jobs.some(job => job.source==='Filester' && job.status==='PENDING'))
  assert.ok(!JSON.stringify(collection).includes('fixture-only'))
  assert.equal((await page.context().cookies()).some(c=>c.name==='inkrail_session'),false)
  await field.fill('https://invalid.example/not-supported')
  await button(page, 'Download').click()
  await page.locator('#archive-error').waitFor()
  await field.fill('https://files.example.org/Summer%20sketchbook.cbz?sig=fixture-only')
  const offline = page.getByRole('switch', { name: 'Keep this download offline only' })
  assert.equal(await page.locator('.intake').getByRole('checkbox').count(), 0)
  await offline.check()
  await button(page, 'Download').click()
  await page.getByText('Download queued as Offline only.').waitFor()
  await page.getByRole('heading', { name: 'Summer sketchbook.cbz' }).waitFor()
  assert.equal(await field.inputValue(), '')
  assert.equal(await offline.isChecked(), false)
  const record = await (await page.request.get(origin + '/api/archives?view=collection')).json()
  assert.ok(record.owner && record.jobs[0].offlineOnly && !JSON.stringify(record).includes('fixture-only'))
  await field.fill('https://x.com/example/status/456')
  await settings.click()
  assert.equal(await button(dialog, 'X (Twitter)').getAttribute('aria-pressed'), 'true')
  if (process.platform === 'win32') {
    await dialog.getByText('Saved', { exact: true }).waitFor()
    await shot(page, 'cookies-saved')
  }
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  assert.equal(await field.inputValue(), 'https://x.com/example/status/456')
  assert.deepEqual(issues, [])
  await page.close()

  const webkitBrowser = await webkit.launch()
  t.after(() => webkitBrowser.close())
  for (const [browser, width, height] of [[webkitBrowser,393,852],[webkitBrowser,320,568],[chromiumBrowser,375,812],[chromiumBrowser,960,720],[chromiumBrowser,1280,850]]) {
    const engine = browser.browserType().name()
    const mobile = width < 700
    const preview = await browser.newPage({ viewport: { width, height }, hasTouch: mobile, isMobile: mobile, serviceWorkers: 'block' })
    preview.setDefaultTimeout(9000)
    preview.on('pageerror', error => issues.push(error.message))
    const data = { owner: true, libraryId: 'demo', truncated: false, jobs: sampleHistory() }
    let resumed = '', failed = false, pendingStatus
    const historyLoad = Promise.withResolvers()
    await preview.route('**/api/archives?**', async route => {
      await historyLoad.promise
      return failed ? route.fulfill({ status: 503, json: {} }) : route.fulfill({ json: data })
    })
    await preview.route('**/api/jobs/*/resume', route => {
      resumed = route.request().url()
      data.jobs[3].status = 'PENDING'
      data.jobs[3].error = null
      return route.fulfill({ json: { resumed: 1 } })
    })
    await preview.route('**' + sessionPath, async route => {
      const { site, action } = route.request().postDataJSON()
      assert.equal(action, 'status')
      if (pendingStatus) await pendingStatus.promise
      return route.fulfill({ json: { imported: site === 'x', revision: site === 'x' ? 'fixture' : null, supported: true } })
    })
    await preview.goto(origin + '/sources/archive', { waitUntil: 'domcontentloaded' })
    const section = preview.getByRole('region', { name: 'Downloads' })
    const header = section.locator('header')
    const openingTop = await topOf(header)
    historyLoad.resolve()
    await section.getByText('38%').waitFor()
    await preview.evaluate(() => document.fonts.ready)
    assert.equal(await topOf(header), openingTop, 'Import form moved Downloads on load')
    await noOverflow(preview)
    assert.equal(await preview.locator('h1').evaluate(el => Math.round(el.offsetHeight / parseFloat(getComputedStyle(el).lineHeight))), 1)
    await shot(preview, engine + '-' + width)
    const toggle = preview.getByRole('switch', { name: 'Keep this download offline only' })
    const box = await toggle.boundingBox()
    const submit = await button(preview, 'Download').boundingBox()
    assert.ok(box && submit && box.width === 44 && box.height === 26)
    assert.ok(Math.abs((box.y + box.height / 2) - (submit.y + submit.height / 2)) < 4)
    assert.equal(await toggle.isChecked(), false)
    const off = await toggle.evaluate(el => getComputedStyle(el).backgroundColor)
    await preview.getByRole('textbox', { name: 'Post or archive URL' }).fill('https://www.instagram.com/p/ArchiveExample/')
    if (mobile) await preview.locator('.offline span').tap()
    else await toggle.press('Space')
    assert.equal(await toggle.isChecked(), true)
    assert.notEqual(await toggle.evaluate(el => getComputedStyle(el).backgroundColor), off)
    if (width === 393) await shot(preview, 'offline-on')
    await button(preview, 'Source settings · Session cookies').click()
    const auto = preview.getByRole('dialog', { name: 'Session cookies' })
    assert.equal(await button(auto, 'Instagram').getAttribute('aria-pressed'), 'true')
    await button(auto, 'Close dialog').click()
    assert.equal(await toggle.isChecked(), true)
    await toggle.uncheck()
    await button(preview, 'Clear link').click()
    assert.equal(await section.getByRole('article').count(), 8)
    assert.equal(await section.getByRole('link', { name: 'Open Demo Forum post 74' }).getAttribute('href'), '/sources/forumdemo#thread-123-2-post-999')
    assert.equal(await section.getByRole('link', { name: 'View thread in library' }).getAttribute('href'), '/manga/light')
    assert.equal(await section.getByRole('link', { name: 'Read' }).first().getAttribute('href'), '/manga/kyoto/read')
    assert.equal(await preview.getByRole('link', { name: 'Open ZIP Library' }).getAttribute('href'), '/library?library=demo')
    pendingStatus = Promise.withResolvers()
    await button(preview, 'Source settings · Session cookies').click()
    const modal = preview.getByRole('dialog', { name: 'Session cookies' })
    await modal.getByText('Checking…').waitFor()
    const layout = await cookieLayout(modal)
    pendingStatus.resolve()
    await modal.getByText('Saved', { exact: true }).waitFor()
    assert.deepEqual(await cookieLayout(modal), layout, 'Saved status moved the dialog')
    await noOverflow(preview)
    pendingStatus = Promise.withResolvers()
    await button(modal, 'Instagram').click()
    await modal.getByText('Checking…').waitFor()
    assert.deepEqual(await cookieLayout(modal), layout, 'Platform change moved the dialog')
    pendingStatus.resolve()
    await button(modal, 'Choose cookies.txt').waitFor()
    assert.deepEqual(await cookieLayout(modal), layout, 'Import actions moved the dialog')
    const signIn = button(modal, 'Sign in to Instagram')
    await signIn.focus()
    await preview.keyboard.press('Enter')
    assert.equal(await modal.getByRole('link', { name: 'Sign in on this device' }).getAttribute('href'), 'https://www.instagram.com/accounts/login/')
    assert.deepEqual(await cookieLayout(modal), layout, 'Sign-in options moved the dialog')
    await preview.keyboard.press('Enter')
    await signIn.evaluate(el => el.blur())
    await noOverflow(preview)
    await shot(preview, engine + '-' + width + '-cookies')
    await button(modal, 'Paste text').click()
    assert.deepEqual(await cookieLayout(modal), layout, 'Paste field moved the dialog')
    await modal.getByRole('textbox').fill(sample('instagram.com'))
    await button(modal, 'Import cookies').waitFor()
    assert.deepEqual(await cookieLayout(modal), layout, 'File selection moved the dialog')
    await button(modal, 'Facebook').click()
    await button(modal, 'Choose cookies.txt').waitFor()
    assert.equal(await button(modal, 'Import cookies').count(), 0)
    await button(modal, 'Close dialog').click()
    await section.getByRole('button', { name: /^Saved/ }).click()
    assert.equal(await section.getByRole('article').count(), 4)
    await button(section, 'Search downloads').click()
    await section.getByRole('searchbox').fill('piano')
    assert.equal(await section.getByRole('article').count(), 1)
    await section.getByRole('searchbox').fill('no match')
    await button(section, 'Show all downloads').click()
    await section.getByRole('button', { name: /^Failed/ }).click()
    await button(section, 'Session cookies').click()
    await modal.getByText('Saved', { exact: true }).waitFor()
    await button(modal, 'Close dialog').click()
    await button(section, 'Retry').click()
    await button(section, 'Show all downloads').waitFor()
    assert.ok(resumed.endsWith('/api/jobs/job-3/resume'))
    await button(section, 'Show all downloads').click()
    const firstRow = section.getByRole('article').first()
    const beforeError = await topOf(firstRow)
    failed = true
    await button(section, 'Refresh downloads').click()
    await section.getByRole('alert').waitFor()
    assert.equal(await topOf(firstRow), beforeError, 'A refresh failure moved download rows')
    assert.equal(await section.getByRole('article').count(), 8)
    failed = false
    await button(section, 'Retry').click()
    await section.getByRole('alert').waitFor({ state: 'detached' })
    assert.equal(await topOf(firstRow), beforeError, 'Retry moved download rows')
    await noOverflow(preview)
    await preview.close()
    assert.deepEqual(issues, [])
    console.log(engine, width, 'download filters, history links, retry, cookie selection and error recovery passed')
  }
})
