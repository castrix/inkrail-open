// Run with npm run test:adapter after normal setup. Nothing is installed in
// the user's library. The repository, signing key, pages and database are local.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { delimiter, resolve } from 'node:path'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { javaTool } from '../scripts/tachiyomi/java.mjs'

test('Inkrail independently loads signed packages, persists settings and reads from a detached repository', { timeout:90000 }, async () => {
  const work = resolve('work')
  await mkdir(work,{ recursive:true })
  const dir = await mkdtemp(resolve(work,'adapter-test-'))
  const env = { DATA_DIR:process.env.DATA_DIR, SCRAPER_DNS_ENABLED:process.env.SCRAPER_DNS_ENABLED }
  process.env.DATA_DIR = dir
  process.env.SCRAPER_DNS_ENABLED = 'false'
  const catalog = await import('../server/services/tachiyomi/catalog.ts')
  const registry = await import('../server/services/tachiyomi/registry.ts')
  const runtime = await import('../server/services/tachiyomi/runtime.ts')
  const { invokeTachi, tachiPageImage } = await import('../server/services/tachiyomi/source.ts')
  const frames = new Map()
  const server = createServer((req,res) => {
    const body = frames.get(req.url)
    if (!body) return res.writeHead(404).end()
    if (req.url === '/page') res.setHeader('content-type','image/png')
    res.end(body)
  })
  await new Promise(ok => server.listen(0,'127.0.0.1',ok))
  const port = server.address().port
  const root = 'http://127.0.0.1:' + port
  try {
    assert.equal(await runtime.runtimeAvailable(),true,'Run npm run setup before this integration test.')
    const home = resolve('.runtime/inkrail-extensions')
    const { provider } = JSON.parse(await readFile(resolve(home, 'ready.json'), 'utf8'))
    const run = (cmd,args) => execFileSync(javaTool(home, provider, cmd),args,{ windowsHide:true, cwd:dir, stdio:'pipe' })
    const name = 'eu.kanade.tachiyomi.extension.en.example'
    const sid = '867530909876543210'
    const keyPassword = randomBytes(16).toString('hex')
    const info = ['-alias','test','-keystore','fixture.p12','-storepass',keyPassword]
    run('keytool',['-genkeypair','-keyalg','RSA','-keysize','2048','-validity','2','-dname','CN=Inkrail test',...info])
    const fingerprint = createHash('sha256').update(run('keytool',['-exportcert',...info])).digest('hex')
    const cp = ['classes','lib/*'].map(p=>resolve('.runtime/inkrail-extensions',p)).join(delimiter)
    const source = (await readFile('tests/fixtures/tachiyomi/Example.java','utf8')).replace(':PORT',':'+port)
    await writeFile(resolve(dir,'Example.java'),source)
    run('javac',['--release','17','-proc:none','-cp',cp,'-d','app','Example.java'])
    await writeFile(resolve(dir,'app/AndroidManifest.xml'),
      '<manifest xmlns:android="http://schemas.android.com/apk/res/android" android:versionName="1.6.4" package="' + name + '"><application><meta-data android:name="tachiyomi.extension.class" android:value="fixture.Example"/></application></manifest>')
    run('jar',['cf','reader.jar','-C','app','.'])
    const unsigned = await readFile(resolve(dir,'reader.jar'))
    run('jarsigner',[...info.slice(2),'reader.jar','test'])
    const bytes = await readFile(resolve(dir,'reader.jar'))
    const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgQIA0fmr6AAAAABJRU5ErkJggg==','base64')
    frames.set('/search?q=Example','<a class="title" href="/sample"><img src="/cover">Fixture title</a><a class="next">Next</a>')
    frames.set('/sample','<p>A title from HTML</p><a class="chapter" href="/chapter/1">Sample</a>')
    frames.set('/chapter/1','<a href="/read/1">Read</a>')
    frames.set('/read/1','<img src="/page">')
    frames.set('/page',image)
    frames.set('/cover',image)
    const connect = async label => {
      const index = root + '/' + label + '.json'
      const listing = { name:'Test', badgeLabel:label, signingKey:fingerprint, extensionList:{ extensions:[{
        name:'Fixture', packageName:name, versionName:'1.6.4', versionCode:4, extensionLib:'1.6', contentWarning:'SAFE',
        sources:[{ id:sid, language:'en', name:'Fixture', homeUrl:root }], resources:{jarUrl:root+'/reader.jar'}
      }] } }
      frames.set('/'+label+'.json',JSON.stringify(listing))
      return catalog.addTachiRepository(index,fingerprint)
    }
    assert.deepEqual(await catalog.tachiRepositories(),[])
    const a = await connect('ONE'), b = await connect('TWO')
    const manage = (repo,action) => registry.manageTachi({ action, repoId:repo.id, packageName:name, version:'1.6.4', selected:[sid] })
    frames.set('/reader.jar',unsigned)
    await assert.rejects(manage(a,'install'),/verify/)
    assert.deepEqual(await registry.installedTachi(),[])
    frames.set('/reader.jar',bytes)
    await manage(a,'install')
    await manage(b,'install')
    const sources = await registry.bridgeSources()
    assert.equal(sources.length,2)
    const one = sources.find(s => s.repoId === a.id)
    const two = sources.find(s => s.repoId === b.id)
    assert.notEqual(one.id,two.id)
    const pkg = (await registry.installedSource(one.id)).pkg
    const second = (await registry.installedSource(two.id)).pkg
    await runtime.adapterRequest(pkg,'preferences',{source:sid,position:0,value:'true'})
    runtime.closeTachiyomi()
    const prefs = k=>runtime.adapterRequest(k,'preferences',{source:sid})
    assert.equal((await prefs(pkg))[0].props.currentValue,true)
    assert.equal((await prefs(second))[0].props.currentValue,undefined)
    await catalog.removeTachiRepository(a.id)
    await assert.rejects(manage(a,'install'),/removed/)
    const result = await invokeTachi(one.id,'search',{ query:'Example' })
    assert.equal(result.hasNext,true)
    assert.equal(result.results[0].titleOriginal,'Fixture title')
    const id = result.results[0].sourceNovelId
    const title = await invokeTachi(one.id,'metadata',{id})
    assert.equal(title.description,'A title from HTML')
    assert.equal(title.mangaChapters[0].titleOriginal,'Fixture title - Sample')
    const chapter = title.mangaChapters[0].sourceChapterId
    const pages = await invokeTachi(one.id,'chapterPages',{id,chapter})
    assert.equal(pages.length,1)
    runtime.closeTachiyomi()
    const loaded = await tachiPageImage(one.id,id,chapter,1)
    assert.deepEqual(loaded.bytes,image)
    await catalog.addTachiRepository(a.url,fingerprint)
    assert.equal((await catalog.getCatalog()).items.length,2)
    await manage(a,'remove')
    assert.deepEqual((await registry.bridgeSources()).map(s => s.id),[two.id])
    await manage(b,'remove')
  } finally {
    runtime.closeTachiyomi()
    server.closeAllConnections()
    server.close()
    for (const [k,v] of Object.entries(env)) { if (v === undefined) delete process.env[k]; else process.env[k]=v }
    await delay(200)
    if (dir.startsWith(resolve(work,'adapter-test-'))) await rm(dir,{ recursive:true, force:true, maxRetries:15 })
  }
})
