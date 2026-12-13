// node --import tsx --test tests/worker-pool.mjs
// The worker processes use an isolated database and a gated loopback source.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { randomUUID } from 'node:crypto'

async function until(condition, description) {
  const deadline = Date.now() + 30000
  while (Date.now() < deadline) {
    if (await condition()) return
    await delay(100)
  }
  assert.fail('Timed out waiting for ' + description)
}

test('dynamic downloads wake, scale by title, release idle workers and recover after restart', async t => {
  const root = await mkdtemp(join(tmpdir(), 'inkrail-pool-'))
  const database = join(root, 'test.db')
  const settings = join(root, 'settings', 'workers.json')
  Object.assign(process.env, {
    DATA_DIR: root, DATABASE_URL: 'file:' + database.replaceAll('\\','/'),
    INKRAIL_DISABLE_BACKGROUND_JOBS:'true', INKRAIL_DOWNLOAD_WORKERS_ONLY:'true',
    INKRAIL_ENABLE_TRANSLATION:'false', INKRAIL_WORKER_TOKEN:randomUUID()
  })
  let release, pool, db, calls = 0
  const gate = new Promise(resolve => { release = resolve })
  const server = createServer(async (req, res) => {
    if (req.url !== '/api/internal/source' || req.headers['x-inkrail-worker'] !== process.env.INKRAIL_WORKER_TOKEN) {
      return res.writeHead(404).end()
    }
    calls++
    await gate
    res.writeHead(200, {'content-type':'application/json'}).end(JSON.stringify([{id:'qa'}]))
  })
  t.after(async () => {
    release()
    pool?.close()
    if (pool) await until(() => pool.snapshot().live.manga + pool.snapshot().starting.manga === 0, 'shutdown')
    server.close()
    await db?.$disconnect()
    await rm(root, {recursive:true, force:true, maxRetries:5, retryDelay:200})
  })
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  process.env.PORT = String(server.address().port)
  await writeFile(database, '')
  await mkdir(join(root,'settings'))
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js','db','push','--skip-generate'], {windowsHide:true,stdio:'pipe'})
  const { WorkerPool } = await import('../server/services/worker-pool.ts')
  const { workerCounts, dynamicLimit, dynamicIdleSeconds } = await import('../shared/utils/worker-capacity.ts')
  db = (await import('../server/lib/prisma.ts')).default
  const saved = { ...workerCounts(), manga:1 }
  await writeFile(settings, JSON.stringify(saved))
  for (const id of ['alpha','beta']) {
    await db.novel.create({ data:{id, slug:id, sourceSite:'qa', sourceNovelId:id, mediaType:'MANGA',
      sourceUrl:'https://qa.example/'+id, indexUrl:'https://qa.example/'+id, titleOriginal:id} })
  }
  const job = { novelId:'alpha', type:'DOWNLOAD_MANGA' }
  await db.scrapeJob.createMany({ data:['WAITING_FOR_ACCESS','FAILED','RATE_LIMITED','PAUSED','PARTIAL','COMPLETED','UNAVAILABLE','CANCELED','COMPLETED_WITH_SKIPS'].map(status=>({...job,status})) })
  pool = new WorkerPool()
  await pool.start()
  assert.deepEqual(pool.snapshot().dynamic, ['manga'], 'a zero queue stays paused on migration')
  assert.deepEqual(pool.snapshot().target, workerCounts())
  assert.deepEqual(pool.snapshot().live, workerCounts())
  assert.deepEqual(pool.snapshot().starting, workerCounts())
  const expected = Math.min(2,dynamicLimit(pool.snapshot().budget.limit))
  await db.scrapeJob.createMany({data:[job,job]})
  await until(()=>calls === 1, 'first download')
  await delay(1200)
  assert.equal(pool.snapshot().busy.manga,1)
  assert.equal(pool.snapshot().target.manga,1)
  assert.equal(calls,1,'a second copy cannot take the same title')
  await db.scrapeJob.create({data:{...job,novelId:'beta'}})
  await until(()=>pool.snapshot().busy.manga===expected,'parallel titles')
  assert.equal(pool.snapshot().desired.manga,1,'Auto remembers the old manual setting')
  release()
  await until(async()=>await db.scrapeJob.count({where:{status:'COMPLETED'}})===4,'all three completions')
  await until(()=>pool.snapshot().busy.manga===0,'idle pool')
  const idle = Date.now()
  await until(()=>pool.snapshot().live.manga===0,'idle release')
  assert.ok(Date.now() - idle >= (dynamicIdleSeconds - 2) * 1000, 'brief idle gaps do not restart the pool')

  await pool.update(saved, saved, {dynamic:[],previousDynamic:['manga']})
  await until(()=>pool.snapshot().live.manga===1,'manual worker')
  await assert.rejects(pool.update(saved, saved, {dynamic:[],previousDynamic:['manga']}),{statusCode:409})
  assert.deepEqual(JSON.parse(await readFile(settings,'utf8')),{...saved,dynamic:[]})
  pool.close()
  await until(()=>pool.snapshot().live.manga===0,'manual pool exit')
  pool = new WorkerPool()
  await pool.start()
  assert.deepEqual(pool.snapshot().dynamic, [])
  await until(()=>pool.snapshot().live.manga===1,'manual worker after restart')
  await pool.update(workerCounts(),saved,{dynamic:[],previousDynamic:[]})
  await until(()=>pool.snapshot().live.manga===0,'zero fixed workers')
  await db.scrapeJob.create({data:{...job,id:'stale',status:'RUNNING',updatedAt:new Date(Date.now()-60000)}})
  await pool.update(workerCounts(),workerCounts(),{dynamic:['manga'],previousDynamic:[]})
  await until(async()=> (await db.scrapeJob.findUnique({where:{id:'stale'}})).status==='COMPLETED','stale job recovery with no warm workers')
  assert.deepEqual(JSON.parse(await readFile(settings,'utf8')),{...workerCounts(),dynamic:['manga']})
})
