// Real worker processes, isolated SQLite, loopback-only source and client.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { randomUUID } from 'node:crypto'
import sharp from 'sharp'

async function until(check, label) {
  const deadline = Date.now() + 35_000
  do {
    if (await check()) return
    await delay(120)
  } while (Date.now() < deadline)
  assert.fail('Timeout waiting for ' + label)
}

test('a source can provide direct pages when its torrent cannot run', async t => {
  const root = await mkdtemp(join(tmpdir(), 'inkrail-torrent-'))
  const database = join(root, 'isolated.db')
  const settings = join(root, 'settings')
  const client = join(root, 'qbt')
  await Promise.all([mkdir(settings), mkdir(client), writeFile(database, '')])
  const image = await sharp({ create: {width:4,height:6,channels:3,background:'#fda169'} }).webp().toBuffer()
  await writeFile(join(client, '001.webp'), image)
  const source = 'gallery-test'
  const manifest = {id:source, mediaType:'MANGA', capabilities:['asset','torrent','torrentFallback']}
  const calls = [], qbt = []
  let down = true, failSecond = false, pool, db, added = false, transferring = false
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    const json = (value, code = 200) => res.writeHead(code, {'content-type':'application/json'}).end(JSON.stringify(value))
    if (url.pathname.startsWith('/api/v2/')) {
      qbt.push(url.pathname)
      if (down) return res.writeHead(503).end('offline')
      if (url.pathname.endsWith('/app/version')) return res.end('v5.0.0')
      if (url.pathname.endsWith('/torrents/add')) {
        req.resume()
        added = true
        return res.end('Ok.')
      }
      if (url.pathname.endsWith('/torrents/info')) return json(added ? [{
        hash:url.searchParams.get('hashes'), progress:transferring ? .25 : 1, amount_left:transferring ? 75 : 0, state:transferring ? 'downloading' : 'uploading', save_path:client
      }] : [])
      if (url.pathname.endsWith('/torrents/files')) return json([{name:'001.webp', progress:1, size:image.length}])
    }
    if (url.pathname !== '/api/internal/source' || req.headers['x-inkrail-worker'] !== process.env.INKRAIL_WORKER_TOKEN) return json({},404)
    let body = ''
    for await (const chunk of req) body += chunk
    const { method, params } = JSON.parse(body)
    if (method === 'list') return json([manifest, { ...manifest, id:'legacy', capabilities:['torrent'] }])
    calls.push({method, params})
    if (method === 'torrent') {
      if (params.id === 'blocked') return json({data:{code:'WAITING_FOR_ACCESS', message:'Verify'}},409)
      if (params.id === 'unseeded') return json({fallback:'pages', reason:'zero-seeds'})
      return json({name:'fixture',seeds:4,sourceUrl:'https://example.org/test.torrent',base64:Buffer.from('d4:infod4:name4:testee').toString('base64')})
    }
    if (method === 'torrentFallback') return json([1,2].map(position => ({
      sourcePageId:params.id + '/' + position, position,
      sourceUrl:'https://example.org/' + params.id + '/' + position, thumbnailUrl:'https://example.org/thumb.png'
    })))
    if (method === 'asset') {
      if (params.purpose !== 'download') return json({data:{message:'Incorrect quality'}},422)
      if (failSecond && params.url.endsWith('/2')) return json({data:{message:'Temporary error'}},502)
      return json({base64:image.toString('base64')})
    }
    json({},400)
  })
  t.after(async () => {
    pool?.close()
    if (pool) await until(() => {
      const {live,starting} = pool.snapshot()
      return !live.manga && !live.torrent && !starting.manga && !starting.torrent
    }, 'drain')
    server.close()
    await db?.$disconnect()
    await rm(root, {recursive:true,force:true,maxRetries:5,retryDelay:200})
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  Object.assign(process.env, {
    DATA_DIR:root, DATABASE_URL:'file:' + database.replaceAll('\\','/'), PORT:String(port),
    INKRAIL_DISABLE_BACKGROUND_JOBS:'true', INKRAIL_DOWNLOAD_WORKERS_ONLY:'true',
    INKRAIL_ENABLE_TRANSLATION:'false', INKRAIL_WORKER_TOKEN:randomUUID(),
    INKRAIL_CORE_URL:'http://127.0.0.1:' + port, INKRAIL_QBITTORRENT_URL:'http://127.0.0.1:' + port,
    INKRAIL_QBITTORRENT_USERNAME:'', INKRAIL_QBITTORRENT_PASSWORD:''
  })
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js','db','push','--skip-generate'], { windowsHide:true,stdio:'pipe' })
  const { WorkerPool } = await import('../server/services/worker-pool.ts')
  const { workerCounts } = await import('../shared/utils/worker-capacity.ts')
  const { queueTorrentDownload } = await import('../server/services/torrent-download.ts')
  const { resumeJobs } = await import('../server/services/job-queue.ts')
  db = (await import('../server/lib/prisma.ts')).default
  const plan = workerCounts()
  await writeFile(join(settings,'workers.json'), JSON.stringify({...plan, dynamic:['manga']}))
  await writeFile(join(settings,'download-' + source + '.json'), JSON.stringify({rateLimit:false}))
  const queue = async (id, site=source) => {
    await db.novel.create({data:{id, slug:id, titleOriginal:id, sourceSite:site, sourceNovelId:id,
      mediaType:'MANGA', sourceUrl:'https://example.org/' + id, indexUrl:'https://example.org/', wordCountLabel:'2 pages'}})
    return queueTorrentDownload(id, site, id)
  }
  const job = id => db.scrapeJob.findUniqueOrThrow({where:{id}})
  const waitFor = async (id,state) => {
    await until(async () => (await job(id)).status === state, id + ' ' + state)
    return job(id)
  }
  const assets = () => calls.filter(c=>c.method === 'asset').map(c=>c.params.url)
  const fallback = () => calls.find(c=>c.method === 'torrentFallback')?.params
  pool = new WorkerPool()
  await pool.start()

  await t.test('manual zero torrent allocation routes only opted-in sources', async () => {
    const legacy = await queue('untouched','legacy')
    const { id } = await queue('worker-off')
    assert.equal((await queueTorrentDownload('worker-off',source,'worker-off')).id, id)
    const result = await waitFor(id,'COMPLETED')
    assert.equal(result.type,'DOWNLOAD_MANGA')
    assert.equal(result.progress,2)
    assert.equal(result.total,2)
    assert.equal((await job(legacy.id)).status,'PENDING')
    assert.deepEqual(qbt,[])
    assert.deepEqual(fallback(),{id:'worker-off',reason:'no-torrent-worker',wordCountLabel:'2 pages'})
    assert.equal(assets().length,2)
    const first = await db.mangaPage.findFirstOrThrow({where:{novelId:'worker-off'}})
    assert.match(first.imagePath,/\.webp$/)
    assert.deepEqual(await readFile(first.imagePath),image)
    await db.scrapeJob.update({where:{id:legacy.id},data:{status:'CANCELED'}})
  })

  await pool.update(plan,plan,{dynamic:['manga','torrent'],previousDynamic:['manga']})
  await t.test('cold Auto starts a torrent worker, detects an offline client and resumes only missing pages', async () => {
    calls.length = 0
    failSecond = true
    const { id } = await queue('offline')
    const partial = await waitFor(id,'PARTIAL')
    assert.equal(partial.progress,1)
    assert.equal(partial.total,2)
    assert.deepEqual(qbt,['/api/v2/app/version'])
    assert.equal(fallback().reason,'torrent-client-unavailable')
    assert.equal(calls.some(c=>c.method==='torrent'),false)
    failSecond = false
    assert.equal((await resumeJobs({id})).resumed,1)
    const result = await waitFor(id,'COMPLETED')
    assert.equal(result.progress,2)
    assert.equal(calls.filter(c=>c.method==='torrentFallback').length,1)
    assert.deepEqual(assets().map(u=>u.slice(-1)),['1','2','2'])
  })

  down = false
  await t.test('the source can choose pages even with a running client',async () => {
    calls.length = 0
    const {id} = await queue('unseeded')
    const result = await waitFor(id,'COMPLETED')
    assert.equal(result.type,'DOWNLOAD_MANGA')
    assert.equal(calls[0].params.allowImageFallback,true)
    assert.equal(fallback().reason,'zero-seeds')
    assert.equal(assets().length,2)
  })

  await t.test('keeps access challenges on the original queue',async () => {
    calls.length = 0
    const {id} = await queue('blocked')
    const waiting = await waitFor(id,'WAITING_FOR_ACCESS')
    assert.equal(waiting.type,'DOWNLOAD_TORRENT')
    assert.equal(fallback(),undefined)
    assert.equal(assets().length,0)
  })

  await t.test('a healthy torrent uses the client and indexes its files',async () => {
    calls.length = 0
    const {id} = await queue('seeded')
    const result = await waitFor(id,'COMPLETED')
    assert.equal(result.type,'DOWNLOAD_TORRENT')
    assert.equal(result.total,1)
    assert.equal(JSON.parse(result.payload).torrent.seeds,4)
    assert.ok(added)
    assert.deepEqual(calls.map(c=>c.method),['torrent'])
    const first = await db.mangaPage.findFirstOrThrow({ where:{novelId:'seeded'} })
    assert.equal(new URL(first.sourceUrl).hostname,'example.org')
    assert.deepEqual(await readFile(first.imagePath),image)
  })

  await t.test('canceling a monitored transfer leaves external client files alone and skips fallback',async () => {
    const {cancelKey,cancelJobs} = await import('../server/services/job-cancellation.ts')
    transferring = true
    calls.length = qbt.length = 0
    const {id} = await queue('cancel-active')
    await until(async () => (await job(id)).progress === 250, 'active torrent transfer')
    const {cancellationRequested} = await cancelJobs(['DOWNLOAD_TORRENT'],{id,key:cancelKey(await job(id))})
    assert.equal(cancellationRequested,1)
    const stopped = await waitFor(id,'CANCELED')
    assert.equal(stopped.type,'DOWNLOAD_TORRENT')
    assert.equal(stopped.progress,250)
    assert.equal(fallback(),undefined)
    assert.equal(assets().length,0)
    assert.equal(await db.mangaPage.count({where:{novelId:'cancel-active'}}),0)
    assert.equal(qbt.some(path=>/delete|remove|stop|pause/.test(path)),false)
    assert.deepEqual(await readFile(join(client,'001.webp')),image)
  })
})
