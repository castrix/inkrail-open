import test from 'node:test'
import assert from 'node:assert/strict'
import { nameCollisionPlanner, replaceLabels } from '../server/services/dictionary/name-collisions.ts'
import { aliasPassages } from '../server/services/dictionary/alias-review.ts'
import { identityRelations,linkHistory } from '../server/services/dictionary/identity.ts'
import { completedPosition } from '../shared/utils/dictionary.ts'

const person=(originalName,translatedName,firstPosition=1)=>({
  id:originalName,type:'CHARACTER',originalName,translatedName,firstPosition,locked:false,aliasesJson:'[]'
})
const people=[person('周文安','Zhou Wenan'),person('林如意','Lin Ruyi'),person('葉如意','Ye Ruyi'),person('徐清風','Xu Qingfeng',6)]
const planner=nameCollisionPlanner(people,['徐清風'])
const chapter=(position,source,translation)=>({position,source,translation})
const training=[1,2].map(n=>chapter(n,'周文安起身。\n\n林如意回家。','Xu Qingfeng bangkit.\n\nXu Qingfeng pulang.'))

test('one displaced name can stand for two people in one sentence without rewriting prose',()=>{
  const text='🕯️ Xu Qingfeng berkata, “Xu Qingfeng harus masuk.” Lalu Xu Qingfeng pergi.\r\n'
  const source='周文安說：「林如意要進去。」然後林如意走了。'
  const books=[...training,chapter(3,source,text),chapter(6,'徐清風回來了。','Xu Qingfeng kembali.')]
  const plans=planner.plan(books)
  assert.deepEqual(plans.map(p=>p.position),[1,2,3])
  assert.equal(replaceLabels(text,plans[2].changes),'🕯️ Zhou Wenan berkata, “Lin Ruyi harus masuk.” Lalu Lin Ruyi pergi.\r\n')
  const corrected=books.map(b=>({...b,translation:replaceLabels(b.translation,plans.find(p=>b.position===p.position)?.changes||[])}))
  assert.deepEqual(planner.plan(corrected),[])
})

test('the same given name does not establish an alias or cause a global replacement',()=>{
  const unique=nameCollisionPlanner(people,['葉如意'])
  assert.deepEqual(unique.plan([chapter(1,'林如意見了葉如意。','Lin Ruyi bertemu Ye Ruyi.')]),[])
  const single=planner.plan([training[0]])
  assert.equal(single[0].changes.length,0)
  assert.equal(single[0].reviews.length,2)
  assert.throws(()=>replaceLabels('stale',[{offset:0,token:'old',replacement:'new'}]))
  const edit={offset:0,token:'name',replacement:'new'}
  assert.throws(()=>replaceLabels('name',[edit,edit]))
})

test('a shortened address stays short and the surrounding subject stays distinct',()=>{
  const data=[...training,chapter(3,'周文安回家了。','Xu Qingfeng pulang.'),
    chapter(4,'文安，進來。','Qingfeng, masuk.')]
  const change=planner.plan(data).find(p=>p.position===4)
  assert.equal(replaceLabels(data[3].translation,change.changes),'Wenan, masuk.')
})

test('dated links support both lookups, share only the same body and do not mutate the underlying records',()=>{
  const pair=people.slice(1,3)
  const passages=aliasPassages(pair.map((p,i)=>({chapterId:'c'+i,sourceHash:'h'+i,position:i+1,text:p.originalName+'保存了那幅山中畫卷。'})),pair)
  assert.equal(passages.length,2)
  const names=new Map(pair.map(p=>[p.id,p.translatedName]))
  const original=JSON.stringify(pair)
  function related(position,newBody=false) {
    const through=completedPosition({chapter:{position:2},position})
    const facts=[{originalName:pair[1].originalName,position:2,previous:{originalName:pair[0].originalName,kind:'alias',newBody}}]
    const history=linkHistory(pair,names,facts.filter(f=>f.position<=through))
    const entries=pair.map(p=>({...p,nameHistory:history.get(p.originalName)}))
    return entries.map(e=>identityRelations(entries)(e,true).length)
  }
  assert.deepEqual(related(0.98),[1,1])
  assert.deepEqual(related(1),[2,2])
  assert.deepEqual(related(1,true),[1,1])
  assert.equal(JSON.stringify(pair),original)
})
