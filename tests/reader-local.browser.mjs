// node tests/reader-local.browser.mjs .output
// A disposable library exercises the real Nitro routes, database and image loader.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHash, randomUUID } from 'node:crypto'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { PrismaClient } from '@prisma/client'
import { chromium, webkit } from 'playwright'
import sharp from 'sharp'

const build = process.argv[2]
const base = { sourceUrl: 'https://example.invalid/', indexUrl: 'https://example.invalid/', tagsJson: '[]' }
const reader = '/manga/strips/read?chapter=12'
const source = 'tachi-kei.1024'
const originalTitle = 'Keeper of the Southern Lighthouse'
const translatedTitle = 'Penjaga Menara Lonceng Pesisir Selatan'

async function seed(db, root) {
  const dir = join(root, 'library', 'strips--' + source + '-' + createHash('sha256').update('1').digest('hex').slice(0, 20))
  await mkdir(dir, { recursive: true })
  const image = join(dir, 'sample.webp')
  await sharp({ create: { width: 120, height: 1500, channels: 3, background: '#326052' } }).webp().toFile(image)
  const cover = join(dir, 'short.webp')
  await sharp({ create: { width: 1724, height: 1500, channels: 3, background: '#625334' } }).webp().toFile(cover)
  const chapters = ['12','123'].map((id, i) => ({
    sourceChapterId: id, position: i + 1, titleOriginal: 'Chapter ' + (i + 1), sourcePageIds: []
  }))
  await writeFile(join(dir, 'manga-chapters.json'), JSON.stringify({ mangaChapters: chapters, pages: [] }))
  await db.novel.create({ data: {
    ...base, id: 'comic', slug: 'strips', titleOriginal: 'Strips', sourceSite: source, sourceNovelId: '1',
    mediaType: 'MANGA', coverPath: image
  } })
  await db.mangaPage.createMany({ data: chapters.flatMap((ch, i) => Array.from({ length: 14 }, (_, j) => ({
    novelId: 'comic', id: 'image-' + i + '-' + j, position: i * 14 + j + 1,
    sourcePageId: 'c' + ch.sourceChapterId + '.p' + (j + 1), sourceUrl: base.sourceUrl,
    downloadStatus: i === 1 && j === 13 ? 'FAILED' : 'COMPLETED', imagePath: i === 1 && j === 13 ? null : j === 0 ? cover : image
  }))) })
  await db.novel.create({ data: {
    ...base, id: 'gallery', slug: 'gallery', titleOriginal: 'Gallery', sourceSite: 'archive', sourceNovelId: '3',
    mediaType: 'MANGA', coverPath: image, mangaPages: { create: {
      id: 'preview', position: 1, sourcePageId:'saved.webp', sourceUrl: base.sourceUrl, downloadStatus:'COMPLETED',
      downloadedAt: new Date(), imagePath:image
    } }
  } })
  const text = join(root, 'chapter.md')
  await writeFile(text, '# The train\n\nKiara looked up.\n\nThe villagers greeted the ' + originalTitle + ' on the station platform.\n\n' +
    'Kiara watched the city lights across the river.\n\n'.repeat(98))
  await db.novel.create({ data: { ...base, id: 'story', slug: 'story', titleOriginal: 'Story', sourceNovelId: '2' } })
  await db.chapter.createMany({ data: [1,2,3,4,5].map(n => ({
    novelId: 'story', id: 'ch' + n, sourceChapterId: String(n), sourceUrl: base.sourceUrl,
    titleOriginal: 'Chapter ' + n, position: n, sourcePath: text, scrapeStatus: 'COMPLETED'
  })) })
  const translation = join(root, 'translated.md')
  await writeFile(translation, '# Kereta\n\nKiara mendongak.\n\nSetibanya di stasiun, ' + translatedTitle + ' disambut oleh penduduk desa.\n\n' +
    'Kiara memandangi lampu kota di seberang sungai.\n\n'.repeat(98))
  await db.translation.create({ data: { chapterId:'ch4', targetLanguage:'id', status:'APPROVED', outputPath:translation } })
  await db.readingProgress.create({data:{novelId:'story',chapterId:'ch3',position:1}})
  await db.encyclopediaEntry.create({ data: {
    id: 'hero', novelId: 'story', firstChapterId: 'ch1', firstPosition: 1, type: 'CHARACTER', originalName: 'Kiara',
    aliasesJson: JSON.stringify([originalTitle, translatedTitle])
  } })
  await db.encyclopediaMention.createMany({ data: [1,2,3,4,5].map(n => ({
    entryId:'hero', chapterId: 'ch' + n, chapterPosition: n, description: 'Appearance ' + n
  })) })
  await db.characterVisualProfile.create({ data: {
    id: 'profile', novelId:'story', entryId:'hero', firstPosition:1, lastPosition:5, evidenceThroughPosition:5
  } })
  await db.characterSkin.createMany({ data: [1,2,3,4,5].map(n => ({
    id:'look'+n, profileId:'profile', introducedAtPosition:n, prompt:'test fixture',
    imagePath:image, fullBodyPath:image, status:n===3?'PROPOSED':'APPROVED'
  })) })
}

// Model a partial chapter deleted after canceling, while another chapter
// of that title is still queued. Keep these files separate from reader tests.
async function canceledChapter(page, origin, root, db, engine) {
  const slug = 'canceled-' + engine, sourceNovelId = engine === 'webkit' ? '51' : '52'
  const dir = join(root, 'library', slug + '--' + source + '-' + createHash('sha256').update(sourceNovelId).digest('hex').slice(0, 20))
  await mkdir(join(dir,'pages'), { recursive:true })
  const chapters = Array.from({length:353}, (_, i) => ({
    sourceChapterId: String(i+1), position:i+1, titleOriginal:'Chapter '+i, sourcePageIds:[]
  }))
  await writeFile(join(dir,'manga-chapters.json'),JSON.stringify({ mangaChapters:chapters, pages:[] }))
  const {id:novelId} = await db.novel.create({ data:{...base,slug,sourceNovelId,sourceSite:source,mediaType:'MANGA',titleOriginal:'After cancellation'} })
  const pages = []
  for (const [chapter, total, saved] of [[350,22,18],[351,21,0],[352,24,7]]) {
    for (let n=1;n<=total;n++) {
      const position=pages.length+1, done=n<=saved
      const imagePath=done?join(dir,'pages',String(position).padStart(6,'0')+'.webp'):null
      if (imagePath) await writeFile(imagePath,'test-page')
      pages.push({ novelId, sourcePageId:'c'+(chapter+1)+'.p'+n, position, imagePath, sourceUrl:base.sourceUrl,
        downloadStatus:done?'COMPLETED':chapter===351?'NOT_DOWNLOADED':'PENDING' })
    }
  }
  await db.mangaPage.createMany({data:pages})
  const job = (n,status,progress,total)=>db.scrapeJob.create({data:{
    novelId,type:'DOWNLOAD_MANGA',payload:JSON.stringify({tachiyomiChapter:String(n+1)}),status,progress,total
  }})
  await job(350,'CANCELED',18,22)
  const waiting = await job(352,'PENDING',7,24)
  const row=n=>page.locator('.manga-row').filter({has:page.locator('a[href$="?chapter='+(n+1)+'"]')})
  const remove=n=>page.getByRole('button',{name:'Delete download for Chapter '+n,exact:true})
  const download=n=>page.getByRole('button',{name:'Download Chapter '+n,exact:true})
  const confirm=()=>page.getByRole('dialog').getByRole('button',{name:'Delete downloads',exact:true}).tap()
  const idle=async n=>{
    await download(n).waitFor()
    assert.equal(await download(n).isEnabled(),true)
    assert.doesNotMatch(await row(n).innerText(),/Queued|Downloading|Stopping|Paused/)
  }
  await page.goto(origin+'/manga/'+slug)
  await page.waitForFunction(()=>document.querySelector('#__nuxt')?.__vue_app__?.config.globalProperties.$nuxt?.isHydrating === false)
  await idle(350)
  assert.equal(await remove(352).isDisabled(),true)
  assert.match(await row(352).innerText(),/Queued · 7\/24/)
  await remove(350).tap()
  await confirm()
  await row(350).getByText('0/22 pages downloaded',{exact:true}).waitFor()
  await idle(350)
  assert.equal(await db.mangaPage.count({where:{novelId,sourcePageId:{startsWith:'c351.p'},downloadStatus:'NOT_DOWNLOADED'}}),22)
  assert.equal(await db.mangaPage.count({where:{novelId,downloadStatus:'COMPLETED'}}),7)
  const queue=await (await page.request.get(origin+'/api/jobs?category=manga')).json()
  const target=queue.items.find(item=>item.id===waiting.id)
  const stopped=await page.request.post(origin+'/api/jobs/cancel',{data:{id:target.id,key:target.cancelKey,category:'manga'}})
  assert.equal(stopped.status(),200)
  await idle(352) // real polling must release the lock without a page reload
  await remove(352).tap()
  await confirm()
  await row(352).getByText('0/24 pages downloaded',{exact:true}).waitFor()
  await page.reload()
  for (const n of [350,351,352]) await idle(n)
  assert.equal(await db.mangaPage.count({where:{novelId,downloadStatus:'NOT_DOWNLOADED'}}),67)
  assert.equal(await db.scrapeJob.count({where:{novelId,status:{not:'CANCELED'}}}),0)
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
}

// Compare the wrapped term with an identical paragraph made of unmarked text.
// A button can report a wrapping text range even though the button itself
// takes the entire line and pushes the rest of the sentence below it.
async function inlineGeometry(term) {
  const result = await term.evaluate(element => {
    const paragraph = element.closest('p')
    const plain = paragraph.cloneNode(false)
    plain.textContent = paragraph.textContent
    plain.style.cssText = 'position:absolute;visibility:hidden;margin:0;width:' + paragraph.getBoundingClientRect().width + 'px'
    paragraph.after(plain)
    const start = plain.textContent.indexOf(element.textContent)
    const range = document.createRange()
    range.setStart(plain.firstChild, start)
    range.setEnd(plain.firstChild, start + element.textContent.length)
    const lines = (node, parent) => {
      const box = parent.getBoundingClientRect()
      return Array.from(node.getClientRects(), r => [r.left - box.left, r.top - box.top, r.width])
    }
    const expected = lines(range, plain)
    const actual = lines(element, paragraph)
    plain.remove()
    return { expected, actual }
  })
  assert.ok(result.expected.length > 1, 'The test term should cross a line break')
  assert.equal(result.actual.length, result.expected.length, JSON.stringify(result))
  for (const [i, line] of result.actual.entries()) {
    assert.ok(line.every((v,j) => Math.abs(v - result.expected[i][j]) < 1.5), JSON.stringify(result))
  }
}

async function checkNovelDictionary(page) {
  const nav = page.getByRole('navigation',{name:'Novel sections'})
  const dictionary = nav.getByRole('button',{name:/dictionary/i})
  const chapters = nav.getByRole('button',{name:/chapters/i})
  const type = page.getByLabel('Filter dictionary by type')
  const card = page.locator('.wiki-card').first()
  const actions = page.getByRole('group',{name:'Novel actions'})
  const shared = async () => {
    assert.ok(await actions.isVisible())
    assert.equal(await actions.locator('[data-title-download]').count(),1)
    assert.ok(await actions.getByRole('button',{name:'Sync and download new chapters'}).isVisible())
    assert.ok(await actions.evaluate(el=>el.nextElementSibling?.matches('nav.book-tabs')))
  }
  await shared()
  await dictionary.click()
  await card.waitFor()
  await shared()
  await actions.locator('.chapter-tally summary').click()
  await actions.getByRole('status').waitFor()
  await page.locator('.overview h1').click()
  assert.equal(await actions.locator('details[open]').count(),0)
  assert.equal(await page.getByRole('searchbox',{name:'Search chapters'}).count(),0)
  assert.deepEqual(await type.locator('option').evaluateAll(opts=>opts.map(o=>o.value)),
    ['ALL','CHARACTER','PLACE','MONSTER','SECT','ORGANIZATION','TECHNIQUE'])
  await type.selectOption('PLACE')
  assert.equal(await card.count(),0)
  await page.getByRole('button',{name:'Clear filters'}).click()
  await page.getByRole('searchbox',{name:'Search dictionary'}).fill('Kiara')
  await page.getByRole('button',{name:'Grid view'}).click()
  assert.match(await card.innerText(),/Appearance 3/)
  assert.doesNotMatch(await card.innerText(),/Appearance [45]/)
  await card.click()
  const dialog=page.getByRole('dialog')
  await dialog.locator('.option').first().click()
  assert.doesNotMatch(await dialog.innerText(),/Appearance [45]/)
  await dialog.getByRole('button',{name:'Close reference'}).click()
  assert.match(await card.locator('img').getAttribute('src'),/look1\/image/)
  await chapters.click()
  await page.getByRole('searchbox',{name:'Search chapters'}).waitFor()
  await shared()
  // Opening the tab again keeps the cards on screen while checking progress.
  // Let both responses arrive before the next hard navigation destroys this page.
  const refreshed = ['reference','reference-status'].map(endpoint =>
    page.waitForResponse(response => response.url().endsWith('/' + endpoint) && response.ok())
      .then(response => response.finished()))
  await dictionary.click()
  await Promise.all(refreshed)
  await card.waitFor()
  assert.equal(await page.getByRole('button',{name:'Grid view'}).getAttribute('aria-pressed'),'true')
  await page.getByRole('button',{name:'List view'}).click()
  await card.click()
  await dialog.locator('.auto').click()
  await dialog.getByRole('button',{name:'Close reference'}).click()
  assert.match(await card.locator('img').getAttribute('src'),/look2\/image/)
}

async function checkDictionary(page) {
  const entry = page.getByRole('dialog')
  const close = async () => {
    await entry.getByText('Appearance 3', { exact:true }).first().waitFor()
    assert.equal(await entry.locator('summary,details').count(),0)
    assert.doesNotMatch(await entry.innerText(),/First seen|Last seen|Last known status|First introduction/i)
    await entry.getByRole('button', {name:'Close reference'}).click()
    await entry.waitFor({state:'hidden'})
  }
  const paragraph = page.locator('[data-reader-paragraph="1"]')
  const translated = paragraph.getByRole('button', {name:translatedTitle, exact:true})
  await inlineGeometry(translated)
  await paragraph.evaluate(p => p.scrollIntoView({block:'start'}))
  await page.locator('.chapter-page > header.pointer-events-none').waitFor({state:'attached'})
  const [x,y] = await translated.evaluate(term => {
    const rect = Array.from(term.getClientRects()).at(-1)
    return [rect.left + rect.width / 2, rect.top + rect.height / 2]
  })
  await page.touchscreen.tap(x,y)
  const picker=entry.getByRole('group',{name:'Display skin'})
  await picker.waitFor()
  assert.equal(await picker.locator('.option').count(),2)
  await picker.locator('.option').first().click()
  assert.match(await entry.locator('.portrait img').getAttribute('src'),/look1\/image/)
  await close()
  await page.locator('[data-reader-paragraph="0"]').getByRole('button', {name:'Kiara',exact:true}).press('Enter')
  await picker.waitFor()
  assert.equal(await picker.locator('.option').first().getAttribute('aria-pressed'),'true')
  await entry.getByRole('button',{name:'View full body'}).click()
  assert.match(await entry.locator('.artwork').getAttribute('src'),/look1\/image\?view=full/)
  await picker.locator('.auto').click()
  assert.match(await entry.locator('.artwork').getAttribute('src'),/look2\/image\?view=full/)
  await entry.getByRole('button',{name:'Back to reference'}).click()
  await close()
  await page.getByLabel('Reading mode').selectOption('source')
  const original = paragraph.getByRole('button', {name:originalTitle, exact:true})
  await inlineGeometry(original)
  await original.press('Space')
  await close()
  await page.getByLabel('Reading mode').selectOption('parallel')
  await inlineGeometry(original)
  await inlineGeometry(translated)

  // Rotating after scrolling should leave the visible mode controls usable.
  const viewport = page.viewportSize()
  await page.evaluate(() => { document.activeElement?.blur(); window.scrollBy(0, innerHeight) })
  await page.locator('.chapter-page > header.pointer-events-none').waitFor({state:'attached'})
  await page.setViewportSize({width:viewport.height,height:viewport.width})
  const source = page.getByRole('button',{name:'Original',exact:true})
  await source.click()
  assert.equal(await source.getAttribute('aria-pressed'),'true')
  await page.setViewportSize(viewport)
}

test('local reading on the HTTP phone origin', { skip: !build, timeout: 120000 }, async t => {
  assert.match(build, /^(?:\.output|iris\d+|verify-\d+|ai-router-\d+)$/)
  const folder = build === '.output' ? resolve(build) : resolve('work', build)
  const root = await mkdtemp(join(tmpdir(), 'inkrail-reader-'))
  const net = createServer()
  net.listen(0, '127.0.0.1')
  await once(net, 'listening')
  const port = String(net.address().port)
  await new Promise(done => net.close(done))
  const origin = 'http://127.0.0.1:' + port
  const env = { ...process.env, HOST:'127.0.0.1', NITRO_HOST:'127.0.0.1', PORT:port, NITRO_PORT:port,
    DATABASE_URL:'file:' + join(root, 'reader.db').replaceAll('\\','/'), DATA_DIR:root, NUXT_DATA_DIR:root,
    INKRAIL_DISABLE_BACKGROUND_JOBS:'true', INKRAIL_WORKER_TOKEN:randomUUID(), CHECKPOINT_DISABLE:'1',
    SCRAPER_DNS_ENABLED:'false', NUXT_AUTH_BYPASS:'true', AUTH_BYPASS:'true', INKRAIL_BAIDU_ADAPTER:'off', BAIDUPCS_GO_CONFIG_DIR:root }
  for (const key of Object.keys(env)) if (key.startsWith('INKRAIL_R2_')) delete env[key]
  let server
  const db = new PrismaClient({ datasourceUrl: env.DATABASE_URL })
  try {
    await writeFile(join(root,'reader.db'), '')
    execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'db', 'push', '--skip-generate'], { env, windowsHide:true, stdio:'pipe' })
    await seed(db, root)
    server = spawn(process.execPath, [join(folder,'server/index.mjs')], { env, windowsHide:true, stdio:['ignore','ignore','inherit'] })
    for (let i=0; i<150; i++) {
      assert.equal(server.exitCode, null)
      if (await fetch(origin+'/api/features').then(res => res.ok, () => false)) break
      await wait(100)
    }
    await t.test('a saved alias requires evidence in consistent mode and remains available in Legacy',async()=>{
      const entries=async()=> (await (await fetch(origin+'/api/chapters/ch4?reader=1')).json()).entities
      const [consistent]=await entries()
      assert.equal(consistent.throughPosition,3)
      assert.equal(consistent.aliases.includes(translatedTitle),false)
      // Exercise the original long-title alias fixture with the Legacy switch.
      const mode=await fetch(origin+'/api/settings/translation',{method:'POST',
        headers:{origin,'x-inkrail-agents':'1','content-type':'application/json'},body:JSON.stringify({mode:'legacy'})})
      assert.equal(mode.status,200)
      assert.equal((await entries())[0].aliases.includes(translatedTitle),true)
    })
    await t.test('metadata, gzip and bounded spoiler-safe history', async () => {
      for (const path of [reader, '/novels/story/chapters/ch4', '/api/manga/reader/strips?chapter=12', '/api/chapters/ch4?reader=1']) {
        const response = await fetch(origin + path, { headers: { 'accept-encoding': 'gzip' } })
        assert.equal(response.status, 200, path)
        assert.equal(response.headers.get('content-encoding'), 'gzip', path)
        assert.match(response.headers.get('vary') || '', /accept-encoding/i)
        const body = await response.text()
        if (path.startsWith('/novels/')) assert.match(body, /data-reader-paragraph="0"/)
        if (path.startsWith('/api/chapters/')) {
          const entry = JSON.parse(body).entities[0]
          assert.equal(entry.firstIntroduction.description, 'Appearance 1')
          assert.equal(entry.lastAppearanceBeforeChapter.description, 'Appearance 3')
          assert.equal(entry.mentionedHere, true)
          assert.match(entry.avatarUrl, /look2\/image\?v=\d+/)
          assert.deepEqual(entry.skinChoices.map(s=>s.id),['look1','look2'])
          assert.match(entry.fullBodyImageUrl, /look2\/image\?view=full/)
        }
        if (path.startsWith('/api/manga/')) {
          const data = JSON.parse(body)
          assert.equal(data.pages.length,14)
          assert.equal(data.pages[9].sourcePageId,'c12.p10')
          assert.deepEqual(data.mangaChapters[1].sourcePageIds, [])
        }
      }
      const r = await fetch(origin + '/api/manga/strips?compact=1', { headers: { 'accept-encoding': 'gzip;q=0' } })
      assert.equal(r.headers.get('content-encoding'), null)
      const index = await r.json()
      assert.deepEqual(index.mangaChapters.map(c => c.saved), [14,13])
      assert.equal(index.mangaPages.length, 1)
      assert.equal(index.mangaPages[0].downloadStatus, 'FAILED')
      const full = await (await fetch(origin + '/api/manga/strips')).json()
      assert.equal(full.mangaPages.length, 28)
      assert.deepEqual(full.mangaChapters, index.mangaChapters)
    })
    for (const engine of [webkit, chromium]) await t.test(engine.name() + ' reads, resumes, cancels and deletes without stale queue state', async () => {
      const browser = await engine.launch()
      try {
        const page = await browser.newPage({ viewport:{ width:402,height:874 }, isMobile:true, hasTouch:true, serviceWorkers:'block' })
        page.setDefaultTimeout(9000)
        const errors = [], requests = [], navigations = []
        page.on('pageerror', e => errors.push(e.message))
        page.on('console', m => { if (/hydration.*(mismatch|error)/i.test(m.text())) errors.push(m.text()) })
        page.on('request', request => {
          const url = new URL(request.url())
          if (['/api/manga/reader/strips','/api/manga/strips'].includes(url.pathname)) navigations.push(url.pathname)
          if (url.pathname.startsWith('/api/manga/pages/')) requests.push(url.pathname.split('/')[4])
        })
        const hydrate = () => page.waitForFunction(() => document.querySelector('#__nuxt')?.__vue_app__?.config.globalProperties.$nuxt?.isHydrating === false)
        const loaded = n => page.waitForFunction(n => document.querySelector('.comic-reader img[alt="Page '+n+'"]')?.naturalHeight === 1500, n)
        await page.goto(origin + '/manga/strips')
        await hydrate()
        await page.getByRole('button',{name:'Delete download for Chapter 1',exact:true}).waitFor()
        await page.getByRole('button',{name:'Download Chapter 2',exact:true}).waitFor()
        navigations.length = 0
        await page.locator('.manga-row a[href$="?chapter=12"]').tap()
        await loaded(1)
        await page.waitForTimeout(400)
        assert.deepEqual([...new Set(requests)].sort(), ['image-0-0','image-0-1','image-0-2'])
        await page.getByRole('button',{name:'Next page'}).tap()
        await loaded(2)
        await page.getByRole('button',{name:'Webtoon',exact:true}).tap()
        await page.locator('[data-index="1"] img').waitFor()
        await loaded(2)
        await page.waitForFunction(() => Math.abs(document.querySelector('[data-index="1"]').getBoundingClientRect().top) <= 2)
        await page.locator('select[aria-label=Chapter]').selectOption('1')
        await page.waitForURL(/chapter=123/)
        await page.waitForFunction(() => document.querySelector('.comic-reader img[alt="Page 1"]')?.src.includes('image-1-0'))
        await loaded(1)
        await loaded(2)
        await page.evaluate(() => window.scrollTo(0, 650))
        await page.waitForFunction(() => new URL(location.href).searchParams.get('page') === '2')
        await loaded(3)
        await page.evaluate(() => window.scrollTo(0, 0))
        await page.waitForFunction(() => new URL(location.href).searchParams.get('page') === '1')
        await page.locator('.comic-reader header a').tap()
        await page.getByText(/Continue · Chapter 2 · Page 1/).waitFor()
        assert.deepEqual(navigations, ['/api/manga/reader/strips','/api/manga/reader/strips','/api/manga/strips'])
        assert.equal(await page.locator('main').count(), 1)
        await page.goto(origin + '/novels/story')
        await hydrate()
        await checkNovelDictionary(page)
        await page.goto(origin + '/novels/story/chapters/ch4')
        await hydrate()
        await checkDictionary(page)
        await page.goto(origin + '/manga/gallery')
        await hydrate()
        const preview = page.locator('#gallery-page-previews img[alt="Page 1"]')
        await preview.scrollIntoViewIfNeeded()
        await page.waitForFunction(() => document.querySelector('#gallery-page-previews img')?.naturalWidth === 120)
        const previewUrl = await preview.getAttribute('src')
        await preview.tap()
        await loaded(1)
        assert.equal(await page.locator('.comic-reader img[alt="Page 1"]').getAttribute('src'), previewUrl)
        await canceledChapter(page, origin, root, db, engine.name())
        assert.deepEqual(errors, [])
      } finally { await browser.close() }
    })
  } finally {
    if (server && server.exitCode === null) { server.kill(); await once(server, 'exit') }
    await db.$disconnect()
    await rm(root, { recursive:true, force:true, maxRetries:4, retryDelay:250 })
  }
})
