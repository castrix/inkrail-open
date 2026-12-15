// Run real directory sync, SQLite queue and title translation handlers. Only the
// remote catalog and the agent's returned text are stand-ins.
import test from 'node:test'
import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('novel metadata survives daily sync and in-flight updates', async t => {
  const root = await mkdtemp(join(tmpdir(), 'inkrail-metadata-'))
  const dbFile = join(root, 'fixture.db')
  Object.assign(process.env, { DATABASE_URL:'file:' + dbFile.replaceAll('\\','/'), DATA_DIR:root,
    INKRAIL_ENABLE_TRANSLATION:'true', INKRAIL_DISABLE_BACKGROUND_JOBS:'true', INKRAIL_CORE_URL:'' })
  await writeFile(dbFile, '')
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js','db','push','--skip-generate'], { windowsHide:true, stdio:'pipe' })
  const { default:db } = await import('../server/lib/prisma.ts')
  const { codexWorker } = await import('../server/services/codex-app-server.ts')
  const { metadataInput, metadataKey, metadataStatus, queueMetadata, translationFile, upgradeTranslation } =
    await import('../server/services/novel-metadata.ts')
  const { processMetadataJob } = await import('../server/services/translate-novel-metadata.ts')
  const { syncSourceDirectory } = await import('../server/services/scraper.ts')
  const { writeAtomic } = await import('../server/services/storage.ts')

  const agent = codexWorker.run
  const manager = globalThis.extensionManager
  t.after(async () => {
    codexWorker.run = agent
    globalThis.extensionManager = manager
    await db.$disconnect()
    await rm(root, { recursive:true, force:true, maxRetries:4, retryDelay:200 })
  })
  const source = 'fixture'
  const indexUrl = 'https://example.org/book'
  const book = {
    titleOriginal:'夜晚的火車', author:'王小明', category:'奇幻', description:'月台', sourceUrl:indexUrl, indexUrl,
    sourceNovelId:'train', wordCountLabel:'12.09萬字', sourceStatus:'連載', tags:['火車']
  }
  const translated = { title:'Kereta Malam', author:'Wang Xiaoming', category:'Fantasi', description:'Peron',
    wordCountLabel:'120.900 kata', sourceStatus:'Berlanjut', tags:['Kereta'] }
  globalThis.extensionManager = {
    source: async () => ({ manifest:{ id:source, mediaType:'NOVEL', sourceLanguage:'zh-Hant', version:'1' },
      publisher:'fixture', repositories:[] }),
    invoke: async (name, method) => {
      assert.equal(name, source)
      if (method === 'metadata') return { ...book }
      assert.equal(method, 'chapters')
      return { complete:true, expectedCount:0, chapters:[] }
    }
  }
  const sync = async data => {
    Object.assign(book, data)
    globalThis.inkrailSourceSearchCache.clear()
    await syncSourceDirectory(source, book.sourceNovelId)
    return db.novel.findFirstOrThrow()
  }
  const getJob = () => db.scrapeJob.findFirstOrThrow({ where:{ type:'TRANSLATE_METADATA' } })
  const jobCount = () => db.scrapeJob.count({ where:{ type:'TRANSLATE_METADATA' } })
  const original = await sync({})
  await db.novel.update({ where:{ id:original.id }, data:{ titleTranslated:translated.title } })
  const file = translationFile(original)
  const key = createHash('sha256').update(JSON.stringify(['id-v1', original.sourceLanguage, metadataInput(original)])).digest('hex')
  await writeAtomic(file, JSON.stringify({ novelId:original.id, key, result:translated }))
  assert.equal((await metadataStatus(original)).status, 'READY')
  assert.equal(await upgradeTranslation(original, { ...original, description:'Different' }), false)

  const longer = await sync({ wordCountLabel:'12.12萬字' })
  assert.equal(JSON.parse(await readFile(file, 'utf8')).key, metadataKey(longer))
  const finished = await sync({ wordCountLabel:'12.20萬字', sourceStatus:'全本' })
  const current = { ...translated, wordCountLabel:'122.000 karakter', sourceStatus:'Tamat' }
  assert.deepEqual(await metadataStatus(finished), { status:'READY', result:current })
  assert.deepEqual(await queueMetadata(finished, true), { status:'READY', result:current })
  assert.equal(await jobCount(), 0)

  const changed = await sync({ description:'車站' })
  assert.deepEqual(await metadataStatus(changed), { status:'PENDING', result:current })
  assert.deepEqual(await queueMetadata(changed, true), { status:'PENDING', result:current })
  const job = await getJob()
  codexWorker.run = async ({ prompt }) => {
    assert.ok(prompt.includes('車站'))
    assert.ok(!prompt.includes('12.20萬字'))
    const newest = await sync({ wordCountLabel:'12.25萬字' })
    assert.deepEqual(await metadataStatus(newest), { status:'RUNNING', result:{ ...current, wordCountLabel:'122.500 karakter' } })
    return { text:JSON.stringify({ ...translated, description:'Stasiun' }) }
  }
  await processMetadataJob(job.id)
  const latest = await db.novel.findFirstOrThrow()
  assert.equal(await jobCount(), 1)
  assert.equal((await getJob()).status, 'COMPLETED')
  assert.deepEqual(await metadataStatus(latest), { status:'READY', result:{ ...current, description:'Stasiun', wordCountLabel:'122.500 karakter' } })
  assert.equal(latest.titleOriginal, original.titleOriginal)
  assert.equal(latest.titleTranslated, translated.title)

  await sync({ description:'雨天' })
  const pending = await db.scrapeJob.findFirstOrThrow({ where:{ status:'PENDING' } })
  codexWorker.run = async () => {
    await sync({ description:'下雪天' })
    return { text:JSON.stringify({ ...translated, description:'Hujan' }) }
  }
  await processMetadataJob(pending.id)
  const afterEdit = await db.novel.findFirstOrThrow()
  const retry = await db.scrapeJob.findFirstOrThrow({ where:{ status:'PENDING' } })
  assert.equal(retry.id, pending.id)
  assert.equal(retry.payload, metadataKey(afterEdit))
  assert.equal(await jobCount(), 2)
  assert.equal((await metadataStatus(afterEdit)).result.description, 'Stasiun')
  await db.scrapeJob.update({ where:{ id:retry.id }, data:{ status:'FAILED' } })
  assert.equal((await metadataStatus(afterEdit)).status, 'FAILED')
  assert.equal((await metadataStatus(afterEdit)).result.description, 'Stasiun')
  assert.equal((await metadataStatus({ ...afterEdit, id:'unrelated' })).result, undefined)
  process.env.INKRAIL_ENABLE_TRANSLATION = 'false'
  assert.equal((await metadataStatus(afterEdit)).result.description, 'Stasiun')
  await writeAtomic(file, '{')
  assert.deepEqual(await metadataStatus(afterEdit), { status:'DISABLED' })
})
