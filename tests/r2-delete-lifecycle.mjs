import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdirSync,mkdtempSync,writeFileSync,existsSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'

test('only committed local removals sync to the exact matched R2 bucket', async () => {
  const root=mkdtempSync(join(tmpdir(),'inkrail-cloud-delete-'))
  const database=join(root,'fixture.db')
  writeFileSync(database,'')
  Object.assign(process.env, {
    DATA_DIR:root, DATABASE_URL:'file:'+database.replaceAll('\\','/'),
    INKRAIL_R2_PROFILE:'', INKRAIL_R2_ACCESS_KEY_ID:'fixture-key', INKRAIL_R2_SECRET_ACCESS_KEY:'fixture-secret',
    INKRAIL_R2_ENDPOINT:'https://'+'0'.repeat(32)+'.r2.cloudflarestorage.com', INKRAIL_R2_BUCKET:'fixture',
    INKRAIL_DISABLE_BACKGROUND_JOBS:'true'
  })
  execFileSync(process.execPath,['node_modules/prisma/build/index.js','db','push','--skip-generate'],{windowsHide:true})
  const {default:prisma}=await import('../server/lib/prisma.ts')
  const {removeManagedDownloads}=await import('../server/services/download-files.ts')
  const {r2Database,r2Status}=await import('../server/services/r2-state.ts')
  const {runR2Deletes}=await import('../server/services/r2-deletes.ts')
  const {r2Client,R2Error,createR2Client}=await import('../server/services/r2-client.ts')
  const {enqueueR2Deletes, recentlyDeletedR2, keepRecentlyDeletedR2, pendingR2BinPath, expediteR2BinDelete, r2BinReader}=await import('../server/services/r2-delete-queue.ts')
  const client=await r2Client()
  const keys=[]
  let remoteDenied=true
  const fake={...client,head:async()=>({size:4}),remove:async key=>{ keys.push(key); if(remoteDenied) throw new R2Error('denied',403) }}
  const inventory=await r2Database()
  try {
    mkdirSync(join(root,'archives'))
    mkdirSync(join(root,'cache'))
    const a=join(root,'archives','one.archive')
    const b=join(root,'archives','two.archive')
    const cache=join(root,'cache','never-r2.bin')
    for(const x of [a,b,cache])writeFileSync(x,'test')
    await assert.rejects(removeManagedDownloads(async(tx,stage)=>{await stage(new Set([a]));throw Error('fail')}),/fail/)
    assert(existsSync(a))
    assert.equal((await r2Status(client)).deletionPending,0)
    const result=await removeManagedDownloads(async(tx,stage)=>{await stage(new Set([a,b,cache]));return 2})
    assert.deepEqual(result,{removed:2,cleanupFailed:0,cloudQueued:2})
    assert(!existsSync(a))
    // A regenerated path supersedes the historical delete.
    writeFileSync(b,'new generation')
    await enqueueR2Deletes(prisma,'different-bucket',['archives/foreign.archive'])
    await runR2Deletes(fake)
    assert.deepEqual(keys,[])
    assert((await r2Status(client)).deletionNext > Date.now()+2*86400000)
    await prisma.$executeRawUnsafe('UPDATE InkrailR2Deletion SET next=0')
    await enqueueR2Deletes(prisma,client.identity,['archives/keep.archive'])
    const list=await recentlyDeletedR2(fake,0)
    const keep=list.items.find(item=>item.label==='keep.archive')
    assert(keep.canKeep)
    assert(keep.canOpen && keep.canPurge)
    assert.equal(await pendingR2BinPath(client.identity,keep.id),'archives/keep.archive')
    assert.equal(await pendingR2BinPath('different-bucket',keep.id),null)
    assert.equal((await r2BinReader(fake,keep.id,0)).total,1)
    assert.equal(await expediteR2BinDelete('different-bucket',keep.id),false)
    assert.equal(await keepRecentlyDeletedR2('different-bucket',keep.id),false)
    assert.equal(await keepRecentlyDeletedR2(client.identity,keep.id),true)
    assert.equal(await keepRecentlyDeletedR2(client.identity,keep.id),false)
    const due=list.items.find(item=>item.label==='one.archive')
    assert(!due.canKeep)
    assert.equal(await keepRecentlyDeletedR2(client.identity,due.id),false)
    inventory.prepare("INSERT INTO sync(target,owner,lease) VALUES (?,?,?)").run(client.identity,'uploading',Date.now()+60000)
    await runR2Deletes(fake)
    assert.deepEqual(keys,[])
    inventory.prepare("UPDATE sync SET lease=0 WHERE target=?").run(client.identity)
    await runR2Deletes(fake)
    assert.deepEqual(keys,['inkrail/archives/one.archive'])
    assert.equal((await r2Status(client)).deletionFailed,1)
    await prisma.$executeRawUnsafe('UPDATE InkrailR2Deletion SET next=0')
    remoteDenied=false
    await runR2Deletes(fake)
    assert.deepEqual(keys,['inkrail/archives/one.archive','inkrail/archives/one.archive'])
    assert.equal((await r2Status(client)).deletionPending,0)
    await enqueueR2Deletes(prisma,client.identity,['archives/force.archive'])
    const force=(await recentlyDeletedR2(fake,0)).items[0]
    assert.equal(await expediteR2BinDelete(client.identity,force.id),true)
    assert.equal(await keepRecentlyDeletedR2(client.identity,force.id),false)
    await runR2Deletes(fake)
    assert.equal(keys.at(-1),'inkrail/archives/force.archive')
    const novel=await prisma.novel.create({data:{slug:'queued-fixture',sourceNovelId:'fixture',sourceUrl:'https://example.test/x',indexUrl:'https://example.test/x',titleOriginal:'Fixture Read'}})
    const shelf=await prisma.library.create({data:{name:'fixture'}})
    await prisma.libraryNovel.create({data:{novelId:novel.id,libraryId:shelf.id}})
    await enqueueR2Deletes(prisma,client.identity,['archives/restored.archive','archives/changed.archive'])
    for(const [filename,novelId] of [['archives/restored.archive',novel.id],['archives/changed.archive','no-longer-listed']]) {
      await prisma.$executeRawUnsafe('INSERT INTO InkrailR2DeleteProof(target,path,novelId,etag,bytes) VALUES (?,?,?,?,?)',client.identity,filename,novelId,'expected-etag',123)
    }
    await prisma.$executeRawUnsafe('UPDATE InkrailR2Deletion SET next=0')
    await runR2Deletes({...fake,head:async()=>({etag:'a-replacement',size:123,type:null})})
    assert(!keys.some(k=>k.endsWith('restored.archive')||k.endsWith('changed.archive')))
    assert.equal((await r2Status(client)).deletionFailed,1)
    const calls=[]
    const saved=globalThis.fetch
    try {
      globalThis.fetch=async request=>{calls.push(request);return new Response(null,{status:204})}
      await createR2Client({endpoint:process.env.INKRAIL_R2_ENDPOINT,key:'fixture',secret:'fake',bucket:'fixture'}).remove('inkrail/archives/test #1.archive')
      assert.equal(calls[0].method,'DELETE')
      assert.equal(new URL(calls[0].url).pathname,'/fixture/inkrail/archives/test%20%231.archive')
    } finally {globalThis.fetch=saved}
  } finally {inventory.close();await prisma.$disconnect();rmSync(root,{recursive:true,force:true})}
})
