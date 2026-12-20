import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'

test('a paused translation resumes its checkpoint and passes the same context to the next provider', () => {
  execFileSync(process.execPath, ['--import','tsx','tests/fixtures/agent-resume.mjs'], { windowsHide:true, stdio:'pipe' })
})

test('a live worker defers scans during exhaustion, then translates two batches on different providers', async t => {
  const root = await mkdtemp(join(tmpdir(), 'inkrail-ai-queue-'))
  const file = join(root, 'test.db')
  const key = randomUUID()
  Object.assign(process.env, {
    DATA_DIR:root, DATABASE_URL:'file:' + file.replaceAll('\\','/'), INKRAIL_AI_SECRET:randomUUID(),
    INKRAIL_ENABLE_TRANSLATION:'true', INKRAIL_CORE_URL:'http://127.0.0.1:0', INKRAIL_AI_TEST:key
  })
  let child, db, log = ''
  t.after(async () => {
    if (child && child.exitCode === null && !child.signalCode) {
      const exit = once(child, 'exit')
      if (child.connected) child.send({ type:'drain' })
      const timer = setTimeout(() => child.kill(), 5000)
      await exit
      clearTimeout(timer)
    }
    await db?.$disconnect()
    await rm(root, { recursive:true, force:true, maxRetries:4, retryDelay:200 })
  })
  await writeFile(file, '')
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js','db','push','--skip-generate'], { windowsHide:true, stdio:'pipe' })
  db = (await import('../server/lib/prisma.ts')).default
  const { queueNovelTranslations } = await import('../server/services/translation.ts')
  const { routerState, saveProvider, updatePlan } = await import('../server/services/ai/state.ts')
  const url = 'https://example.invalid/book'
  await db.novel.create({ data: { id:'book', slug:'book', titleOriginal:'Train', indexUrl:url, sourceUrl:url, sourceSite:'test', sourceNovelId:'train' } })
  await db.glossaryTerm.create({data:{novelId:'book',source:'Train',translation:'Kereta',locked:true}})
  const sourcePath = join(root, 'source.md')
  await writeFile(sourcePath, '# Train\n\n' + Array.from({length:81}, (_, n) => 'Paragraph ' + (n+1)).join('\n\n'))
  await db.chapter.create({ data: { id:'chapter', novelId:'book', sourceChapterId:'one', sourceUrl:url, sourcePath,
    sourceHash:'test', titleOriginal:'Train', position:1, scrapeStatus:'COMPLETED' } })
  assert.equal(await queueNovelTranslations('book',['chapter']), 1)
  const until = async (check, description) => {
    const deadline = Date.now() + 30_000
    while (Date.now() < deadline && child.exitCode === null) {
      if (await check()) return
      await wait(100)
    }
    assert.fail('Timed out waiting for ' + description + '\n' + log)
  }
  child = spawn(process.execPath, ['--import','tsx','tests/fixtures/agent-worker.mjs','--type=translation'],
    { windowsHide:true, stdio:['ignore','pipe','pipe','ipc'] })
  for (const output of [child.stdout, child.stderr]) output.on('data', data => { log = (log + data).slice(-4000) })
  const scan = () => db.scrapeJob.findFirstOrThrow({ where:{ type:'EXTRACT_ENTITIES' } })
  await until(async () => {
    const job = await scan()
    return job.attempts === 1 && job.status === 'PENDING' && job.error?.includes('Waiting')
  }, 'deferred dictionary scan')
  await wait(1800)
  assert.equal((await scan()).attempts, 1)
  assert.equal((await db.encyclopediaScan.findFirst()).status, 'PENDING')
  assert.equal((await db.translation.findFirst()).status, 'QUEUED')
  saveProvider(0,'openrouter',{id:'openrouter/free',cost:'free',structured:true},'',key)
  saveProvider(1,'gemini',{id:'gemini-flash',cost:'account',structured:true},'',key)
  updatePlan(2, list => list.sort((a,b) => Number(b.id === 'openrouter') - Number(a.id === 'openrouter')))
  await until(async () => (await db.scrapeJob.count({where:{status:'COMPLETED'}})) === 2,'translation after connect')
  assert.equal((await scan()).attempts, 2)
  const translation = await db.translation.findFirstOrThrow()
  assert.equal(translation.status,'TRANSLATED')
  assert.equal(translation.provider,'openrouter, gemini')
  assert.equal(translation.attempts,1)
  const text = await readFile(translation.outputPath,'utf8')
  assert.deepEqual(text.trim().split('\n\n'),['# Kereta', ...Array.from({length:81},(_,n)=>'Bagian '+(n+1))])
  assert.equal(translation.translationHash,createHash('sha256').update(text).digest('hex'))
  const meta = JSON.parse(await readFile(join(dirname(translation.outputPath),'translation.id.json'),'utf8'))
  assert.equal(meta.quality.paragraphCount,81)
  assert.deepEqual(meta.translator.batches.map(b=>b.model),['sample/model:free','gemini-test'])
  assert.deepEqual(routerState(true).recent.map(row=>row.issue),[null,'limit',null,null,'quota'])
  assert.ok(!log.includes(key))
})
