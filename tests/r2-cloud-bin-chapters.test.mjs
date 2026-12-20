import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdirSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
const opaque=s=>Buffer.from(s).toString('base64url')

test('Cloud Bin reuses Library chapters, keeps plain gallery, and atomically guards chapter actions', async () => {
  const root=mkdtempSync(join(tmpdir(),'inkrail-cloud-chapters-'))
  const database=join(root,'fixture.db')
  writeFileSync(database,'')
  Object.assign(process.env, {
    DATA_DIR:root, DATABASE_URL:'file:'+database.replaceAll('\\','/'),
    INKRAIL_DISABLE_BACKGROUND_JOBS:'true'
  })
  execFileSync(process.execPath,['node_modules/prisma/build/index.js','db','push','--skip-generate'],{windowsHide:true})
  const {default:prisma}=await import('../server/lib/prisma.ts')
  const {novelDirectory,chapterDirectory}=await import('../server/services/storage.ts')
  const {r2BinCatalog,r2BinIndex,r2BinChapterAction,r2BinIndexPurge,r2BinIndexAction,r2BinManifest}=await import('../server/services/r2-bin-catalog.ts')
  const {ensureR2DeleteQueue,keepRecentlyDeletedR2,expediteR2BinDelete}=await import('../server/services/r2-delete-queue.ts')
  const {R2Error}=await import('../server/services/r2-client.ts')
  const missing = new Set()
  const remote = identity => ({
    identity,
    async head(key) {
      if (missing.has(key.slice(8))) throw new R2Error('missing',404)
      return {size:24}
    },
    async list(prefix) {
      const rows = await prisma.$queryRawUnsafe('SELECT path FROM InkrailR2Deletion WHERE target=?',identity)
      const keys = rows.filter(row => !missing.has(row.path) && ('inkrail/' + row.path).startsWith(prefix))
      const body = keys.map(row => '<Contents><Key>' + encodeURIComponent('inkrail/'+row.path) + '</Key></Contents>').join('')
      return '<ListBucketResult><EncodingType>url</EncodingType><IsTruncated>false</IsTruncated><KeyCount>' + keys.length + '</KeyCount>' + body + '</ListBucketResult>'
    }
  })
  try {
    const titles = await Promise.all([['tachi-kei.fixture','my-webtoon'],['hitomi','plain-gallery']].map(([sourceSite,slug])=>
      prisma.novel.create({data:{slug,sourceNovelId:slug,sourceUrl:'https://example.test/'+slug,indexUrl:'https://example.test/'+slug,titleOriginal:slug,sourceSite,mediaType:'MANGA'}})))
    const [webtoon,gallery]=titles
    const webDir=novelDirectory(webtoon), galDir=novelDirectory(gallery)
    mkdirSync(webDir,{recursive:true}); mkdirSync(galDir,{recursive:true})
    const ids=['c1234567890123456789.p2','c1234567890123456790.p1','c1234567890123456789.p1']
    writeFileSync(join(webDir,'manga-chapters.json'),JSON.stringify({deferredChapters:true,pages:[],mangaChapters:[
      {sourceChapterId:'1234567890123456789',titleOriginal:'Episode 7: Arrival',sourcePageIds:[]},
      {sourceChapterId:'1234567890123456790',titleOriginal:'Episode 8: Departure',sourcePageIds:[]},
      {sourceChapterId:'1234567890123456791',titleOriginal:'No pending copy',sourcePageIds:[]}
    ]}))
    await prisma.mangaPage.createMany({data:[
      ...ids.map((sourcePageId,i)=>({novelId:webtoon.id,sourcePageId,position:i+1,sourceUrl:'https://example.test/page'})),
      {novelId:gallery.id,sourcePageId:'1',position:1,sourceUrl:'https://example.test/gallery'}
    ]})
    await ensureR2DeleteQueue(prisma)
    const next=Date.now()+120000
    const folders=[webDir,galDir].map(dir=>'library/'+dir.split(/[\\/]/).at(-1)+'/')
    const keys=ids.map((_,i)=>folders[0]+'pages/'+('00000'+(i+1)).slice(-6)+'.jpg')
    for(const path of [...keys,folders[1]+'pages/000001.png'])await prisma.$executeRawUnsafe(
      "INSERT INTO InkrailR2Deletion(target,path,next) VALUES ('test',?,?)",path,next)
    const grouped=await r2BinCatalog(remote('test'),0,10)
    assert.equal(grouped.total,2);assert.equal(grouped.files,4)
    const rootIndex=await r2BinIndex(remote('test'),opaque(folders[0]),0)
    assert.deepEqual(rootIndex.chapters.map(c=>[c.label,c.count]),[['Episode 7: Arrival',2],['Episode 8: Departure',1]])
    const [first,last]=rootIndex.chapters
    assert.equal(first.firstPageId,opaque(keys[2]))
    const detail=await r2BinIndex(remote('test'),opaque(folders[0]),0,first.id)
    assert.deepEqual(detail.items.map(p=>[p.position,p.name]),[[1,'000003.jpg'],[2,'000001.jpg']])
    assert.equal((await r2BinIndex(remote('test'),opaque(folders[1]),0)).chapters.length,0)
    const fromCard=await r2BinManifest(remote('test'),{titleId:opaque(folders[0])})
    assert.equal(fromCard.activeChapter,first.id)
    assert.equal(fromCard.items[0].id,first.firstPageId)
    const fromSettings=await r2BinManifest(remote('test'),{id:opaque(keys[1])})
    assert.equal(fromSettings.activeChapter,last.id)
    assert.equal(await r2BinManifest(remote('test'),{titleId:opaque(folders[1]),id:opaque(keys[1])}),null)
    assert.equal(await r2BinManifest(remote('test'),{chapter:first.id,id:opaque(keys[1])}),null)
    assert.equal(await r2BinManifest(remote('wrong'),{id:opaque(keys[1])}),null)
    assert.equal((await r2BinCatalog(remote('test'),0,0)).total,2)
    assert.equal((await r2BinCatalog(remote('test'),0,1,'WebToOn')).files,3)
    assert.equal((await r2BinCatalog(remote('test'),0,1,'','files')).items[0].count,3)
    assert.equal((await r2BinCatalog(remote('test'),1,1,'','title')).items[0].title,'plain-gallery')
    assert.equal(await r2BinChapterAction(remote('wrong'),opaque(folders[0]),first.id,first.revision,'keep'),false)
    await prisma.$executeRawUnsafe('UPDATE InkrailR2Deletion SET next=? WHERE target=? AND path=?',next+1,'test',keys[2])
    assert.equal(await r2BinChapterAction(remote('test'),opaque(folders[0]),first.id,first.revision,'keep'),false)
    assert.equal((await r2BinIndex(remote('test'),opaque(folders[0]),0,first.id)).total,2)
    const changed=(await r2BinIndex(remote('test'),opaque(folders[0]),0)).chapters[0]
    assert.equal(await r2BinChapterAction(remote('test'),opaque(folders[0]),changed.id,changed.revision,'keep'),true)
    assert.equal((await r2BinIndex(remote('test'),opaque(folders[0]),0)).count,1)
    assert.equal(await r2BinChapterAction(remote('test'),opaque(folders[0]),last.id,last.revision,'purge'),true)
    assert.equal((await r2BinIndex(remote('test'),opaque(folders[0]),0)).chapters[0].canPurge,false)
    assert.equal((await r2BinIndex(remote('test'),opaque(folders[1]),0)).items[0].canPurge,true)
    const scope='index-guard', adjacent=folders[0].slice(0,-1)+'-alt/pages/000001.jpg'
    for(const path of [...keys,adjacent])await prisma.$executeRawUnsafe(
      'INSERT INTO InkrailR2Deletion(target,path,next) VALUES (?,?,?)',scope,path,next)
    const before=await r2BinIndex(remote(scope),opaque(folders[0]),0)
    assert.equal(before.canPurgeIndex,true)
    assert.equal(await r2BinIndexPurge(remote('wrong'),opaque(folders[0]),before.indexRevision),false)
    const added=folders[0]+'pages/000004.jpg'
    await prisma.$executeRawUnsafe('INSERT INTO InkrailR2Deletion(target,path,next) VALUES (?,?,?)',scope,added,next)
    assert.equal(await r2BinIndexPurge(remote(scope),opaque(folders[0]),before.indexRevision),false)
    assert.equal((await r2BinIndex(remote(scope),opaque(folders[0]),0)).items.filter(p=>p.canPurge).length,4)
    // A mixed index is not available for another whole-index purge.
    await prisma.$executeRawUnsafe('UPDATE InkrailR2Deletion SET next=? WHERE target=? AND path=?',0,scope,added)
    const mixed=await r2BinIndex(remote(scope),opaque(folders[0]),0)
    assert.equal(mixed.canPurgeIndex,false)
    assert.equal(await r2BinIndexPurge(remote(scope),opaque(folders[0]),mixed.indexRevision),false)
    assert.equal((await r2BinIndex(remote(scope),opaque(folders[0]),0)).items.filter(p=>p.canPurge).length,3)
    await prisma.$executeRawUnsafe('UPDATE InkrailR2Deletion SET next=? WHERE target=? AND path=?',next,scope,added)
    const exact=await r2BinIndex(remote(scope),opaque(folders[0]),0)
    assert.equal(await r2BinIndexPurge(remote(scope),opaque(folders[0]),exact.indexRevision),true)
    assert.equal((await r2BinIndex(remote(scope),opaque(folders[0]),0)).items.filter(p=>p.canPurge).length,0)
    assert.equal((await r2BinIndex(remote(scope),opaque(adjacent.split('/').slice(0,2).join('/')+'/'),0)).canPurgeIndex,true)

    const many='long-gallery', paths=Array.from({length:75},(_,i)=>folders[1]+'pages/'+String(i+1).padStart(6,'0')+'.jpg')
    for (const path of [...paths,adjacent]) {
      await prisma.$executeRawUnsafe('INSERT INTO InkrailR2Deletion(target,path,next) VALUES (?,?,?)',many,path,next)
      await prisma.$executeRawUnsafe('INSERT INTO InkrailR2DeleteProof(target,path,novelId,etag,bytes) VALUES (?,?,?,?,?)',many,path,gallery.id,'fixture',24)
    }
    const end=await r2BinManifest(remote(many),{id:opaque(paths.at(-1))})
    assert.equal(end.items.length,75)
    assert.equal(end.items.at(-1).position,75)
    const pending=await r2BinIndex(remote(many),end.titleId,0)
    assert.equal(pending.items.length,60)
    assert.equal(await keepRecentlyDeletedR2(many,opaque(paths[0]),next+2),false)
    assert.equal(await expediteR2BinDelete(many,opaque(paths[0]),next+2),false)
    assert.equal(await keepRecentlyDeletedR2(many,opaque(paths[0]),next),true)
    assert.equal(await r2BinIndexAction(remote(many),end.titleId,pending.indexRevision,'keep'),false)
    const current=await r2BinIndex(remote(many),end.titleId,0)
    assert.equal(await r2BinIndexAction(remote(many),end.titleId,current.indexRevision,'keep'),true)
    assert.equal((await r2BinCatalog(remote(many),0,5)).files,1)
    assert.deepEqual(await prisma.$queryRawUnsafe('SELECT path FROM InkrailR2DeleteProof WHERE target=?',many),[{path:adjacent}])
    assert.equal(await r2BinManifest(remote(many),{id:opaque(paths.at(-1))}),null)

    const novel=await prisma.novel.create({data:{slug:'novel-demo',sourceNovelId:'night',sourceSite:'fixture',sourceUrl:'https://example.test',indexUrl:'https://example.test',titleOriginal:'Lantern',mediaType:'NOVEL',author:'River Song'}})
    const chapter=await prisma.chapter.create({data:{novelId:novel.id,sourceChapterId:'a',position:4,titleOriginal:'Homecoming',sourceUrl:'https://example.test/4'}})
    const novelPath=chapterDirectory(novel,chapter).slice(root.length+1).replaceAll('\\','/')+'/source.md'
    await prisma.$executeRawUnsafe('INSERT INTO InkrailR2Deletion(target,path,next) VALUES (?,?,?)',many,novelPath,next)
    const byAuthor=await r2BinCatalog(remote(many),0,5,'river')
    assert.equal(byAuthor.total,1)
    assert.equal(byAuthor.items[0].mediaType,'NOVEL')
    const text=await r2BinManifest(remote(many),{id:opaque(novelPath)})
    assert.equal(text.chapters[0].label,'Homecoming')
    assert.equal(text.items[0].name,'source.md')

    // A local deletion can have no R2 object. Counts, cover, manifest and
    // actions must all use the same verified subset, including on old links.
    const partial=remote('partial')
    for (const path of keys) await prisma.$executeRawUnsafe(
      'INSERT INTO InkrailR2Deletion(target,path,next) VALUES (?,?,?)',partial.identity,path,next)
    missing.add(keys[0])
    const summary=await r2BinCatalog(partial,0,1)
    assert.equal(summary.files,2)
    assert.equal(summary.unavailable,1)
    assert.equal(summary.items[0].coverId,opaque(keys[1]))
    const group=opaque(folders[0])
    const visible=await r2BinIndex(partial,group,0)
    assert.equal(visible.chapters[0].count,1)
    const read=await r2BinManifest(partial,{titleId:group})
    assert.deepEqual(read.items.map(item=>item.id),[opaque(keys[2])])
    await assert.rejects(r2BinManifest(partial,{id:opaque(keys[0])}),{statusCode:410})
    missing.add(keys[1])
    await assert.rejects(r2BinManifest(partial,{titleId:group,chapter:visible.chapters[1].id}),{statusCode:410})
    assert.equal(await r2BinIndexAction(partial,group,visible.indexRevision,'purge'),false)
    const now=await r2BinIndex(partial,group,0)
    assert.equal(now.count,1)
    assert.equal(await r2BinIndexAction(partial,group,now.indexRevision,'keep'),true)
    assert.deepEqual(await prisma.$queryRawUnsafe('SELECT path FROM InkrailR2Deletion WHERE target=? ORDER BY path',partial.identity),
      keys.slice(0,2).map(path=>({path})))
    const empty=await r2BinCatalog(partial,0,0)
    assert.equal(empty.total,0)
    assert.equal(empty.files,0)
    assert.equal(empty.unavailable,2)
    await assert.rejects(r2BinManifest(partial,{titleId:group}),{statusCode:410})
    await assert.rejects(r2BinIndex(partial,group,0),{statusCode:410})
  } finally { await prisma.$disconnect();rmSync(root,{recursive:true,force:true}) }
})
