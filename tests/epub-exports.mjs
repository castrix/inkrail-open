// node --import tsx --test tests/epub-exports.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, writeFile, readFile, rm, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { ZipReader, Uint8ArrayReader, TextWriter } from '@zip.js/zip.js'

test('EPUB saves share a background job and only reuse complete, current books', async t => {
  const root = await mkdtemp(resolve(tmpdir(), 'inkrail-epub-test-'))
  const database = resolve(root, 'isolated.db')
  await writeFile(database, '')
  process.env.DATA_DIR = root
  process.env.DATABASE_URL = 'file:' + database.replaceAll('\\', '/')
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js','db','push','--skip-generate'], {windowsHide:true})
  const { default: prisma } = await import('../server/lib/prisma.ts')
  t.after(async () => {
    await prisma.$disconnect()
    await rm(root, {recursive:true, force:true, maxRetries:3, retryDelay:100})
  })
  const { ensureEpubs, epubFile } = await import('../server/services/epub-exports.ts')
  const base = 'https://example.invalid/'
  const slug = 'train'
  const chapter = i => ({
    position:i, sourceChapterId:String(i), sourceUrl:base+i, titleOriginal:'Chapter '+i,
    sourcePath:resolve(root, i+'.md'), scrapeStatus:'COMPLETED'
  })
  const add = (slug, mediaType = 'NOVEL') => prisma.novel.create({data:{
    slug, mediaType, sourceNovelId:slug, sourceUrl:base+slug, indexUrl:base+slug, titleOriginal:'A & B'
  }})
  const novel = await add(slug)
  await add('picture', 'MANGA')
  const chapters = Array.from({length:28}, (_,i) => ({...chapter(i+1), novelId:novel.id}))
  await Promise.all(chapters.map(c => writeFile(c.sourcePath, '# Chapter '+c.position+'\n\nOriginal & <text> '+c.position)))
  const [empty, unknown, manga] = await ensureEpubs([slug,'unknown','picture'])
  assert.equal(empty.status.phase,'incomplete')
  assert.equal(unknown.status.phase,'missing')
  assert.equal(manga.status.phase,'missing')
  await assert.rejects(epubFile('picture'), {statusCode:404})
  await prisma.chapter.createMany({data:chapters})
  const first = await prisma.chapter.findFirst({where:{novelId:novel.id,position:1}})
  const [a,b] = await Promise.all([ensureEpubs([slug]),ensureEpubs([slug])])
  assert.equal(a[0], b[0])
  assert.ok(a[0].pending)
  const original = await epubFile(slug)
  assert.equal(original.file, a[0].file)
  assert.deepEqual(a[0].status, {slug, phase:'ready', done:28, total:28, bytes:original.bytes})
  assert.ok(!(await ensureEpubs([slug]))[0].pending)
  const entries = async result => {
    const bytes = await readFile(result.file)
    assert.equal(bytes.length,result.bytes)
    const reader = new ZipReader(new Uint8ArrayReader(bytes), {useWebWorkers:false})
    const items = await reader.getEntries()
    assert.equal(items[0].filename,'mimetype')
    assert.equal(items[0].compressionMethod,0)
    const text = async name => items.find(item => item.filename === name).getData(new TextWriter())
    assert.equal(await text('mimetype'),'application/epub+zip')
    const resultText = [await text('ch1.xhtml'),await text('ch28.xhtml'),await text('book.opf')]
    await reader.close()
    return resultText
  }
  const [chapter1,chapter28,metadata] = await entries(original)
  assert.match(chapter1, /Original &amp; &lt;text&gt; 1/)
  assert.match(chapter28, /Original &amp; &lt;text&gt; 28/)
  assert.match(metadata,/A &amp; B/)
  const outputPath = resolve(root,'translation.md')
  await writeFile(outputPath, '# Translated\n\nIndonesian text')
  await prisma.translation.create({data:{chapterId:first.id, targetLanguage:'id',status:'TRANSLATED',outputPath}})
  const translated = await epubFile(slug)
  assert.notEqual(translated.file, original.file)
  assert.match((await entries(translated))[0], /Indonesian text/)
  await prisma.novel.update({where:{slug},data:{titleTranslated:'The Train'}})
  const renamed = await epubFile(slug)
  assert.notEqual(renamed.file, translated.file)
  assert.match((await entries(renamed))[2], /The Train/)
  await prisma.novel.update({where:{slug},data:{description:'New description'}})
  assert.deepEqual(await epubFile(slug), renamed)

  await prisma.chapter.update({where:{id:first.id},data:{scrapeStatus:'PENDING'}})
  await assert.rejects(epubFile(slug), err => err.statusCode === 409 && err.data.ready === 27)
  const worker = await prisma.scrapeJob.create({data:{novelId:novel.id,type:'SCRAPE_CHAPTERS',status:'RUNNING'}})
  const [incomplete] = await ensureEpubs([slug])
  assert.deepEqual(incomplete.status,{slug,phase:'incomplete',done:27,total:28,downloading:true})
  await prisma.chapter.update({where:{id:first.id},data:{scrapeStatus:'COMPLETED'}})
  await prisma.scrapeJob.update({where:{id:worker.id},data:{status:'COMPLETED'}})
  // No status requests until the background watcher has had time to build.
  await delay(5600)
  const [recovered] = await ensureEpubs([slug])
  assert.equal(recovered.status.phase, 'ready')
  assert.notEqual(recovered.file, renamed.file)
  await utimes(recovered.file,new Date(0),new Date(0))
  const [expired] = await ensureEpubs([slug])
  assert.ok(expired.pending)
  await expired.pending
  assert.equal(expired.status.phase,'ready')

  const extra = chapter(29)
  await prisma.chapter.create({data:{...extra,novelId:novel.id}})
  const [failure] = await ensureEpubs([slug])
  await failure.pending
  assert.equal(failure.status.phase,'failed')
  assert.equal(failure.status.message.includes(root),false)
  assert.equal((await ensureEpubs([slug]))[0].pending,undefined)
  await writeFile(extra.sourcePath,'# Last\n\nEnd.')
  const [retry] = await ensureEpubs([slug],true)
  await retry.pending
  assert.equal(retry.status.phase,'ready')
  assert.equal(retry.status.total,29)
  assert.notEqual(retry.file, renamed.file)
})
