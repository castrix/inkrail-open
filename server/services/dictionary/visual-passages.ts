import type { Evidence } from './store'
import { wordPattern } from './names'

export type VisualPassage=Evidence & {ref:string, text:string, score:number, category:string, index:number, identityClues?:number, measured?:boolean}
const stature=/(?:身形|身高|身材|個子|个子|身長|키가?|height|tall|tinggi\w*)/iu
const measurement=/(?:[一二三四五六七八九十零百兩两\d]+(?:[.,點点]\d+)?(?:公分|厘米|米|尺|丈|センチ|メートル|미터)|\d+(?:[.,]\d+)?\s*(?:cm|m(?:et(?:re|er)s?)?|feet|ft|inches|kaki)\b|\d['′]\s*\d)/iu
// A sparse but distinctive facial description can lose to hundreds of generic
// mentions of clothing. Count different traits close to the subject's own name.
const likeness = [
  /頭髮|头发|髮[型色]|[黑白金銀棕紅藍灰长短長捲卷][髮发]|髪|머리카락|\b(?:hair\w*|curls?|rambut\w*|berambut)\b/iu,
  /眼[珠瞳眸睛]|瞳|虹膜|眸色|눈동자|\b(?:eyes?|irises|mata\w*)\b/iu,
  /臉[型龐]|脸[庞型]|下[巴頜颌]|五官|眉毛|鼻梁|顎|얼굴|\b(?:jaw\w*|cheekbones?|brows?|facial|features|rahang\w*|alis|wajah\w*)\b/iu,
  /白皙|膚色|肤色|雀斑|傷疤|伤疤|肌の色|\b(?:complexion|freckles?|skin|scars?|kulit\w*)\b/iu
]
const signals=[
  ['features',/髮色|髮型|頭髮|头发|[金銀银灰棕黑白藍蓝紅红紫長长短捲卷]髮|[金银灰棕黑白蓝红紫长短卷]发|瞳[孔色]|眼眸|雙眸|雙眼|膚色|皮膚|皮肤|五官|眉毛|面容|相貌|長相|长相|鼻梁|俊[秀美朗俏]|胡[子须]|鬍|耳廓|髪|瞳の色|머리카락|눈동자|\b(?:hair(?:cut|style|ed)?|blond\w*|eyes?|complexion|freckles|beard|bald|rambut\w*|berambut|mata\w*|kulit|janggut)\b/iu],
  ['age',/身[高形材]|[零一二三四五六七八九十百兩两\d]+[歲岁才]|年[齡龄紀纪]|體[型格]|變老|長高|成年|瘦[削弱小]|魁梧|肩膀寬|健壯|[歳才]|나이|\b(?:teenage\w*|years? old|aged|height|slender|burly|build|stature|umur\w*|berusia|bertubuh|perawakan)\b/iu],
  ['wardrobe',/法[袍衣]|[斗披][篷風风]|長袍|长袍|衣[服物裳著着]|穿[上著着戴過]|身[穿披著着]|外[套衣]|兜帽|制服|[皮盔鎧铠軟輕轻]甲|靴子|帽子|衣装|ローブ|망토|갑옷|\b(?:worn|wears?|wearing|dressed|outfit|uniform|cloak|robe|mantle|jacket|armor|armour|hood|coat|jubah|pakaian|mengenakan|berpakaian|baju|zirah)\b/iu],
  ['change',/形態|形态|易容|變身|变身|變形|化身|偽裝|伪装|面具|恢復原|喬裝|換上|换上|疤痕|傷疤|改名|原名|化名|綽號|別名|外號|稱號|稱[為作呼]|被叫做|又名|自稱|別称|変身|通称|변신|별명|\b(?:transform\w*|disguis\w*|masquerad\w*|mask|nickname\w*|dubbed|called (?:[\p{L}'-]+ ){0,3}the|title of|(?:also )?known as|assumed the name|alias|julukan|dijuluki|berjuluk|dikenal sebagai|mengganti nama|menyamar|wujud)\b/iu],
  ['equipment',/法杖|魔杖|權杖|項鍊|項鏈|佩戴|徽章|紋章|勳章|紋身|護腕|手套|腰帶|肩甲|眼鏡|装備|장비|\b(?:insignia|emblem|badge|amulet|staff|wand|scepter|gauntlet|spectacles|tongkat|lambang|lencana|kalung|kacamata)\b/iu],
  ['role',/晉升|晋升|晉級|進階|突破[了到]|升[為至]|成為|成为|新手|職業|加入|轉職|任命|畢業|就職|転職|昇格|승급|\b(?:novice|promoted|joined|appointed|became|graduated|pemula|bergabung|diangkat|kenaikan pangkat)\b/iu]
] as const
// A character is often described before introducing themselves, or several
// paragraphs after the first mention when a hood comes off. Keep that scene
// together so pronouns, speaker changes and other people's traits can be resolved.
const revealing=/五官|白皙|膚色|肤色|面容|唇線|唇线|眼瞳|瞳孔是|瞳色|虹膜|眼珠|髮色|髮型|長髮|长发|捲髮|卷发|頭髮|身形|身材|身高|樣貌|长相|長相|露出真容|摘下|揭開|脫下|解開罩袍|肌の色|髪|素顔|머리카락|얼굴|\b(?:hood|mask|unveiled|revealed|hair|curls?|complexion|features|eyes|stature|freckles|wajah\w*|rambut\w*|mata\w*|perawakan|tudung|topeng)\b/iu
export function introductionScene(lines:string[],index:number,offset=0) {
  const center=lines[index]!
  const start=Math.max(0,offset-185)
  const before=lines.slice(Math.max(1,index-14),index).join('\n').slice(-940)
  const after=lines.slice(index+1,index+10).join('\n').slice(0,610)
  return [before,center.slice(start,offset+420),after].filter(Boolean).join('\n')
}

export function visualPassages(source:Evidence, raw:string, names:string[],opening=false) {
  const rows:VisualPassage[]=[]
  if (!names.length) return rows
  const labels=names.filter(Boolean).sort((a,b)=>b.length-a.length)
  if (!labels.length) return rows
  const matcher=new RegExp(labels.map(wordPattern).join('|'),'u')
  const lines=raw.replace(/\r/g,'').split(/\n+/).map(s=>s.trim()).filter(Boolean)
  let covered=0
  for (let i=1;i<lines.length;i++) {
    const line=lines[i]!
    const match=matcher.exec(line)
    if (!match) continue
    const debut=opening && !rows.length
    const nearby=lines.slice(Math.max(1,i-9),i+7)
    const unveiling=nearby.some(s=>/罩袍|解開紐扣|掀開斗篷|摘掉兜帽|放下兜帽|掀起面紗|揭開面具|卸下偽裝|\b(?:unfastened|unmasked|lowered (?:the |their |his |her )?hood|menyingkap|membuka tudung)\b/iu.test(s))
    const local=line.slice(Math.max(0,match.index-170),match.index+200)
    const identityClues=likeness.filter(pattern=>pattern.test(local)).length
    const measured=stature.test(local) && measurement.test(local)
    if (debut || measured || identityClues>=2 || i>covered && (unveiling || nearby.some(s=>revealing.test(s)))) {
      const text=introductionScene(lines,i,match.index)
      const rich=nearby.filter(s=>revealing.test(s)).length
      const score=debut ? 100 : 9+Math.min(6,rich)*2+Number(revealing.test(line))*3+Number(unveiling)*3
      const change=!debut && signals.some(([kind,pattern])=>kind==='change' && pattern.test(line))
      rows.push({...source,ref:'',index:i,category:change?'change':'reveal',score,text,identityClues,measured})
      covered=i+8
      continue
    }
    const next=lines[i+1] || ''
    const previous=lines[i-1] || ''
    const sentence=line.slice(Math.max(0,match.index-80),match.index+115)
    const follow=next.slice(0,105)
    const before=previous.slice(-68)
    const direct=signals.filter(([,pattern])=>pattern.test(sentence))
    const continuation=signals.filter(([,pattern])=>pattern.test(follow))
    const lead=signals.filter(([,pattern])=>pattern.test(before))
    const primary=direct[0] || continuation[0] || lead[0]
    // Keep sufficient attribution context for pronouns. The model sees the
    // original excerpt exactly once even if it matches several trait classes.
    const text=[(!direct.length && !continuation.length && primary) ? before : '',sentence,
      (!direct.length && continuation.length) || (sentence.length<68 && (continuation.length || !primary)) ? follow : ''].filter(Boolean).join('\n')
    const score=direct.length ? 10+direct.length*2 : continuation.length ? 7+continuation.length : lead.length ? 3 : 0
    rows.push({...source,ref:'',index:i,category:primary?.[0] || 'context',score,text})
  }
  return rows
}

// Stratify by time and type. Never stop scanning at a hit count. Keep the
// worker's reasoning budget independent of the length of the book.
export function sampleVisualPassages(rows:VisualPassage[],budget=19400) {
  if (!rows.length) return []
  const first=rows[0]!.position,last=rows.at(-1)!.position
  const selected=new Map<string,VisualPassage>()
  let chars=0
  function add(row:VisualPassage) {
    const key=row.position+'-'+row.index
    if (selected.has(key) || chars+row.text.length>budget) return false
    selected.set(key,row)
    chars+=row.text.length
    return true
  }
  const ranked=rows.filter(row=>row.score && row.category!=='reveal').sort((a,b)=>b.score-a.score || a.position-b.position)
  const opening=rows.filter(row=>row.position===first)
  const closing=rows.filter(row=>row.position===last)
  const reveals=rows.filter(row=>row.category==='reveal')
  const short=(p:VisualPassage)=>p.category!=='reveal'
  add(opening[0]!)
  for (const row of [...opening.filter(short).slice(0,3),...opening.filter(short).slice(-2),...closing.filter(short).slice(0,2),...closing.filter(short).slice(-5)]) add(row)
  // Reserve bounded context both for the earliest reveal and later changes.
  const rankedReveals=[...reveals].sort((a,b)=>b.score-a.score || a.position-b.position)
  const revealLimit=chars+budget*.31
  // Keep rare literal measurements even if a costume-heavy timeline crowds
  // out that period. The worker must still verify who the numbers describe.
  for (const row of rows.filter(p=>p.measured).slice(0,3)) {
    if (chars+row.text.length<=revealLimit) add(row)
  }
  // Reserve the first strong likeness and later clearly different dates.
  // Other characters in these excerpts still require the worker's attribution.
  const dates=new Set<number>()
  for (const row of rows) {
    if ((row.identityClues ?? 0)<2 || dates.has(row.position)) continue
    if (chars+row.text.length<=revealLimit && add(row)) dates.add(row.position)
    if (dates.size===3) break
  }
  for (const row of [...reveals.slice(0,2),...rankedReveals]) {
    if (chars+row.text.length<=revealLimit) add(row)
  }
  if (!closing.some(r=>selected.has(r.position+'-'+r.index))) add(closing.at(-1)!)
  const buckets=Math.min(14,last-first+1)
  const period=(row:VisualPassage)=>Math.floor((row.position-first)*buckets/(last-first+1))
  const grouped=Array.from({length:buckets},()=>new Map<string,VisualPassage[]>())
  for (const row of ranked) {
    const group=grouped[period(row)]!
    if (!group.has(row.category)) group.set(row.category,[])
    group.get(row.category)!.push(row)
  }
  for (let i=0;i<3;i++) {
    for (const group of grouped) for (const [category] of signals) {
      const rows=group.get(category)
      if (rows?.[i]) add(rows[i]!)
    }
  }
  // When the language or vocabulary has few signal matches, still sample
  // across the middle of the story so whole arcs are not silently dropped.
  const sampled=new Set([...selected.values()].map(period))
  for (const row of [...rows.filter(short),...reveals]) {
    const bucket=period(row)
    if (!sampled.has(bucket) && add(row)) sampled.add(bucket)
    if (sampled.size===buckets) break
  }
  for (const row of ranked) {
    if (chars>=budget-70 || selected.size>=200) break
    add(row)
  }
  return [...selected.values()].sort((a,b)=>a.position-b.position || a.index-b.index).map((r,i)=>({...r,ref:'s'+(i+1)}))
}
