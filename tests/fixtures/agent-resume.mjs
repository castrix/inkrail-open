// Exercise a real translation job with an isolated database. The first provider
// stops after 80 paragraphs. A fresh route must receive exactly the interrupted batch.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = await mkdtemp(join(tmpdir(), 'inkrail-ai-resume-'))
const file = join(root, 'test.db')
Object.assign(process.env, { DATA_DIR:root, DATABASE_URL:'file:'+file.replaceAll('\\','/'),
  INKRAIL_AI_SECRET:randomUUID(), INKRAIL_ENABLE_TRANSLATION:'true', TRANSLATION_TARGET_LANGUAGE:'Indonesian' })
const realFetch = globalThis.fetch
let db, cli
try {
  await writeFile(file,'')
  execFileSync(process.execPath,['node_modules/prisma/build/index.js','db','push','--skip-generate'],{windowsHide:true,stdio:'pipe'})
  db = (await import('../../server/lib/prisma.ts')).default
  const {queueNovelTranslations,processTranslationJob}=await import('../../server/services/translation.ts')
  const {routerState,saveProvider,updatePlan,workerUsage}=await import('../../server/services/ai/state.ts')
  cli=(await import('../../server/services/codex-app-server.ts')).codexWorker
  const url='https://example.invalid/train'
  await db.novel.create({data:{id:'book',slug:'test',titleOriginal:'Train',sourceUrl:url,indexUrl:url,sourceSite:'test',sourceNovelId:'test'}})
  await db.glossaryTerm.create({data:{novelId:'book',source:'Lantern',translation:'Pelita Senja',locked:true}})
  const sourcePath=join(root,'source.md')
  await writeFile(sourcePath,'# Train\n\n'+Array.from({length:80},(_,n)=>'Paragraph '+(n+1)).join('\n\n')+'\n\nLantern arrived at gate 81.')
  await db.chapter.create({data:{id:'chapter',novelId:'book',position:1,sourceChapterId:'1',sourceUrl:url,titleOriginal:'Train',
    sourcePath,sourceHash:'test',scrapeStatus:'COMPLETED'}})
  await queueNovelTranslations('book',['chapter'])
  const job=await db.scrapeJob.findFirstOrThrow({where:{type:'TRANSLATE_CHAPTER'}})
  const checkpoint=join(root,'translation-work',job.id,'completed.json')
  saveProvider(0,'openrouter',{id:'openrouter/free',cost:'free',structured:true},'',randomUUID())
  updatePlan(1,list=>{list.find(p=>p.id==='codex').enabled=false})
  let first=0, interrupted, resumed=0
  globalThis.fetch=async (url,opts)=>{
    assert.equal(url,'https://openrouter.ai/api/v1/chat/completions')
    const req=JSON.parse(opts.body)
    const paragraphs=req.response_format.json_schema.schema.properties.paragraphs.required
    if(paragraphs.includes('p81')){
      interrupted=req.messages[1].content
      return Response.json({error:{message:'Quota exceeded'}},{status:429})
    }
    first++
    return Response.json({choices:[{message:{content:JSON.stringify({translatedTitle:'Kereta',
      paragraphs:Object.fromEntries(paragraphs.map(p=>[p,'Bagian '+p.slice(1)])),glossarySuggestions:[]})}}]})
  }
  await assert.rejects(processTranslationJob(job.id),{code:'AI_UNAVAILABLE'})
  assert.equal(JSON.parse(await readFile(checkpoint,'utf8')).result.paragraphs.length,80)
  const payload=JSON.parse(interrupted.split('SOURCE_JSON=')[1])
  assert.equal(payload.continuity.completed,80)
  assert.equal(payload.continuity.previous.at(-1).translation,'Bagian 80')
  assert.equal(payload.glossary[0].translation,'Pelita Senja')
  assert.deepEqual(Object.keys(payload.chapter.paragraphs),['p81'])
  const next=async request=>{
    assert.equal(request.prompt,interrupted)
    resumed++
    return {text:JSON.stringify({translatedTitle:'Kereta',paragraphs:{p81:'Pelita Senja tiba di gerbang 81.'},glossarySuggestions:[]}),model:'mock'}
  }
  cli.run=next
  updatePlan(2,list=>{ list.find(p=>p.id==='codex').enabled=true })
  await processTranslationJob(job.id)
  assert.equal(first,1)
  assert.equal(resumed,1)
  const translation=await db.translation.findFirstOrThrow()
  const chunks=(await readFile(translation.outputPath,'utf8')).trim().split('\n\n')
  assert.equal(chunks.length,82)
  assert.equal(chunks[80],'Bagian 80')
  assert.match(chunks[81],/Pelita Senja.*81/)
  assert.equal(translation.status,'TRANSLATED')
  await assert.rejects(readFile(checkpoint),{code:'ENOENT'})
  const attempts=routerState(true).recent.reverse().map(row=>[row.provider,row.issue])
  assert.equal(workerUsage().find(item=>item.provider==='openrouter').attempts,2)
  assert.deepEqual(attempts,[['openrouter',null],['openrouter','quota'],['codex',null]])
  console.log('Checkpoint resumed at 81. Prompt identical, glossary preserved, no duplicate paragraphs.',attempts)
} finally {
  globalThis.fetch=realFetch
  cli?.close()
  await db?.$disconnect()
  await rm(root,{recursive:true,force:true,maxRetries:4,retryDelay:300})
}
