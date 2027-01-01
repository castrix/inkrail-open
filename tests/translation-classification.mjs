// node --import tsx --test tests/translation-classification.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('directory refresh and translation queue recover only misclassified story skips', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'inkrail-story-'))
  const file = join(dir, 'fixture.db')
  await writeFile(file, '')
  Object.assign(process.env, { DATABASE_URL:'file:' + file.replaceAll('\\','/'), DATA_DIR:dir,
    INKRAIL_ENABLE_TRANSLATION:'true', INKRAIL_DISABLE_BACKGROUND_JOBS:'true' })
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js','db','push','--skip-generate'], { windowsHide:true, stdio:'pipe' })
  const { default:db } = await import('../server/lib/prisma.ts')
  t.after(async () => {
    await db.$disconnect()
    await rm(dir, { recursive:true, force:true, maxRetries:4 })
  })
  const { indexNovelChapters } = await import('../server/services/novel-indexing.ts')
  const { queueNovelTranslations } = await import('../server/services/translation.ts')
  const url = 'https://example.org/'
  for (const id of ['book','other']) {
    await db.novel.create({ data:{ id, slug:id, titleOriginal:id, sourceNovelId:id, sourceUrl:url, indexUrl:url, targetLanguage:'id' } })
  }
  let position = 0
  async function seed(id, kind, status='SKIPPED', options={}) {
    const ref = { sourceChapterId:id, sourceUrl:url+id, position:++position, titleOriginal:id, kind }
    await db.chapter.create({ data:{ ...ref, id, novelId:options.novelId || 'book', scrapeStatus:'COMPLETED',
      sourceHash:'hash', sourcePath:options.missing ? null : 'source.md',
      translations:{create:{targetLanguage:'id',status,outputPath:options.outputPath}} } })
    return ref
  }
  const changed = await seed('第125章 道長（求月票）','ANNOUNCEMENT')
  const stale = await seed('第82章 新月（月票加更）','MAIN')
  const notice = await seed('請假一天','ANNOUNCEMENT')
  const unknown = await seed('unknown','UNKNOWN')
  const done = await seed('done','MAIN','TRANSLATED',{outputPath:'saved.md'})
  const saved = await seed('saved','MAIN','SKIPPED',{outputPath:'kept.md'})
  const broken = await seed('broken','MAIN','SKIPPED',{missing:true})
  const direct = await seed('direct','EXTRA')
  const foreign = await seed('foreign','MAIN','SKIPPED',{novelId:'other'})
  const status = async ref => (await db.translation.findFirstOrThrow({where:{chapterId:ref.sourceChapterId}})).status
  const refs = [{...changed,kind:'MAIN'},stale,notice,unknown,done,saved,broken]
  for (let repeat=0;repeat<2;repeat++) {
    const index = await indexNovelChapters('book',refs,{sync:true,translate:false})
    assert.equal(index.job,null)
    assert.equal(index.chapters[0].kind,'MAIN')
    assert.deepEqual(await Promise.all(refs.map(status)),['NOT_STARTED','NOT_STARTED','SKIPPED','SKIPPED','TRANSLATED','SKIPPED','SKIPPED'])
    assert.equal(await status(direct),'SKIPPED')
    assert.equal(await status(foreign),'SKIPPED')
  }
  const ids = [direct,foreign,notice,unknown,broken,saved].map(ref=>ref.sourceChapterId)
  assert.equal(await queueNovelTranslations('book',ids,{regenerate:true}),0)
  assert.equal(await queueNovelTranslations('book',ids),1)
  assert.equal(await queueNovelTranslations('book',ids),0)
  assert.equal(await status(direct),'QUEUED')
  assert.equal(await status(foreign),'SKIPPED')
  assert.equal(await queueNovelTranslations('book'),2)
  assert.equal(await queueNovelTranslations('book'),0)
  for (const type of ['TRANSLATE_CHAPTER','EXTRACT_ENTITIES']) {
    const jobs = await db.scrapeJob.findMany({ where:{ type } })
    assert.deepEqual(jobs.map(job=>job.payload).sort(),[direct,changed,stale].map(ref=>ref.sourceChapterId).sort())
    assert.ok(jobs.every(job=>job.novelId==='book'))
  }
})
