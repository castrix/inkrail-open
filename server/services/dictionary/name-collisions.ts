import { wordPattern } from './names'
import { romanize } from './identity'

export type Label = {id:string,originalName:string,translatedName:string|null,firstPosition:number}
export type TextPair = {position:number,source:string,translation:string}
type Form = {source:string,label:string,from:number,owner:string}
type Hit = {offset:number,token:string,owner:string,short:boolean}
type Line = {text:string,offset:number}
export type Replacement = {offset:number,token:string,replacement:string}
export type Review = {position:number,source:string[],original:string,translation:string[],line:string,slots:Hit[],choices:Record<string,string>}
export type Plan = {position:number,changes:Replacement[],reviews:Review[]}
const clean=(s:string)=>s.normalize('NFKD').toLowerCase().replace(/[^\p{Letter}]/gu,'')
const lines=(s:string):Line[]=>[...s.matchAll(/[^\r\n]+/g)].filter(m=>m[0].trim()).map(m=>({text:m[0],offset:m.index}))
const unique=<T>(values:T[])=>[...new Set(values)]

// Derive short spellings only for known transliterations. Never expand a
// given name to a full name: the surname can be the spoiler.
function formsOf(e:Label) {
  const name=e.translatedName?.trim()
  if (!name || e.originalName.length<2) return []
  const form={owner:e.id,source:e.originalName,label:name,from:e.firstPosition}
  const parts=name.split(/\s+/)
  if(parts.length!==2 || !/^\p{Script=Han}{3}$/u.test(e.originalName) ||
    clean(romanize(e.originalName))!==clean(name)) return [form]
  return [form,{...form,source:e.originalName.slice(1),label:parts[1]!}]
}

// Different paragraph counts occur in old translations. Locate the nearest
// run of corresponding paragraphs by length and punctuation. Ambiguous runs
// are only context for the reviewer, never a license to rewrite a paragraph.
export function alignLines(a:Line[],b:Line[]) {
  if(a.length===b.length) return b.map((_,i)=>i)
  const n=a.length,m=b.length
  if(!n || !m || n*m>2_000_000) throw new Error('Unsupported paragraph alignment')
  const lengths=(rows:Line[])=>rows.map(r=>r.text.replace(/[\p{P}\s]/gu,'').length+2)
  const x=lengths(a),y=lengths(b)
  const scale=y.reduce((a,b)=>a+b,0)/x.reduce((a,b)=>a+b,0)
  const width=m+1
  const score=new Float64Array((n+1)*width).fill(Infinity)
  const step=new Uint8Array(score.length)
  score[0]=0
  for(let i=0;i<=n;i++) for(let j=0;j<=m;j++) {
    const k=i*width+j
    if(!Number.isFinite(score[k])) continue
    for(const [di,dj] of [[1,1],[2,1],[1,2],[1,0],[0,1]] as const) {
      if(i+di>n || j+dj>m) continue
      const to=k+di*width+dj
      const u=(di ? x[i]!+(di===2 ? x[i+1]! : 0) : 0)*scale
      const v=dj ? y[j]!+(dj===2 ? y[j+1]! : 0) : 0
      const cost=score[k]!+(u && v ? Math.abs(Math.log(u/v))+(di===dj?0:1.3) : 2.5)
      if(cost<score[to]!) { score[to]=cost;step[to]=di*3+dj }
    }
  }
  const map:number[]=[]
  for(let i=n,j=m;i || j;) {
    const move=step[i*width+j]!
    if(!move) throw new Error('Cannot align chapter text')
    const di=Math.floor(move/3),dj=move%3
    i-=di;j-=dj
    for(let b=0;b<dj;b++) map[j+b]=Math.min(n-1,i)
  }
  return map
}

export function nameCollisionPlanner(entries:Label[],checkIds:string[]) {
  const all=entries.flatMap(formsOf)
  const targets=all.filter(f=>checkIds.includes(f.owner))
  const probes=new Map<string,{owner:string,short:boolean}>()
  for(const f of targets) {
    const short=entries.find(e=>e.id===f.owner)!.originalName!==f.source
    if(all.some(p=>p.owner!==f.owner && p.label===f.label)) {
      if(!short) throw new Error('Ambiguous translated label')
      continue
    }
    probes.set(f.label,{owner:f.owner,short})
  }
  if(!probes.size) throw new Error('No translated labels to check')
  const regex=new RegExp([...probes.keys()].sort((a,b)=>b.length-a.length).map(wordPattern).join('|'),'gu')
  const hasProbe=(s:string)=>[...probes.keys()].some(v=>s.includes(v))
  function inspect(book:TextPair) {
    const a=lines(book.source),b=lines(book.translation)
    const forms=all.filter(f=>f.from<=book.position && book.source.includes(f.source))
    const labels=new Map<string,string>()
    for(const f of forms) labels.set(f.source,labels.has(f.source)&&labels.get(f.source)!==f.label ? '' : f.label)
    const keys=[...labels.keys()].sort((a,b)=>b.length-a.length)
    const pattern=keys.length ? new RegExp(keys.map(wordPattern).join('|'),'gu') : null
    const names=(text:string)=>pattern ? [...text.matchAll(pattern)].map(m=>m[0]).filter(n=>labels.get(n)) : []
    const align=alignLines(a,b)
    const seen=new Set(names(book.source))
    const suspect=b.flatMap(({text,offset},j)=>{
      const hits=[...text.matchAll(regex)].map(m=>({offset:offset+m.index,token:m[0],...probes.get(m[0])!}))
      if(!hits.length) return []
      const i=align[j]!
      const source=names(a[i]!.text)
      return [{text,hits,i,j,source}]
    })
    return {position:book.position,a,b,seen,labels,names,suspect}
  }

  function plan(books:TextPair[]) {
    const parsed=books.filter(b=>hasProbe(b.translation)).map(inspect)
    // Learn only repeated, isolated substitution patterns. A name appearing
    // in another scene, or just a missing pronoun, isn't a mapping.
    const support=new Map<string,Map<string,Set<number>>>()
    for(const {position,a,b,labels,suspect} of parsed) {
      if(a.length!==b.length) continue
      for(const {source,hits,text} of suspect) {
        if(hits.length!==1 || source.length!==1) continue
        const key=source[0]!,owner=hits[0]!.owner
        if(targets.some(f=>f.owner===owner && f.source===key) || clean(text).includes(clean(labels.get(key)!))) continue
        const bySource=support.get(owner) ?? new Map<string,Set<number>>()
        const chapters=bySource.get(key) ?? new Set<number>()
        chapters.add(position)
        bySource.set(key,chapters)
        support.set(owner,bySource)
      }
    }
    const repeated=(owner:string,key:string)=>(support.get(owner)?.get(key)?.size || 0)>=2
    const plans:Plan[]=[]
    for(const {position,a,b,seen,labels,names,suspect} of parsed) {
      const changes:Replacement[]=[],reviews:Review[]=[]
      for(const {text,hits,i,j,source} of suspect) {
        const slots=hits.filter(h=>{
          const spelling=targets.filter(f=>f.owner===h.owner)
          if(spelling.some(f=>source.includes(f.source) && labels.get(f.source)===h.token)) return false
          const local=source.some(n=>repeated(h.owner,n) && !clean(text).includes(clean(labels.get(n)!)))
          const absent=!spelling.some(f=>seen.has(f.source))
          const displaced=[...seen].some(n=>repeated(h.owner,n))
          const full=spelling[0]!.source
          return local || absent || (!seen.has(full) && displaced && !spelling.some(f=>source.includes(f.source)))
        })
        if(!slots.length) continue
        const original=a[i]!.text
        let unmarked=text
        for(const slot of slots.slice().reverse()) {
          const at=slot.offset-b[j]!.offset
          unmarked=unmarked.slice(0,at)+' '.repeat(slot.token.length)+unmarked.slice(at+slot.token.length)
        }
        // Keep an already correct short form in its own slot. This also
        // handles multiple different people printed as the same name.
        const supported=(h:Hit,n:string)=>repeated(h.owner,n) || (all.some(f=>f.source===n &&
          all.some(full=>full.owner===f.owner && full.source.endsWith(n) && repeated(h.owner,full.source))))
        const missing=source.filter(n=>slots.some(h=>supported(h,n)) &&
          !new RegExp(wordPattern(labels.get(n)!),'u').test(unmarked))
        const options=unique(missing)
        const quoted=(s:string,at:number)=>(s.slice(0,at).match(/[「」“”"]/gu)||[]).length%2
        let cursor=0
        const aligned=missing.length===slots.length && slots.every((h,k)=>{
          const n=missing[k]!
          const pos=original.indexOf(n,cursor)
          cursor=pos+n.length
          return pos>=0 && supported(h,n) && quoted(original,pos)===quoted(text,h.offset-b[j]!.offset)
        })
        if(aligned && (options.length===1 || a.length===b.length ||
          slots.every((s,k)=>s.short===!labels.get(missing[k]!)!.includes(' ')))) {
          slots.forEach(({offset,token},k)=>changes.push({offset,token,replacement:labels.get(missing[k]!)!}))
          continue
        }
        // Respect surname-only forms of address. The title itself is
        // already translated, so don't expand it into a personal name.
        const surname=[...original.matchAll(/(\p{Script=Han})(?:丞相|尚書|大人|府)/gu)].map(m=>m[1]!)
          .find(s=>[...seen].some(n=>n.startsWith(s) && slots.some(h=>repeated(h.owner,n))))
        const titleAt=(h:Hit)=>/(?:Menteri(?: Ritus)?|Tuan|Nyonya|kediaman|Pejabat|Nona)\s+$/iu.test(text.slice(0,h.offset-b[j]!.offset))
        if(surname && missing.length===1 && slots.length===2 && titleAt(slots[0]!) && !titleAt(slots[1]!) &&
          slots[0]!.owner===slots[1]!.owner && missing[0]!.startsWith(surname) &&
          original.indexOf(surname+'府')>=0 && original.indexOf(surname+'府')<original.indexOf(missing[0]!)) {
          changes.push({...slots[0]!,replacement:romanize(surname)},{...slots[1]!,replacement:labels.get(missing[0]!)!})
          continue
        }
        if(!missing.length && surname && slots.every(titleAt)) {
          for(const {offset,token} of slots) changes.push({offset,token,replacement:romanize(surname)})
          continue
        }
        if(!missing.length && !surname && slots.length===1 && /(?:^|[，。、「\s])丞相大人/u.test(original)) {
          const {offset,token}=slots[0]!
          const title=text.slice(0,offset-b[j]!.offset).match(/Perdana Menteri $/iu)?.[0]
          if(title) {
            changes.push({offset:offset-title.length,token:title+token,replacement:title.trimEnd()})
            continue
          }
        }
        const consort=original.match(/(\p{Script=Han})妃娘娘/u)?.[1]
        if(!missing.length && consort && slots.length===1 &&
          /(?:Permaisuri|Selir)\s+$/iu.test(text.slice(0,slots[0]!.offset-b[j]!.offset))) {
          const {offset,token}=slots[0]!
          changes.push({offset,token,replacement:romanize(consort)})
          continue
        }
        const direct=options.length===1 && slots.every(h=>h.owner===slots[0]!.owner) && slots.length===hits.length &&
          !clean(unmarked).includes(clean(labels.get(options[0]!)!)) && !targets.some(f=>f.owner===slots[0]!.owner && source.includes(f.source))
        const neighborhood=a.slice(Math.max(i-1,0),i+2).flatMap(l=>names(l.text))
        const corroborated=source.filter(n=>n===options[0]).length===slots.length &&
          neighborhood.every(n=>n===options[0] || !slots.some(h=>repeated(h.owner,n))) &&
          !targets.some(f=>f.owner===slots[0]!.owner && neighborhood.includes(f.source))
        if(direct && (a.length===b.length || corroborated || slots.length===1)) {
          for(const {offset,token} of slots) changes.push({offset,token,replacement:labels.get(options[0]!)!})
          continue
        }
        // If the same full name occurs in narration and a short name in
        // dialogue, preserve the form on the matching side of the quote.
        if(slots.length===1 && options.length>1) {
          const h=slots[0]!
          const samePart=options.filter(n=>quoted(original,original.lastIndexOf(n))===quoted(text,h.offset-b[j]!.offset))
          if(samePart.length===1 && options.every(n=>n.endsWith(samePart[0]!) || samePart[0]!.endsWith(n))) {
            changes.push({offset:h.offset,token:h.token,replacement:labels.get(samePart[0]!)!})
            continue
          }
        }
        // A translator sometimes expands a pronoun. Only use the same
        // substitution anchored on BOTH sides, never the last speaker alone.
        if(slots.length===1 && !missing.length && a.length===b.length && /自己|她|他|對方|女子|男子/u.test(original)) {
          const h=slots[0]!
          const neighbor=(direction:number)=>{
            for(let d=1;d<=8;d++) {
              const at=j+d*direction
              if(!b[at] || !b[at]!.text.includes(h.token)) continue
              const matches=unique(names(a[at]!.text).filter(n=>repeated(h.owner,n)))
              if(matches.length) return matches.length===1 ? matches[0] : undefined
            }
          }
          const before=neighbor(-1)
          if(before && before===neighbor(1) && !unmarked.includes(labels.get(before)!)) {
            changes.push({offset:h.offset,token:h.token,replacement:labels.get(before)!})
            continue
          }
        }
        if(slots.length===1 && !missing.length && a.length===b.length) {
          const h=slots[0]!
          const other=targets.filter(f=>f.owner!==h.owner && source.includes(f.source) &&
            f.source===entries.find(e=>e.id===f.owner)?.originalName && !unmarked.includes(f.label))
          if(other.length===1 && source.filter(n=>!unmarked.includes(labels.get(n)!)).length===1 &&
            !targets.some(f=>f.owner===h.owner && seen.has(f.source))) {
            changes.push({offset:h.offset,token:h.token,replacement:other[0]!.label})
            continue
          }
        }
        const context=a.slice(Math.max(0,i-5),i+5).map(l=>l.text)
        const choices:Record<string,string>={}
        for(const name of unique([...names(context.join('\n')),...[...seen].filter(n=>slots.some(h=>repeated(h.owner,n)))])) {
          const label=labels.get(name)!
          if(new RegExp(wordPattern(label),'u').test(unmarked)) continue
          choices[name]=label
          if(/^\p{Script=Han}{2,3}$/u.test(name) && label.includes(' ') && clean(romanize(name))===clean(label)) {
            choices[name[0]!]=label.split(' ')[0]!
          }
        }
        reviews.push({position,source:context,original,translation:b.slice(Math.max(0,j-1),j+2).map(l=>l.text),line:text,slots,choices})
      }
      if(changes.length || reviews.length) plans.push({position,changes,reviews})
    }
    return plans
  }
  return {hasProbe,plan}
}

// Rebuild from exact offsets, never a global substitution. Whitespace,
// paragraph boundaries and every character outside the chosen spans survive.
export function replaceLabels(text:string,changes:Replacement[]) {
  let last=0,result=''
  for(const {offset,token,replacement} of [...changes].sort((a,b)=>a.offset-b.offset)) {
    if(offset<last || !token || text.slice(offset,offset+token.length)!==token || !replacement.trim() || /[\r\n]/.test(replacement))
      throw new Error('Conflicting or stale name correction')
    result+=text.slice(last,offset)+replacement
    last=offset+token.length
  }
  return result+text.slice(last)
}
