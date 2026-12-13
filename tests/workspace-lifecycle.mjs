// Exercise a real production build against a disposable SQLite database.
// INKRAIL_TEST_BUILD can point to a different build directory than .output.
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { execFileSync, spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer, request } from 'node:http'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { PrismaClient } from '@prisma/client'
import { manifestSchema } from '../extensions/runtime.mjs'

async function freePort() {
  const probe = createServer().listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const port = probe.address().port
  await new Promise(resolve => probe.close(resolve))
  return String(port)
}

async function installSources(dir) {
  const registry = { installed: {}, repositories: [], owners: {} }
  for (const id of ['alpha', 'beta', 'disabled', 'plain']) {
    const manifest = manifestSchema.parse({
      id, name:id, version:'1.0.0', protocol:1, entry:'index.mjs', mediaType:'NOVEL', contentRating:'SAFE',
      language:'en', baseUrl:'https://' + id + '.example', capabilities:id === 'plain' ? [] : ['browser','resolve','chapter']
    })
    const path = join(dir,'extensions','packages',id)
    await mkdir(path, {recursive:true})
    await writeFile(join(path,'index.mjs'), `
      import { appendFileSync } from 'node:fs'
      import { join } from 'node:path'
      let status = 'CLOSED'
      export default {
        metadata: () => ({}),
        resolve: ({url}) => ({id: new URL(url).pathname.slice(1)}),
        chapter: () => { throw Error('WAITING_FOR_ACCESS') },
        async browser({action,verificationUrl}) {
          if (verificationUrl) appendFileSync(join(process.env.DATA_DIR,'target'),verificationUrl)
          if (action === 'open') {
            appendFileSync(join(process.env.DATA_DIR, 'opens'), '1')
            await new Promise(resolve => setTimeout(resolve, 120))
            status = '${id === 'alpha' ? 'VERIFICATION_REQUIRED' : 'READY'}'
          }
          if (action === 'close') status = 'CLOSED'
          return {status, canClose:${id === 'beta'}, title:'PRIVATE', cookies:'PRIVATE', url:'PRIVATE'}
        }
      }`)
    registry.installed[id] = {manifest, enabled:id !== 'disabled', config:{}, publisher:'e'.repeat(64), directory:id}
  }
  await writeFile(join(dir,'extensions','registry.json'), JSON.stringify(registry))
}

test('Workspace and Settings exercise real HTTP routes with isolated sources and no live workers', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'inkrail-workspace-'))
  const port = await freePort()
  const password = randomBytes(25).toString('hex')
  const env = { ...process.env, DATA_DIR:dir, DATABASE_URL:'file:' + join(dir,'qa.db').replaceAll('\\','/'),
    AUTH_BYPASS:'true', NUXT_AUTH_BYPASS:'true', OWNER_PASSWORD:password, OWNER_SESSION_SECRET:randomBytes(40).toString('hex'),
    INKRAIL_DISABLE_BACKGROUND_JOBS:'true', INKRAIL_DOWNLOAD_WORKERS_ONLY:'false', INKRAIL_ENABLE_TRANSLATION:'true',
    HOST:'127.0.0.1', NITRO_HOST:'127.0.0.1', PORT:port, NITRO_PORT:port, SCRAPER_DNS_PORT:await freePort() }
  for (const key of ['REMOTE_BROWSER_CONTROL','NUXT_REMOTE_BROWSER_CONTROL','INKRAIL_CORE_URL','INKRAIL_WORKER_TOKEN']) delete env[key]
  env.INKRAIL_WORKER_TOKEN=randomBytes(32).toString('hex')
  const db = new PrismaClient({ datasourceUrl:env.DATABASE_URL })
  let child, logs = '', cookie = ''
  t.after(async () => {
    if (child && child.exitCode === null && !child.signalCode) {
      const stopped = once(child,'exit')
      child.kill()
      await stopped
    }
    await db.$disconnect()
    await rm(dir, {recursive:true, force:true, maxRetries:5, retryDelay:200})
  })
  await installSources(dir)
  await writeFile(join(dir, 'qa.db'), '')
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js','db','push','--skip-generate'], {env, windowsHide:true, stdio:'pipe'})
  child = spawn(process.execPath, [resolve(process.env.INKRAIL_TEST_BUILD || '.output','server/index.mjs')], {
    env, windowsHide:true, stdio:['ignore','pipe','pipe']
  })
  for (const stream of [child.stdout,child.stderr]) stream.on('data', chunk => { logs = (logs + chunk).slice(-2000) })
  function api(path, { method='GET', body, remote=false, forwarded=false, origin, auth=true, status=200 } = {}) {
    return new Promise((resolve,reject) => {
      const host = remote ? 'phone.example' : '127.0.0.1:' + port
      const req = request({ hostname:'127.0.0.1', port, path:'/api/' + path, method, headers:{
        host, ...(path === 'internal/source' ? {'x-inkrail-worker':env.INKRAIL_WORKER_TOKEN} : {}), ...(forwarded ? {'x-forwarded-for':'192.0.2.1'} : {}), origin:origin || 'http://' + host, cookie:auth ? cookie : '', 'content-type':'application/json'
      }}, response => {
        let raw = ''
        response.on('data', chunk => { raw += chunk })
        response.on('end', () => {
          try {
            assert.equal(response.statusCode, status, method + ' ' + path + ' returned ' + response.statusCode + ' ' + raw.slice(0,230) + '\n' + logs)
            if (path === 'auth/login') cookie = response.headers['set-cookie'][0].split(';')[0]
            resolve(raw ? JSON.parse(raw) : {})
          } catch (e) { reject(e) }
        })
      })
      req.setTimeout(10000, () => req.destroy(Error('HTTP timeout')))
      req.on('error',reject)
      req.end(body === undefined ? undefined : JSON.stringify(body))
    })
  }
  for (let n=0; n<100; n++) {
    if (child.exitCode !== null) assert.fail(logs)
    try { await api('features'); break }
    catch (e) { if (e.code !== 'ECONNREFUSED' || n===99) throw e }
    await delay(100)
  }
  const post = (path,body,opts) => api(path,{method:'POST', body, ...opts})
  await t.test('only capable sources are listed and only a signed-in owner controls sessions', async () => {
    const anon = await api('browser/sessions')
    assert.equal(anon.owner, false)
    assert.equal(anon.canControl, false)
    const browse = await api('browse')
    assert.deepEqual(browse.sources.filter(s => s.configurable).map(s => s.id).sort(), ['alpha','beta'])
    assert.deepEqual(browse.installed.filter(s => s.configurable).map(s => s.id).sort(), ['alpha','beta','disabled'])
    assert.deepEqual(anon.sources.map(s => s.id), ['alpha','beta','disabled'])
    await api('sources/alpha/browser',{status:401})
    await post('sources/alpha/browser',{action:'open'},{status:401})
    await post('auth/login',{password})
    const local = await api('browser/sessions')
    assert.equal(local.local,true)
    assert.equal(local.canControl,true)
    assert.equal(local.remoteEnabled,false)
    assert.equal((await api('browser/sessions',{remote:true})).canControl,false)
    assert.equal((await api('sources/alpha/browser')).status,'CLOSED')
    assert.ok((await api('browser/sessions')).sources.every(s => !s.running))
    await api('sources/plain/browser',{status:404})
    await api('sources/disabled/browser',{status:409})
    await post('sources/alpha/browser',{action:'open', url:'https://private.example/'},{status:400})
    await post('sources/alpha/browser',{action:'open'},{remote:true,status:403})
    await post('sources/alpha/browser',{action:'open'},{origin:'https://elsewhere.example',status:403})
    const remote = {method:'PATCH',body:{remoteEnabled:true}}
    await api('browser/sessions',{...remote,remote:true,status:403})
    assert.equal((await api('browser/sessions',{forwarded:true})).local,false)
    await api('browser/sessions',{...remote,forwarded:true,status:403})
    await api('browser/sessions',{...remote,auth:false,status:401})
    await api('browser/sessions',{...remote,origin:'https://elsewhere.example',status:403})
    await api('browser/sessions',remote)
    assert.equal((await api('browser/sessions',{remote:true})).canControl,true)
    await post('sources/alpha/browser',{action:'open'},{remote:true,auth:false,status:401})
  })

  await t.test('per-source state, overlapping taps, redaction and source-specific close support', async () => {
    const open = () => post('sources/alpha/browser',{action:'open'},{remote:true})
    const [a,b] = await Promise.all([open(),open()])
    assert.equal(a.status,'VERIFICATION_REQUIRED')
    assert.deepEqual(a,b)
    assert.deepEqual(Object.keys(a).sort(),['canClose','checkedAt','lastReadyAt','status'])
    const opened = id => readFile(join(dir, 'extensions', 'state', id, 'opens'),'utf8')
    assert.equal(await opened('alpha'),'1')
    assert.equal((await api('sources/beta/browser')).status,'CLOSED')
    assert.equal((await post('sources/beta/browser',{})).status,'READY')
    assert.equal(await opened('beta'),'1')
    await post('sources/alpha/browser',{action:'close'},{status:409})
    const ready = await api('sources/beta/browser')
    const closed = await post('sources/beta/browser',{action:'close'})
    assert.equal(closed.status,'CLOSED')
    assert.ok(ready.lastReadyAt > 0)
    assert.equal(ready.lastReadyAt,closed.lastReadyAt)
    assert.equal((await api('sources/beta/browser')).lastReadyAt,ready.lastReadyAt)
    assert.equal((await api('sources/alpha/browser')).lastReadyAt,null)
    assert.deepEqual(JSON.parse(await readFile(join(dir,'settings','browser-ready','beta.json'),'utf8')), {lastReadyAt:ready.lastReadyAt})
    assert.equal((await api('sources/alpha/browser')).status,'VERIFICATION_REQUIRED')
    assert.ok((await api('browser/sessions',{auth:false})).sources.every(s=>!s.running))
    await api('browser/sessions',{method:'PATCH',body:{remoteEnabled:false}})
    assert.equal((await api('browser/sessions',{remote:true})).canControl,false)
    await post('sources/beta/browser',{action:'open'},{remote:true,status:403})
  })

  await t.test('links are resolved by their chosen source without a bookmark or download', async () => {
    const url = 'https://www.alpha.example/title'
    assert.deepEqual(await post('sources/alpha/resolve',{url}),{source:'alpha',id:'title'})
    await post('sources/alpha/resolve',{url:'https://beta.example/title'},{status:400})
    await post('sources/beta/resolve',{url},{status:400})
    await post('sources/alpha/resolve',{url:'https://alpha.example.elsewhere.example/id'},{status:400})
    await post('sources/alpha/resolve',{url:'https://owner@alpha.example/id'},{status:400})
    await post('sources/alpha/resolve',{url:'https://alpha.example:9876/id'},{status:400})
    await post('sources/plain/resolve',{url:'https://plain.example/id'},{status:400})
    await post('sources/disabled/resolve',{url:'https://disabled.example/id'},{status:400})
    await post('sources/alpha/resolve',{url:'https://alpha.example/'},{status:422})
    assert.equal(await db.novel.count(),0)
    assert.equal(await db.scrapeJob.count(),0)
  })

  await t.test('Resume all includes hidden rows, keeps disabled, canceled and active jobs intact, and preserves partial work', async () => {
    for (const id of ['alpha','disabled']) {
      await db.novel.create({data:{ id, slug:id, sourceSite:id, sourceNovelId:id, sourceUrl:'https://'+id+'.example',
        indexUrl:'https://'+id+'.example', titleOriginal:id }})
    }
    for (const position of [1,2,3]) {
      const id = 'ch-' + position
      await db.chapter.create({data:{ id, novelId:'alpha', sourceChapterId:id, sourceUrl:'https://alpha.example/' + id,
        position, titleOriginal:id, scrapeStatus:position === 2 ? 'PENDING':'COMPLETED' }})
    }
    const statuses = ['FAILED','PAUSED','RATE_LIMITED','PARTIAL','WAITING_FOR_ACCESS']
    const payload = JSON.stringify({chapterIds:['ch-1','ch-2']})
    const novel = {novelId:'alpha', type:'SCRAPE_CHAPTERS', payload, total:2, priority:7, attempts:3, error:'old'}
    const tasks = Array.from({length:31},(_,i) => ({ ...novel,id:'task-' + i,status:statuses[i%statuses.length] }))
    const untouched = ['RUNNING','CANCEL_REQUESTED','CANCELED','COMPLETED','PENDING'].map(status => ({...novel,id:status,status}))
    await db.scrapeJob.createMany({ data:[...tasks, ...untouched,
      {...novel,novelId:'disabled',id:'disabled',status:'PAUSED'},
      {...novel,id:'translation',type:'TRANSLATE_CHAPTER',payload:'ch-1',status:'FAILED'},
      {...novel,id:'archive',type:'DOWNLOAD_ARCHIVE',status:'PARTIAL'},
      {...novel,id:'manga',type:'DOWNLOAD_MANGA',status:'FAILED'},
      {...novel,id:'torrent',type:'DOWNLOAD_TORRENT',status:'FAILED'},
      {...novel,id:'image',type:'GENERATE_CHARACTER_IMAGE',status:'FAILED'}
    ] })
    await db.scrapeJob.createMany({data:Array.from({length:40},(_,i)=>({
      ...novel,id:'past-' + i, status:['UNAVAILABLE','COMPLETED_WITH_SKIPS'][i] || 'COMPLETED', updatedAt:new Date(Date.now() - i * 5000)
    }))})
    const list = await api('jobs?category=novel&limit=25')
    assert.equal(list.total,77)
    assert.deepEqual(list.counts,{translation:1,novel:35,manga:2,torrent:1,image:1})
    assert.equal(list.counts.novel, list.attention + 3, 'one queued, one running and one canceling')
    assert.deepEqual((await api('jobs?category=translation&limit=25')).counts,list.counts)
    const full = await api('jobs?category=novel&limit=100')
    const finalStates = ['COMPLETED','CANCELED','UNAVAILABLE','COMPLETED_WITH_SKIPS']
    const history = data => data.items.filter(job => finalStates.includes(job.status))
    const queue = data => data.items.filter(job => !finalStates.includes(job.status)).map(job => job.id)
    assert.equal(list.queueTotal,35)
    assert.equal(queue(list).length,25)
    assert.equal(queue(full).length,35)
    assert.deepEqual(full.counts,list.counts)
    assert.equal(full.hasMore,false)
    assert.equal(list.hasMore,true)
    assert.deepEqual(list.history,{page:1,pageSize:5,pageCount:9,total:42})
    assert.equal(history(list).length,5)
    assert.deepEqual(history(full),history(list),'loading the rest of the queue does not expand history')
    const past = [...history(list)]
    for (let page=2; page<=9; page++) {
      const next = await api('jobs?category=novel&limit=25&historyPage='+page)
      assert.deepEqual(next.history,{...list.history,page})
      assert.deepEqual(queue(next),queue(list))
      assert.equal(next.attention,list.attention)
      assert.equal(next.resumable,list.resumable)
      assert.deepEqual(next.counts,list.counts)
      assert.equal(history(next).length,page===9 ? 2 : 5)
      past.push(...history(next))
    }
    assert.equal(new Set(past.map(job=>job.id)).size,42)
    assert.deepEqual(new Set(past.map(job=>job.status)),new Set(finalStates))
    assert.equal(past.at(-1).id,'past-39')
    const last = await api('jobs?category=novel&limit=25&historyPage=99')
    assert.equal(last.history.page,9)
    assert.deepEqual(history(last),past.slice(-2))
    assert.equal(list.resumable,31)
    assert.equal(list.attention,32)
    const resume = category => post('jobs/resume-all',{category})
    await post('jobs/resume-all',{},{status:400})
    await post('jobs/resume-all',{category:'all'},{status:400})
    await post('jobs/resume-all',{category:'novel'},{origin:'https://elsewhere.example',status:403})
    const results = await Promise.all([resume('novel'),resume('novel')])
    assert.equal(results[0].resumed+results[1].resumed,31)
    const jobs = await db.scrapeJob.findMany({where:{id:{startsWith:'task-'}}})
    assert.ok(jobs.every(j => j.status==='PENDING' && j.progress===1 && j.attempts===3 && j.priority===7 && j.error===null && j.payload===payload))
    const status = async id => (await db.scrapeJob.findUnique({where:{id}})).status
    for (const task of untouched) assert.equal(await status(task.id),task.status)
    assert.equal(await status('disabled'),'PAUSED')
    assert.equal(await status('translation'),'FAILED')
    assert.equal(await status('archive'),'PARTIAL')
    assert.deepEqual(await resume('novel'),{resumed:0,skipped:1})
    assert.deepEqual(await resume('manga'),{resumed:2,skipped:0})
    assert.deepEqual(await resume('translation'),{resumed:1,skipped:0})
    assert.deepEqual(await resume('image'),{resumed:1,skipped:0})
    assert.equal(await status('torrent'),'FAILED')
    assert.deepEqual(await post('jobs/torrent/resume'),{resumed:1,skipped:0})
    await post('jobs/torrent/resume',undefined,{status:409})
    await post('jobs/disabled/resume',undefined,{status:409})
    await post('jobs/CANCELED/resume',undefined,{status:409})
  })

  await t.test('completed history stays pageable while all finished jobs leave the tab badge', async () => {
    await db.scrapeJob.update({where:{id:'image'},data:{status:'COMPLETED'}})
    await db.scrapeJob.createMany({data:Array.from({length:25},(_,i)=>({
      id:'image-history-'+i,type:'GENERATE_CHARACTER_IMAGE',status:i%2?'COMPLETED':'CANCELED'
    }))})
    const empty = await api('jobs?category=image&limit=20')
    assert.equal(empty.counts.image,0)
    assert.equal(empty.attention,0)
    assert.equal(empty.total,26)
    assert.equal(empty.queueTotal,0)
    assert.equal(empty.items.length,5)
    assert.equal(empty.hasMore,false)
    assert.deepEqual(empty.history,{page:1,pageSize:5,pageCount:6,total:26})
    const last = await api('jobs?category=image&historyPage=6')
    assert.equal(last.items.length,1)
    assert.equal(last.history.page,6)
    assert.equal(last.counts.image,0)
    const noHistory = await api('jobs?category=torrent&historyPage=3')
    assert.deepEqual(noHistory.history,{page:1,pageSize:5,pageCount:1,total:0})
    assert.equal(noHistory.items.length,1)
    assert.equal((await api('jobs?category=novel&limit=25')).counts.image,0)
  })

  await t.test('whole-book retries include new chapters and ignore explicitly removed ones', async () => {
    await db.chapter.create({data:{novelId:'alpha',position:4,sourceChapterId:'removed',sourceUrl:'https://alpha.example/removed',
      titleOriginal:'Removed',scrapeStatus:'NOT_DOWNLOADED'}})
    await db.scrapeJob.create({data:{id:'old',type:'SCRAPE_CHAPTERS',novelId:'alpha',status:'PARTIAL',total:1,progress:3}})
    const old = (await api('jobs?category=novel&limit=100')).items.find(j=>j.id==='old')
    assert.equal(old.progress,2)
    assert.equal(old.total,3)
    assert.equal((await db.scrapeJob.findUnique({where:{id:'old'}})).total,1, 'viewing the queue does not edit history')
    assert.deepEqual(await post('jobs/old/resume'),{resumed:1,skipped:0})
    const queued = await db.scrapeJob.findUnique({where:{id:'old'}})
    assert.equal(queued.total,3)
    assert.equal(queued.progress,2)
    assert.equal(queued.status,'PENDING')
  })

  await t.test('one worker challenge holds the same source only and offers a scoped retry', async () => {
    await db.novel.create({data:{ id:'beta',slug:'beta',sourceSite:'beta',sourceNovelId:'b1',sourceUrl:'https://beta.example',indexUrl:'https://beta.example',titleOriginal:'Beta'}})
    await db.chapter.create({data:{ id:'b1',novelId:'beta',sourceChapterId:'b1',sourceUrl:'https://beta.example/txt/99/1?reader=1',position:1,titleOriginal:'B1' }})
    await db.scrapeJob.createMany({data:['PENDING','PENDING','RUNNING','COMPLETED','FAILED'].map((status,i)=>({
      id:'b'+i, novelId:'beta',type:'SCRAPE_CHAPTERS',status,payload:JSON.stringify({chapterIds:['b1']})
    }))})
    await db.scrapeJob.create({data:{id:'bTranslation',novelId:'beta',type:'TRANSLATE_CHAPTER',status:'PENDING'}})
    const check = async () => (await db.scrapeJob.findMany({where:{novelId:'beta'},orderBy:{id:'asc'}})).map(j=>j.status)
    const error=await post('internal/source',{source:'beta',method:'chapter',params:{}},{status:409})
    assert.equal(error.data.code,'WAITING_FOR_ACCESS')
    assert.deepEqual(await check(),['WAITING_FOR_ACCESS','WAITING_FOR_ACCESS','RUNNING','COMPLETED','FAILED','PENDING'])
    assert.equal((await db.scrapeJob.findUniqueOrThrow({where:{id:'task-0'}})).status,'PENDING')
    assert.equal((await api('browser/sessions')).sources.find(s=>s.id==='beta').waiting,2)
    assert.equal((await api('browser/sessions',{auth:false})).sources.find(s=>s.id==='beta').waiting,0)
    const opened=await post('sources/beta/browser',{action:'open'})
    assert.equal(opened.status,'READY')
    assert.equal(JSON.stringify(opened).includes('/txt/'),false)
    assert.equal(await readFile(join(dir,'extensions','state','beta','target'),'utf8'),'https://beta.example/txt/99/1')
    await post('sources/beta/browser',{action:'close'})
    await post('sources/beta/resume',undefined,{auth:false,status:401})
    await post('sources/beta/resume',undefined,{origin:'https://elsewhere.example',status:403})
    assert.deepEqual(await post('sources/beta/resume'),{resumed:2,skipped:0})
    assert.deepEqual(await post('sources/beta/resume'),{resumed:0,skipped:0})
    assert.deepEqual(await check(),['PENDING','PENDING','RUNNING','COMPLETED','FAILED','PENDING'])
    assert.equal((await api('sources/beta/browser')).status,'CLOSED')
  })
})
