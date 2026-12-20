import assert from 'node:assert/strict'
import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { present, protectNames } from '../server/services/dictionary/names.ts'
import { representativeSkins } from '../shared/utils/representative-skins.ts'
import { orderDictionaryResults } from '../shared/utils/dictionary.ts'
import { visualPassages, sampleVisualPassages } from '../server/services/dictionary/visual-passages.ts'

const person = (id,originalName,translatedName,aliases=[]) => ({
  id,originalName,translatedName,aliasesJson:JSON.stringify(aliases),type:'CHARACTER',firstPosition:1,locked:false
})

test('dictionary sorts only character slots by read chapters and keeps search relevance and recency ties',()=>{
  const row=(name,count,type='CHARACTER')=>({name,entry:{type,mentionedChapterCount:count}})
  const recent=[row('shir',1),row('shire',undefined,'PLACE'),row('shira',4),row('ashir',undefined,'MONSTER'),
    row('shirin',8),row('gray',27),row('shirley',4)]
  const names=rows=>rows.map(item=>item.name)
  assert.deepEqual(names(orderDictionaryResults(recent,'')),['gray','shire','shirin','ashir','shira','shirley','shir'])
  assert.deepEqual(names(orderDictionaryResults(recent,'shir')),['shir','shire','shirin','shira','shirley','ashir','gray'])
  assert.deepEqual(names(recent),['shir','shire','shira','ashir','shirin','gray','shirley'])
  const pages=Array.from({length:48},(_,i)=>row(String(i),i))
  assert.equal(orderDictionaryResults(pages,'')[0].name,'47')
})

test('overlapping Chinese names, punctuation, wrong provider output and exact terms',()=>{
  const g=protectNames([person('1','林安','Lin An'),person('2','林安.明','Ming'),person('3','青蓮','Lotus')],
    [{source:'青蓮',translation:'Teratai',locked:true}],'林安.明與林安青蓮')
  assert.equal(g.encode('林安.明與林安'), '⟦1⟧與⟦2⟧')
  assert.equal(g.encode('林安甲明'), '⟦2⟧甲明')
  assert.equal(g.restore('⟦1⟧與⟦2⟧','⟦2⟧ dan ⟦1⟧'), 'Lin An dan Ming')
  assert.equal(g.restore('⟦3⟧','⟦3⟧'),'Teratai')
  assert.throws(()=>g.restore('⟦1⟧','Lin An'))
  assert.throws(()=>g.restore('⟦2⟧','⟦1⟧'))
  assert.throws(()=>g.restore('⟦2⟧','⟦2⟧ ⟦2⟧'))
  assert.throws(()=>g.restore('⟦2⟧ ⟦2⟧','Lin An'))
  assert.equal(g.restore('⟦2⟧','⟦2⟧Buku'),'Lin An Buku')
  const latin=protectNames([person('l','Ann','Ana')],[],'Ann and Anna')
  assert.equal(latin.encode('Ann and Anna'),'⟦1⟧ and Anna')
})

test('confirmed epithets keep their own translation, historical spellings stay out of the source',()=>{
  const e={...person('1','Laird','Tuan'),displayAliases:[
    {originalName:'Ice Key',name:'Kunci Es',kind:'alias'},
    {originalName:'Lairde',name:'Lairde',kind:'spelling'}]}
  assert.deepEqual(present([e],'Ice Key arrived.'),[e])
  assert.deepEqual(present([e],'Lairde arrived.'),[])
  const guard=protectNames([e],[],'Laird took the title Ice Key.')
  const encoded=guard.encode('Laird took the title Ice Key.')
  assert.equal(guard.restore(encoded,encoded),'Tuan took the title Kunci Es.')
  const ambiguous=protectNames([e,person('2','Ice Key','Kunci Dingin')],[],'Ice Key')
  assert.equal(ambiguous.encode('Ice Key'),'Ice Key')
})

test('early identifying details survive competing outfit and equipment mentions',()=>{
  const rows=Array.from({length:95},(_,i)=>visualPassages({position:i+1,sourceHash:'h',chapterId:'c'+i},
    '# Chapter\n'+(i===11?'他看見鏡子裡的林安，黑髮黑瞳，五官柔和。':'林安穿著法袍，拿起長劍，走過人群。'),['林安'],i===0)).flat()
  const sample=sampleVisualPassages(rows,980)
  assert.ok(sample.some(r=>r.position===12&&r.text.includes('黑髮黑瞳')))
  assert.ok(sample.reduce((total,p)=>total+p.text.length,0)<=980)
})

test('a rare measured height survives competing generic details and remains dated',()=>{
  const rows=Array.from({length:400},(_,i)=>visualPassages({position:i+1,sourceHash:'h',chapterId:'c'+i},
    '# Chapter\n'+(i===225?'林安的身形不算單薄，已經有一米八五了。':'林安長髮披肩，穿著法袍，拿起長劍，走過人群。'),['林安'],i===0)).flat()
  const sample=sampleVisualPassages(rows,2900)
  assert.ok(sample.some(r=>r.position===226&&r.measured&&r.text.includes('一米八五')))
  assert.equal(sample.filter(r=>r.measured).length,1)
  assert.ok(sample.reduce((total,p)=>total+p.text.length,0)<=2900)
})

test('visual sampling reaches the last arc on long books and bounds the prompt',()=>{
  const rows=[]
  for (let n=1;n<=350;n++) {
    const line=n===314?'Ann disguised herself with a mask.':'Ann wore a traveling coat and carried a long wand.'
    rows.push(...visualPassages({position:n,sourceHash:'hash'+n,chapterId:'ch'+n},'# Heading\n\nAnna arrived.\n\n'+line,['Ann']))
  }
  assert.equal(rows.length,350)
  const sampled=sampleVisualPassages(rows,4800)
  assert.equal(sampled[0].position,1)
  assert.equal(sampled.at(-1).position,350)
  assert.ok(sampled.some(p=>p.position===314 && p.category==='change'))
  assert.ok(sampled.reduce((s,p)=>s+p.text.length,0)<=4800)
  assert.equal(new Set(sampled.map(p=>p.ref)).size,sampled.length)
  const selected=representativeSkins([79,15,340,161].map(introducedAtPosition=>({introducedAtPosition})),3)
  assert.deepEqual(selected.map(s=>s.introducedAtPosition),[15,161,340])
  assert.equal(representativeSkins(selected,1)[0].introducedAtPosition,15)
})

test('source worker learns from earlier Chinese, rejects a false alias and a swapped translation, dates a real rename and supports Legacy', async t=>{
  const root=await mkdtemp(join(tmpdir(),'inkrail-identity-'))
  const file=join(root,'novel.db')
  Object.assign(process.env,{DATA_DIR:root,DATABASE_URL:'file:'+file.replaceAll('\\','/'),INKRAIL_AI_SECRET:randomUUID(),INKRAIL_ENABLE_TRANSLATION:'true'})
  await writeFile(file,'')
  execFileSync(process.execPath,['node_modules/prisma/build/index.js','db','push','--skip-generate'],{windowsHide:true,stdio:'pipe'})
  const db=(await import('../server/lib/prisma.ts')).default
  const {processEncyclopediaJob}=await import('../server/services/encyclopedia.ts')
  const {queueNovelTranslations,processTranslationJob}=await import('../server/services/translation.ts')
  const {dictionaryMode,setDictionaryMode,loadFacts}=await import('../server/services/dictionary/store.ts')
  const {dictionaryView,stableNames}=await import('../server/services/dictionary/identity.ts')
  const {readerDictionary}=await import('../server/services/reader-dictionary.ts')
  const {visualEvidence}=await import('../server/services/character-visuals.ts')
  const {novelReference}=await import('../server/services/dictionary/reference.ts')
  const {saveProvider,routerState}=await import('../server/services/ai/state.ts')
  const {codexWorker}=await import('../server/services/codex-app-server.ts')
  const fetch=globalThis.fetch
  t.after(async()=>{globalThis.fetch=fetch;codexWorker.close();await db.$disconnect();await rm(root,{recursive:true,force:true,maxRetries:4})})
  const url='https://example.invalid/story'
  const novelId='story'
  await db.novel.create({data:{id:novelId,slug:'book',titleOriginal:'天河',sourceUrl:url,indexUrl:url,sourceSite:'test',sourceNovelId:'story'}})
  const texts=['林安是個黑髮少年，身材高大。','林安和林俊來到了青松派。\n\n林安改名為雲山。','雲山是個白髮老人。']
  for (const [index,text] of texts.entries()){
    const id='c'+(index+1)
    const path=join(root,id+'.md')
    await writeFile(path,'# 天河\n\n'+text)
    await db.chapter.create({data:{id,novelId,sourceChapterId:id,position:index+1,titleOriginal:'天河',sourceUrl:url,
      sourcePath:path,sourceHash:id,scrapeStatus:'COMPLETED'}})
  }
  const original=person('a','林安','Lin An',['林安','Lin An','林俊','Lin Jun'])
  const friend=person('b','林俊','Lin Jun')
  const bad=person('d','孟安','Lin Jun',['孟安','Meng An','林俊','Lin Jun'])
  assert.equal(stableNames([original,friend,bad],[{source:'林俊',translation:'Lin Jun',locked:false}]).get('d'),'Meng An')
  await db.encyclopediaEntry.createMany({data:[original,friend].map(e=>({...e,novelId,firstChapterId:'c1'}))})
  await db.encyclopediaMention.create({data:{entryId:'a',chapterId:'c1',chapterPosition:1,description:'Petualang',sourceHash:'c1'}})
  await db.encyclopediaScan.create({data:{chapterId:'c2',sourceHash:'c2',identityVersion:2,status:'COMPLETED'}})
  assert.equal(dictionaryMode(),'consistent')
  assert.equal(await queueNovelTranslations(novelId,['c2']),1)
  saveProvider(0,'openrouter',{id:'openrouter/free',cost:'free',structured:true},'',randomUUID())
  const scan=await db.scrapeJob.findFirstOrThrow({where:{type:'EXTRACT_ENTITIES'}})
  const translation=await db.scrapeJob.findFirstOrThrow({where:{type:'TRANSLATE_CHAPTER'}})
  const blank={gender:'unknown',physicalDescription:'',quote:'',previousName:'',previousTranslatedName:'',event:'none'}
  const row=(originalName,translatedName,extra={})=>({...blank,type:'CHARACTER',physicalStage:'none',originalName,translatedName,shortDescription:'Petualang',...extra})
  let originalPrompt
  codexWorker.run=async req=>{
    if(req.prompt.includes('CHAPTERS_JSON=')){
      const rows=[
        row('林安','Lin Jun',{quote:'林安和林俊來到了青松派。',event:'alias',previousName:'林俊',previousTranslatedName:'Lin Jun'}),
        row('林俊','Lin Jun'),row('青松派','Sekte Pinus',{type:'SECT'}),
        row('雲山','Yun Shan',{quote:'林安改名為雲山。',event:'rename',previousName:'林安',previousTranslatedName:'Lin An'}),
        row('幽靈','Ghost',{type:'MONSTER'})]
      return {text:JSON.stringify({chapters:[{chapterId:'c2',entities:rows,world:{setting:'Ada sekte.',attire:'',quote:'來到了青松派。'}}]}),model:'stub'}
    }
    if(req.prompt.includes('EXCERPTS_JSON=')){
      const excerpts=JSON.parse(req.prompt.split('EXCERPTS_JSON=')[1])
      assert.ok(excerpts.every(e=>e.position===1))
      assert.ok(!req.prompt.includes('白髮老人'))
      const {ref}=excerpts.find(e=>e.name==='林安')
      return {model:'stub',text:JSON.stringify({world:{setting:'',attire:'',quote:''},nameChanges:[],updates:[{...blank,ref,quote:texts[0],gender:'male',physicalDescription:'Remaja tinggi berambut hitam.'}]})}
    }
    originalPrompt=req.prompt
    return {text:JSON.stringify({translatedTitle:'Langit',paragraphs:{p1:'Lin Jun',p2:'Lin An'},glossarySuggestions:[],identityUpdates:[]}),model:'stub'}
  }
  await processEncyclopediaJob(scan.id)
  assert.equal((await db.encyclopediaScan.findFirstOrThrow()).identityVersion,3)
  assert.equal((await db.encyclopediaEntry.count()),4)
  globalThis.fetch=async (url,opts)=>{
    const prompt=JSON.parse(opts.body).messages[1].content
    assert.equal(prompt,originalPrompt)
    const input=JSON.parse(prompt.split('SOURCE_JSON=')[1])
    assert.equal(input.knownEntities.find(e=>e.originalName==='林安').gender,'male')
    assert.ok(!prompt.includes('白髮老人'))
    const t=name=>Object.keys(input.names).find(k=>input.names[k].source===name)
    const result={translatedTitle:'Langit',paragraphs:{p1:t('林安')+' dan '+t('林俊')+' tiba di '+t('青松派')+'.',p2:t('林安')+' berganti nama menjadi '+t('雲山')+'.'},
      glossarySuggestions:[]}
    return Response.json({choices:[{message:{content:JSON.stringify(result)}}]})
  }
  await processTranslationJob(translation.id)
  const finished=await db.translation.findFirstOrThrow()
  assert.equal(finished.status,'TRANSLATED')
  assert.match(await readFile(finished.outputPath,'utf8'),/Lin An dan Lin Jun tiba di Sekte Pinus\.\n\nLin An berganti nama menjadi Yun Shan\./)
  assert.equal(routerState(true).recent.some(x=>x.issue==='format'),true)
  assert.deepEqual((await readerDictionary({novelId,id:'c3',position:3},null)).entities,[])
  await db.readingProgress.create({data:{novelId,chapterId:'c2',position:0.45}})
  const before=await readerDictionary({novelId,id:'c2',position:2},null)
  const first=before.entities.find(e=>e.id==='a')
  assert.equal(first.gender,'male')
  assert.deepEqual(first.nameHistory,[])
  assert.equal(first.aliases.includes('Lin Jun'),false)
  assert.match(first.romanization,/Lin An/i)
  assert.equal((await visualEvidence(novelId,'a',1)).grounded.includes('Remaja tinggi berambut hitam.'),true)
  const {encyclopediaEntries:entries}=await novelReference({id:novelId},2)
  assert.equal(entries.find(e=>e.id==='a').mentionedChapterCount,2)
  assert.equal(entries.find(e=>e.type==='SECT').mentionedChapterCount,undefined)
  const rewind=(await novelReference({id:novelId},1)).encyclopediaEntries
  assert.equal(rewind.find(e=>e.id==='a').mentionedChapterCount,1)
  assert.equal(rewind.find(e=>e.id==='b').mentionedChapterCount,0)
  const next=entries.find(e=>e.originalName==='雲山')
  assert.equal(next.nameHistory[0].name,'Lin An')
  assert.equal(next.gender,'male')
  assert.equal(next.nameHistory[0].position,2)
  assert.equal(entries.find(e=>e.id==='b').gender,'unknown')
  assert.match(entries.find(e=>e.type==='SECT').description,/Pinyin/)
  assert.equal(entries.find(e=>e.type==='SECT').fullDescription,'Petualang')
  assert.equal(loadFacts(novelId,2).length,4)
  assert.ok((await visualEvidence(novelId,'a',2)).grounded.includes('Story world: Ada sekte.'))
  assert.ok(!(await visualEvidence(novelId,'a',1)).grounded.includes('Story world: Ada sekte.'))
  const {completeIdentities}=await import('../server/services/dictionary/evidence.ts')
  const complete=entries.find(e=>e.originalName==='林安')
  assert.equal(await completeIdentities(root,'never',{novelId,position:3,novel:{sourceLanguage:'zh'}},'id',[complete],
    ()=>assert.fail('A known identity must not trigger another lookup')),false)
  await db.characterVisualProfile.create({data:{id:'profile',novelId,entryId:'a',firstPosition:1,lastPosition:3,evidenceThroughPosition:3}})
  await db.characterSkin.createMany({data:[1,2,3].map(n=>({profileId:'profile',introducedAtPosition:n,name:'Design '+n,
    description:'Outfit '+n,status:'APPROVED',prompt:'test',imagePath:'test.png'}))})
  const restricted=await readerDictionary({novelId,id:'c3',position:3},null)
  assert.equal(restricted.entities.some(e=>e.originalName==='雲山'),false)
  assert.equal(restricted.entities.find(e=>e.id==='a').lockedSkinCount,2)
  const {skinForReader}=await import('../server/services/dictionary/skin-evidence.ts')
  const secondDesign=await db.characterSkin.findFirstOrThrow({where:{profileId:'profile',introducedAtPosition:2}})
  const locked=error=>error.statusCode===423 && error.statusMessage==='Skin locked'
  await assert.rejects(skinForReader(secondDesign.id),locked)
  // Future proposals should appear only as anonymous slots. Exclude dismissed
  // items, profiles for future identities, and stale metadata from a later scan.
  await db.characterSkin.createMany({data:['PROPOSED','DISMISSED'].map((status,i)=>({
    profileId:'profile',introducedAtPosition:4+i,name:'Secret costume',status,prompt:'Secret prompt'
  }))})
  await db.characterVisualProfile.update({where:{id:'profile'},data:{
    error:'Secret profile error',skinDetectionError:'Secret scan error',visualIdentityJson:'{"details":"Secret notes"}'
  }})
  await db.characterVisualProfile.create({data:{
    id:'alias-profile',novelId,entryId:next.id,firstPosition:1,lastPosition:2,evidenceThroughPosition:2,
    skins:{create:{name:'Secret alias',status:'PROPOSED',introducedAtPosition:3,prompt:'Secret prompt'}}
  }})
  const atOne=await novelReference({id:novelId},1)
  assert.equal(atOne.characterVisuals.length,1)
  assert.deepEqual(atOne.characterVisuals[0].skins.slice(1),Array.from({length:3},()=>({locked:true})))
  assert.equal(atOne.characterVisuals[0].lockedSkinCount,3)
  assert.equal(atOne.characterVisuals[0].evidenceThroughPosition,1)
  assert.equal(atOne.encyclopediaEntries.find(e=>e.id==='a').lockedSkinCount,3)
  assert.doesNotMatch(JSON.stringify(atOne),/Secret|Design 2|Outfit 3/)
  assert.equal(JSON.stringify(atOne).includes(secondDesign.id),false)
  await db.characterVisualProfile.delete({where:{id:'alias-profile'}})
  await db.characterSkin.deleteMany({where:{profileId:'profile',introducedAtPosition:{gt:3}}})
  assert.equal(restricted.entities.find(e=>e.id==='a').latestSkin.description,'Outfit 1')
  assert.deepEqual(restricted.entities.find(e=>e.id==='a').skinChoices.map(k=>k.description),['Outfit 1'])
  assert.equal(JSON.stringify(restricted).includes('Outfit 2'),false)
  await db.readingProgress.update({where:{novelId},data:{position:1}})
  const linked=(await readerDictionary({novelId,id:'c3',position:3},'Yun Shan')).entities.find(e=>e.originalName==='雲山')
  assert.equal(linked.latestSkin.description,'Outfit 2')
  assert.equal(linked.lockedSkinCount,1)
  assert.equal((await skinForReader(secondDesign.id)).id,secondDesign.id)
  assert.deepEqual(linked.skinChoices.map(k=>k.description),['Outfit 1','Outfit 2'])
  assert.equal((await novelReference({id:novelId},2)).encyclopediaEntries.find(e=>e.originalName==='雲山').latestSkin.description,'Outfit 2')
  assert.equal(linked.firstIntroduction.chapter.position,1)
  assert.equal(linked.lastAppearanceBeforeChapter.chapter.position,2)
  assert.equal(linked.throughPosition,2)
  assert.equal((await readerDictionary({novelId,id:'c2',position:2},null)).entities.find(e=>e.id==='a').latestSkin.position,1)
  await db.encyclopediaMention.create({data:{entryId:'a',chapterId:'c3',chapterPosition:3,description:'Outfit 2',sourceHash:'c3'}})
  await assert.rejects(skinForReader(secondDesign.id),locked)
  assert.equal((await readerDictionary({novelId,id:'c3',position:3},null)).entities.find(e=>e.id==='a').lockedSkinCount,2)
  assert.equal((await readerDictionary({novelId,id:'c3',position:3},null)).entities.find(e=>e.id==='a').latestSkin.position,1)
  assert.equal((await novelReference({id:novelId},2)).characterVisuals[0].skins[1].locked,true)
  assert.equal((await novelReference({id:novelId},3)).characterVisuals[0].skins[1].locked,false)
  const scene='The hero carries a silver sword and shield.'
  await db.encyclopediaMention.update({where:{entryId_chapterId:{entryId:'a',chapterId:'c3'}},data:{description:scene}})
  await db.characterSkin.update({where:{id:secondDesign.id},data:{description:'First look',prompt:'Known context: '+scene}})
  await assert.rejects(skinForReader(secondDesign.id),locked)
  const protectedProfile=(await novelReference({id:novelId},2)).characterVisuals[0]
  assert.deepEqual(protectedProfile.skins[1],{locked:true})
  assert.equal(protectedProfile.lockedSkinCount,2)
  assert.doesNotMatch(JSON.stringify(protectedProfile),/First look|silver sword/)
  const {queueDictionaryReconciliation,processDictionaryReconcileJob}=await import('../server/services/encyclopedia.ts')
  const {transitionCandidates}=await import('../server/services/dictionary/transitions.ts')
  const ida=person('x','Ida','Ida'),eva=person('y','Eva','Eva')
  assert.equal(transitionCandidates('Idaho changed her name to Eva.','en',[ida,eva]).length,0)
  assert.equal(transitionCandidates('Ida visited Eva.','en',[ida,eva]).length,0)
  assert.equal(transitionCandidates('Ida changed her name to Eva.','en',[ida,eva]).length,1)
  assert.equal(transitionCandidates('Ida changed her name to Eva.','en',[{...ida,nameHistory:[{originalName:'Eva'}]},eva]).length,0)
  await assert.rejects(queueDictionaryReconciliation(novelId,false,'c3'))
  const extra=join(root,'c4.md')
  await writeFile(extra,'# 深夜\n\n雲山轉生為明月。\n\n明月詢問林俊的本名，林俊沉默了。')
  await db.chapter.create({data:{id:'c4',novelId,sourceChapterId:'c4',position:4,titleOriginal:'深夜',sourceUrl:url,
    sourcePath:extra,sourceHash:'c4',scrapeStatus:'COMPLETED'}})
  await db.encyclopediaEntry.create({data:{...person('moon','明月','Ming Yue'),firstPosition:4,novelId,firstChapterId:'c4'}})
  await db.encyclopediaMention.createMany({data:[next.id,'moon','b'].map(entryId=>({entryId,chapterId:'c4',chapterPosition:4,description:'Tamu',sourceHash:'c4'}))})
  await db.readingProgress.update({where:{novelId},data:{chapterId:'c4',position:1}})
  const review=await queueDictionaryReconciliation(novelId,false,'c4')
  codexWorker.run=async req=>{
    const {transitions,passages}=JSON.parse(req.prompt.split('REVIEW_JSON=')[1])
    assert.ok(passages.every(p=>p.name!=='雲山'))
    assert.deepEqual(transitions.map(t=>[t.first,t.second]),[['雲山','明月']])
    return {model:'stub',text:JSON.stringify({decisions:{t0:'first_to_second_new_body'},details:[]})}
  }
  await processDictionaryReconcileJob(review.id)
  const moon=(await readerDictionary({novelId,id:'c5',position:5},'Ming Yue')).entities.find(e=>e.id==='moon')
  assert.equal(moon.nameHistory[0].name,'Yun Shan')
  assert.equal(moon.nameHistory[0].newBody,true)
  assert.equal(moon.firstIntroduction.chapter.position,1)
  assert.equal(moon.lastAppearanceBeforeChapter.chapter.position,4)
  assert.equal(moon.gender,'unknown')
  assert.equal(moon.latestSkin,undefined)
  assert.equal(moon.skinChoices,undefined)
  assert.equal((await novelReference({id:novelId},4)).encyclopediaEntries.find(e=>e.id==='moon').latestSkin,undefined)
  assert.equal(moon.physicalDescription,undefined)
  assert.equal((await visualEvidence(novelId,'moon',4)).grounded.includes('Remaja tinggi berambut hitam.'),false)
  assert.ok(!JSON.stringify(await readerDictionary({novelId,id:'c4',position:4},null)).includes('Ming Yue'))
  setDictionaryMode('legacy')
  assert.equal(dictionaryMode(),'legacy')
  const legacy=await readerDictionary({novelId,id:'c3',position:3},null)
  assert.equal(legacy.entities.find(e=>e.id==='a').gender,undefined)
  assert.equal(legacy.entities.some(e=>e.type==='SECT'),false)
  assert.equal(legacy.entities.find(e=>e.id==='a').aliases.includes('Lin Jun'),true)
  setDictionaryMode('consistent')
  await db.chapter.update({where:{id:'c1'},data:{sourceHash:'changed'}})
  assert.equal((await dictionaryView(novelId,1,[original]))[0].gender,'unknown')

  const {setPreferredTarget}=await import('../server/services/dictionary/store.ts')
  const {targetFor}=await import('../server/services/dictionary/language.ts')
  const {groundedFact}=await import('../server/services/dictionary/evidence.ts')
  const {snippets}=await import('../server/services/dictionary/evidence.ts')
  const {supportedAppearance}=await import('../server/services/dictionary/proof.ts')
  const group='林俊有一頭金髮。\n\n明月是精靈。\n她的耳廓微尖。\n然後是雲山。\n身形高大魁梧的寸頭壯漢。'
  assert.deepEqual(snippets(group,'明月',true,true).map(s=>s.text),['明月是精靈。\n她的耳廓微尖。'])
  assert.equal(supportedAppearance(group,'Kekar, berambut cepak.','明月'),false)
  assert.equal(supportedAppearance(group,'Telinganya agak runcing.','明月'),true)
  assert.deepEqual(snippets('雲山走了。','雲山',true,true),[])
  const proof={position:1,chapterId:'eng',sourceHash:'eng'}
  assert.equal(groundedFact(proof,'明月',group,{...blank,quote:group,physicalDescription:'Kekar dan berambut cepak.'}),null)
  assert.equal(groundedFact(proof,'明月',group,{...blank,quote:group,physicalDescription:'Telinganya agak runcing.'}).appearance,'Telinganya agak runcing.')
  const excerpt='林安是個身材高大的少年。'
  assert.equal(groundedFact(proof,'林安',excerpt,{...blank,quote:excerpt,gender:'male',physicalDescription:'Tinggi, rambutnya kusut.'}).appearance,undefined)
  const quote='Livia changed her name to Liv.'
  assert.equal(groundedFact(proof,'Liv',quote,{...blank,quote,event:'rename',previousName:'Livia',previousTranslatedName:'Livia'},'en','de').previous.kind,'rename')
  assert.equal(groundedFact(proof,'Liv',quote,{...blank,quote:'Liv had blue hair.',physicalDescription:'Blue hair.'},'en','de'),null)
  await db.novel.create({data:{id:'english',sourceLanguage:'en',targetLanguage:'Indonesian',slug:'road',titleOriginal:'The road',sourceUrl:url,indexUrl:url,sourceSite:'test',sourceNovelId:'eng'}})
  const path=join(root,'eng.md')
  await writeFile(path,'# The road\n\nAnna visited Nightfall.')
  await db.chapter.create({data:{id:'eng',novelId:'english',sourceChapterId:'eng',position:1,titleOriginal:'The road',sourceUrl:url,sourcePath:path,sourceHash:'eng',scrapeStatus:'COMPLETED'}})
  setPreferredTarget('de')
  assert.equal(await queueNovelTranslations('english',['eng']),1)
  const enJobs=await db.scrapeJob.findMany({where:{novelId:'english'}})
  setPreferredTarget('id')
  assert.equal(targetFor('Indonesian'),'Indonesian')
  codexWorker.run=async req=>{
    if (req.prompt.includes('CHAPTERS_JSON=')){
      assert.match(req.prompt,/Source language: English/)
      assert.match(req.prompt,/in German/)
      return {model:'stub',text:JSON.stringify({chapters:[{chapterId:'eng',world:{setting:'',attire:'',quote:''},entities:[
        row('Anna','Anna',{shortDescription:'Reisende',romanization:''}),
        row('Nightfall','Abendrot',{type:'PLACE',shortDescription:'Stadt',romanization:''})
      ]}]})}
    }
    assert.match(req.prompt,/natural German/)
    const input=JSON.parse(req.prompt.split('SOURCE_JSON=')[1])
    assert.equal(input.names['⟦1⟧'].name,'Abendrot')
    return {model:'stub',text:JSON.stringify({translatedTitle:'Der Weg',paragraphs:{p1:'⟦2⟧ besuchte ⟦1⟧.'},glossarySuggestions:[]})}
  }
  await processEncyclopediaJob(enJobs.find(j=>j.type==='EXTRACT_ENTITIES').id)
  await processTranslationJob(enJobs.find(j=>j.type==='TRANSLATE_CHAPTER').id)
  const de=await db.translation.findFirstOrThrow({where:{chapterId:'eng',targetLanguage:'de'}})
  assert.match(await readFile(de.outputPath,'utf8'),/Anna besuchte Abendrot/)
  const {localizeChapterTitles}=await import('../server/services/dictionary/store.ts')
  const engChapter=await db.chapter.findUniqueOrThrow({where:{id:'eng'}})
  assert.equal(engChapter.titleTranslated,null)
  localizeChapterTitles('de',[engChapter])
  assert.equal(engChapter.titleTranslated,'Der Weg')
  assert.equal((await novelReference({id:'english'},1)).encyclopediaEntries.some(e=>e.translatedName==='Abendrot'),false)
  setPreferredTarget('de')
  assert.equal((await novelReference({id:'english'},1)).encyclopediaEntries.find(e=>e.type==='PLACE').translatedName,'Abendrot')
  setPreferredTarget('id')
  assert.equal(await queueNovelTranslations('english',['eng']),1)
  assert.equal((await db.translation.count({where:{chapterId:'eng'}})),2)

  await t.test('skin worker respects unfinished chapters, reuses complete profiles and rescans changed sources',async()=>{
    const {queueCharacterSkinDetection,processCharacterSkinDetectionJob}=await import('../server/services/character-visuals.ts')
    const anna=await db.encyclopediaEntry.findFirstOrThrow({where:{novelId:'english',originalName:'Anna'}})
    for(const [id,position,line] of [['en2',2,'Anna wore a wool coat with brass buttons in the guild.'],['en3',3,'Anna wore a secret uniform.']]){
      const sourcePath=join(root,id+'.md')
      await writeFile(sourcePath,'# Road\n\n'+line)
      await db.chapter.create({data:{id,position,sourcePath,sourceHash:id,sourceChapterId:id,sourceUrl:url,novelId:'english',titleOriginal:'Road',scrapeStatus:'COMPLETED'}})
    }
    await db.readingProgress.create({data:{novelId:'english',chapterId:'en3',position:0.4}})
    const profile=await db.characterVisualProfile.create({data:{novelId:'english',entryId:anna.id,firstPosition:1,lastPosition:2,evidenceThroughPosition:2}})
    let calls=0
    codexWorker.run=async({prompt})=>{
      calls++
      assert.ok(!prompt.includes('secret uniform'))
      if(prompt.includes('VISUAL_JSON=')){
        const scan=JSON.parse(prompt.split('VISUAL_JSON=')[1])
        assert.deepEqual(scan.passages.map(p=>p[1]),[1,2])
        return {model:'stub',text:JSON.stringify({
          introduction:{text:'Anna tiba.',refs:['s1']},latest:{text:'Anna berada di balai.',refs:['s2']},gender:{value:'unknown',ref:''},
          features:[],portraits:[{text:'Anna memakai mantel.',refs:['s2']}],aliases:[],
          skins:[{name:'Mantel',description:'Mantel wol.',refs:['s2'],confidence:.95,changeType:'INITIAL'}]})}
      }
      const {actors,worldSamples,horizons}=JSON.parse(prompt.split('PORTRAIT_JSON=')[1])
      assert.deepEqual(horizons,[2])
      const paragraphs=actors.map(a=>({key:a.key,short:a.prior,detail:a.kind==='appearance'?'Anna memakai mantel wol berkancing kuningan.':'',refs:[a.key]}))
      return {model:'stub',text:JSON.stringify({paragraphs,wardrobe:[{through:2,setting:'Balai.',tailoring:'Kancing kuningan.',refs:[worldSamples[0][0]]}]})}
    }
    const scan=async()=>processCharacterSkinDetectionJob((await queueCharacterSkinDetection(anna.id)).job.id)
    await scan()
    assert.equal(calls,2)
    const profileAt=async n=>(await dictionaryView('english',n,[anna]))[0]
    assert.equal((await profileAt(1)).outfitContext,undefined)
    assert.match((await profileAt(2)).physicalDescription,/berkancing/)
    assert.equal((await profileAt(2)).outfitContext.tailoring,'Kancing kuningan.')
    await scan()
    assert.equal(calls,2)
    await db.chapter.update({where:{id:'eng'},data:{sourceHash:'new-hash'}})
    await scan()
    assert.equal(calls,4)
    assert.equal(await db.characterSkin.count({where:{profileId:profile.id}}),1)
  })

  await t.test('the first image request scans the reveal, serializes the same face and reads both full source chapters',async()=>{
    const {queueCharacterImage,queueDetectedSkinImages,processCharacterSkinDetectionJob}=await import('../server/services/character-visuals.ts')
    const {prepareIllustration,chapterDirection}=await import('../server/services/dictionary/illustration-brief.ts')
    const {nextDictionaryReadyJob}=await import('../server/services/dictionary-queue.ts')
    const {sha256}=await import('../server/utils/content.ts')
    const book=await db.novel.create({data:{id:'looks',sourceLanguage:'en',targetLanguage:'id',slug:'looks',titleOriginal:'City',sourceUrl:url,indexUrl:url,sourceSite:'test',sourceNovelId:'looks'}})
    const original=['# One\n\nElin wore a mask.','# Two\n\nThe house stood empty.\n\nElin lowered her mask. Her eyes were amber.\n\nThe door shut.',
      '# Three\n\nRain fell.\n\nElin wore a wool cape.\n\nIt was midnight.','# Four\n\nElin had a new face.']
    for(const [i,text] of original.entries()){
      const id='reveal'+(i+1),sourcePath=join(root,id+'.md')
      await writeFile(sourcePath,text)
      await db.chapter.create({data:{id,novelId:book.id,position:i+1,sourcePath,sourceHash:sha256(text),sourceChapterId:id,
        sourceUrl:url,titleOriginal:id,scrapeStatus:'COMPLETED'}})
    }
    await db.readingProgress.create({data:{novelId:book.id,chapterId:'reveal4',position:0.25}})
    const entry=await db.encyclopediaEntry.create({data:{novelId:book.id,type:'CHARACTER',firstChapterId:'reveal1',
      firstPosition:1,originalName:'Elin',translatedName:'Elin'}})
    const profile=await db.characterVisualProfile.create({data:{novelId:book.id,entryId:entry.id,firstPosition:1,lastPosition:3,evidenceThroughPosition:3}})
    codexWorker.run=async({prompt})=>{
      assert.ok(!prompt.includes('a new face'))
      if (prompt.includes('VISUAL_JSON=')) return {model:'stub',text:JSON.stringify({
        introduction:{text:'Elin datang bertopeng.',refs:['s1']},latest:{text:'Elin tiba.',refs:['s3']},gender:{value:'female',ref:'s2'},
        features:[{text:'Mata kuning madu.',proof:[{ref:'s2',quote:'eyes were amber'}]}],
        portraits:[{text:'Elin melepas topeng.',refs:['s2']}],aliases:[],
        skins:[{name:'Wajah',description:'Mata kuning madu.',refs:['s2'],confidence:.9,changeType:'INITIAL'},
          {name:'Mantel',description:'Mantel wol.',refs:['s3'],confidence:.9,changeType:'WARDROBE'}]})}
      const {actors}=JSON.parse(prompt.split('PORTRAIT_JSON=')[1])
      return {model:'stub',text:JSON.stringify({paragraphs:actors.map(a=>({key:a.key,short:a.prior,detail:a.prior,refs:[a.key]})),wardrobe:[]})}
    }
    const queued=await queueCharacterImage(entry.id)
    assert.equal(queued.job.type,'DETECT_CHARACTER_SKINS')
    await processCharacterSkinDetectionJob(queued.job.id)
    const get=async n=>(await dictionaryView(book.id,n,[entry]))[0]
    assert.equal((await get(1)).introductionPosition,1)
    assert.equal((await get(1)).initialAppearance,undefined)
    assert.equal((await get(2)).initialAppearance.position,2)
    assert.equal((await get(3)).appearancePosition,3)
    const skins=await db.characterSkin.findMany({where:{profileId:profile.id},orderBy:{introducedAtPosition:'asc'}})
    assert.deepEqual(skins.map(s=>[s.introducedAtPosition,s.status]),[[2,'QUEUED'],[3,'PROPOSED']])
    const select={skinIds:[skins[1].id]}
    assert.equal((await queueDetectedSkinImages(select)).queued,1)
    assert.equal((await queueDetectedSkinImages(select)).queued,0)
    const scope={novelId:book.id,type:'GENERATE_CHARACTER_IMAGE'}
    await db.scrapeJob.updateMany({where:{...scope,payload:skins[1].id},data:{priority:100}})
    const first=await nextDictionaryReadyJob(scope)
    assert.equal(first.payload,skins[0].id)
    await db.scrapeJob.update({where:{id:first.id},data:{status:'RUNNING'}})
    assert.equal(await nextDictionaryReadyJob(scope),null)
    await db.scrapeJob.update({where:{id:first.id},data:{status:'COMPLETED'}})
    const next=await nextDictionaryReadyJob(scope)
    assert.equal(next.payload,skins[1].id)
    const revision=await db.scrapeJob.create({data:{...scope,payload:JSON.stringify({redesignSkin:skins[0].id}),priority:2,status:'RUNNING'}})
    assert.equal(await nextDictionaryReadyJob(scope),null)
    await db.scrapeJob.update({where:{id:revision.id},data:{status:'COMPLETED'}})
    await db.scrapeJob.update({where:{id:next.id},data:{status:'RUNNING'}})
    const calls=[]
    const run=async(dir,prompt,id,validate)=>{
      const input=JSON.parse(prompt.split('ORIGINAL_CHAPTER_JSON=')[1])
      calls.push(input.position)
      assert.equal(input.original,original[input.position-1])
      assert.ok(!prompt.includes('a new face'))
      if(input.position===2) assert.ok(!prompt.includes('a wool cape'))
      if(input.position===3) assert.ok(input.prior.base.some(s=>s.includes('amber')))
      const result={facts:[input.position===2 ? {field:'eyes',value:'amber',quote:'eyes were amber'} :
        {field:'layers',value:'wool cape',quote:'wool cape'}]}
      validate(result)
      await writeFile(join(dir,'result.json'),JSON.stringify(result))
    }
    const evidence=await visualEvidence(book.id,entry.id,3)
    const brief=await prepareIllustration(root,next.id,book,entry.originalName,evidence,skins[0].id,run)
    assert.deepEqual(calls,[2,3])
    assert.equal(brief.referenceSkinId,skins[0].id)
    assert.match(chapterDirection(brief).join(' '),/amber.*wool cape/)
    await db.readingProgress.update({where:{novelId:book.id},data:{chapterId:'reveal3',position:.1}})
    await assert.rejects(prepareIllustration(root,next.id,book,entry.originalName,evidence,skins[0].id,run),/Finish/)
    assert.deepEqual(calls,[2,3])
  })
})

test('visual proposals use dated sources, verified aliases and local tailoring',async()=>{
  const {resolveVisualScan}=await import('../server/services/dictionary/visual-scan.ts')
  const {wardrobePassages}=await import('../server/services/dictionary/story-portrait.ts')
  const lines=['Ann wore a coat.','Friends called Ann the Grey Swan. Ben followed.','Ann buttoned her uniform at the academy.']
  const rows=sampleVisualPassages(lines.flatMap((line,i)=>visualPassages({
    position:i+1,sourceHash:'h'+i,chapterId:'c'+i},'# Story\n\n'+line,['Ann'])))
  const evidence=wardrobePassages('# Tower\n\nThe guild uniform had brass buttons and a short collar.\n\nAnn smiled.',
    {id:'c1',position:1,sourceHash:'h0'})
  assert.equal(evidence[0].type,'cut')
  const data={introduction:{text:'Ann arrived.',refs:['s1']},latest:{text:'Ann is at the academy.',refs:['s3']},gender:{value:'female',ref:'s3'},
    features:[],portraits:[{text:'Ann wore a coat.',refs:['s1']}],
    aliases:['Grey Swan','Ben','False name'].map(name=>({name,originalName:name,ref:'s2'})),
    skins:[{name:'Coat',description:'A coat.',refs:['s1'],confidence:.95,changeType:'INITIAL'},
      {name:'Uniform',description:'Academy uniform.',refs:['s3','s1'],confidence:.96,changeType:'WARDROBE'}]}
  const parse=()=>resolveVisualScan(data,rows,person('1','Ann','Ann'),'en','en',new Set(['ben']))
  const result=parse()
  assert.deepEqual(result.proposals.map(s=>s.introducedAtPosition),[1,3])
  assert.deepEqual(result.notes.filter(n=>n.portrait?.kind==='alias').map(n=>[n.position,n.portrait.text]),[[2,'Grey Swan']])
  assert.deepEqual(result.notes.filter(n=>n.gender).map(n=>[n.position,n.gender]),[[3,'female']])
  data.skins[1].refs.push('s4')
  assert.throws(parse,/Unknown source/)
})

test('costume revision keeps only dated evidence and preserves the current image for detail edits',async()=>{
  const {supportingLines,priorDesign,directionPrefix}=await import('../server/services/dictionary/outfit.ts')
  const {fullBodyPrompt}=await import('../server/services/ai/images.ts')
  const skin={introducedAtPosition:9,evidenceJson:JSON.stringify(['[3] The vest.','[9] Coat and boots.','[10] New hair.','No date.'])}
  assert.deepEqual(supportingLines(skin),['The vest.','Coat and boots.'])
  assert.deepEqual(supportingLines({...skin,evidenceJson:'broken'}),[])
  const prompt='Edit the supplied full-body illustration in place.\n\n'+directionPrefix+'Brass buckles.'
  assert.equal(fullBodyPrompt(prompt),prompt)
  assert.equal(priorDesign(prompt),'Brass buckles.')
})

test('a delayed reveal is independent of a concealed introduction and a later costume',async()=>{
  const {resolveVisualScan}=await import('../server/services/dictionary/visual-scan.ts')
  const {basePortrait}=await import('../server/services/character-visuals.ts')
  const {verifiedTraits}=await import('../server/services/dictionary/proof.ts')
  const texts=[
    'A cloaked stranger arrived. "I am Mirel."',
    'She lowered her hood.\nHer face was freckled.\nShe had long curls and grey eyes.\n"Wait."\n"Why?"\n"I know you."\n"I know."\nShe smiled.\nThe door closed.\nMirel turned.',
    'Mirel wore a travel coat.'
  ]
  const rows=sampleVisualPassages(texts.flatMap((t,i)=>visualPassages({
    position:i+1,sourceHash:'v'+i,chapterId:'p'+i},'# Book\n'+t,['Mirel'],i===0)))
  assert.match(rows[1].text,/long curls/)
  const data={introduction:{text:'Mirel arrived in a cloak.',refs:['s1']},latest:{text:'Mirel left.',refs:['s3']},gender:{value:'female',ref:'s2'},
    features:[{text:'Long curls and grey eyes.',proof:[{ref:'s2',quote:'long curls and grey eyes'}]}],
    portraits:[{text:'Mirel has long curls.',refs:['s2']}],aliases:[],
    skins:[{name:'Hood lowered',description:'Her face is visible.',refs:['s2'],confidence:.95,changeType:'INITIAL'},
      {name:'Coat',description:'A travel coat.',refs:['s3'],confidence:.9,changeType:'WARDROBE'}]}
  const verify=()=>resolveVisualScan(data,rows,person('1','Mirel','Mirel'),'en','en',new Set())
  const result=verify()
  assert.equal(result.notes.find(n=>n.portrait?.kind==='intro').position,1)
  assert.equal(result.notes.find(n=>n.portrait?.kind==='features').position,2)
  assert.equal(result.proposals[0].introducedAtPosition,2)
  const approved=[5,2,1].map(n=>({introducedAtPosition:n,isDefault:n===1}))
  assert.equal(basePortrait(approved,2).introducedAtPosition,2)
  assert.equal(basePortrait(approved,6),undefined)
  assert.equal(verifiedTraits('一頭漂亮的金色長捲髮','Rambut pirang ikal dan tubuh kecil.'),false)
  assert.equal(verifiedTraits('一頭漂亮的金色長捲髮','Rambut pirang ikal.'),true)
  assert.equal(verifiedTraits('萬千青絲順著女子的肩頭如瀑一般落下，正好沒及少女的細腰。','Rambut hitam terurai hingga pinggang.'),true)
  assert.equal(verifiedTraits('她拿起青絲帶。','Rambut hitam terurai hingga pinggang.'),false)
  data.features[0].proof[0].ref='s1'
  assert.throws(verify,/verbatim/)
  data.features[0].proof[0].ref='s2'
  data.introduction.refs=['s2']
  assert.throws(verify,/opening scene/)
})

test('illustration facts are literal, per chapter and compatible with old evidence lists',async()=>{
  const {sourceParts,verifyChapterFacts,withIllustrationRecord,focusMotion}=await import('../server/services/dictionary/illustration-brief.ts')
  const movement=verifyChapterFacts('Dark hair. She leapt. She landed on the beam.',{facts:[
    {field:'hair',value:'dark',quote:'Dark hair'},
    {field:'posture',value:'airborne',quote:'She leapt'},
    {field:'supports',value:'one foot',quote:'landed on the beam'}
  ]})
  const jump=focusMotion(movement,['She leapt.'])
  assert.deepEqual(jump.facts.map(f=>f.field),['hair','posture'])
  assert.ok(jump.unconfirmed.includes('supports'))
  assert.equal(movement.facts.length,3)
  const change=verifyChapterFacts('She sat. Mud on her tunic. Dark eyes. At the shop. A new coat. At the gates. She held a sphere.',{facts:[
    {field:'posture',value:'seated',quote:'She sat'},
    {field:'marks',value:'muddy',quote:'Mud on her tunic'},
    {field:'eyes',value:'dark',quote:'Dark eyes'},
    {field:'setting',value:'shop',quote:'At the shop'},
    {field:'layers',value:'coat',quote:'A new coat'},
    {field:'equipment',value:'sphere',quote:'She held a sphere'}
  ]})
  assert.deepEqual(focusMotion(change,['Mud on her tunic.']).facts.map(f=>f.field),['marks','eyes'])
  assert.deepEqual(focusMotion(change,['At the shop. A new coat.']).facts.map(f=>f.field),['eyes','setting','layers'])
  assert.equal(focusMotion(change,[]),change)
  const {supportingLines}=await import('../server/services/dictionary/outfit.ts')
  const checked=verifyChapterFacts('Her eyes were green.\nA red cape hung from her shoulders.',{facts:[
    {field:'eyes',value:'green',quote:'eyes were green'},
    {field:'hair',value:'red',quote:'red hair'}
  ]})
  assert.equal(checked.facts.length,1)
  assert.ok(checked.unconfirmed.includes('hair'))
  const parts=sourceParts('A'.repeat(70000)+'final')
  assert.equal(parts.length,3)
  assert.ok(parts.at(-1).endsWith('final'))
  const evidenceJson=withIllustrationRecord('["[13] Her eyes were green."]',{kind:'illustration-v1',baseline:checked},true)
  assert.deepEqual(supportingLines({evidenceJson,introducedAtPosition:13}),['Her eyes were green.'])
  assert.equal(JSON.parse(evidenceJson).at(-1).review,'visual-pair')
})
