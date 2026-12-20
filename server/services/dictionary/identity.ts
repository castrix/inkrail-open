import { pinyin } from 'pinyin-pro'
import prisma from '../../lib/prisma'
import { availableLabels, dictionaryMode, loadFacts, type Fact } from './store'
import { targetFor } from './language'
import { supportedAppearance } from './proof'
import { chineseSource, languageCode } from '../../../shared/utils/translation-languages'
import type { DictionaryDetails, NameLink } from '../../../shared/utils/dictionary'

export interface NameEntry {
  id: string
  originalName: string
  translatedName: string | null
  aliasesJson: string | null
  type: string
  firstPosition: number
  locked: boolean
}
type Term = { source:string, translation:string, locked:boolean }
const han = /\p{Script=Han}/u
const fold = (s:string) => s.normalize('NFKC').trim().toLowerCase()
export function romanize(name: string) {
  if (!han.test(name)) return ''
  return pinyin(name, { toneType:'none', nonZh:'consecutive' }).replace(/\s+/g,' ').trim()
    .replace(/(^|\s)([a-z])/g, (_, before, first) => before + first.toUpperCase())
}

function aliases(entry: NameEntry): string[] {
  try {
    const raw = JSON.parse(entry.aliasesJson || '[]')
    return Array.isArray(raw) ? raw.filter((name): name is string => typeof name === 'string' && !!name.trim()) : []
  } catch { return [] }
}

export function shortNames(entry: NameEntry) {
  const head = entry.originalName.split(/[.·．•・]/)[0]!
  return head !== entry.originalName && head.length >= 2 && aliases(entry).includes(head) ? [head] : []
}

// An unlocked glossary suggestion is only supporting evidence. It cannot silently
// relabel an established source name. Ignore imported alias lists spanning two people.
export function stableNames(entries: NameEntry[], terms: Term[]) {
  const glossary = new Map(terms.map(t=>[t.source,t]))
  const owners = new Map<string, Set<string>>()
  for (const entry of entries) {
    const term = glossary.get(entry.originalName)
    const name = entry.locked ? entry.translatedName : term?.translation
    if (!name) continue
    const key = entry.type + ':' + fold(name)
    const set = owners.get(key) ?? new Set()
    set.add(entry.originalName)
    owners.set(key,set)
  }
  const names = new Map<string,string>()
  for (const entry of entries) {
    const term = glossary.get(entry.originalName)
    const saved = entry.translatedName?.trim()
    let name = (term?.locked && term.translation) || saved || term?.translation || entry.originalName
    if (saved && !entry.locked && !term?.locked) {
      const claimed = owners.get(entry.type + ':' + fold(saved))
      const list = aliases(entry)
      const conflict = list.findIndex(a=>han.test(a) && a !== entry.originalName && claimed?.has(a))
      if (claimed && !claimed.has(entry.originalName) && conflict >= 0) {
        const local = list.slice(0,conflict).find(a=> !han.test(a) && !owners.has(entry.type+':'+fold(a)))
        name = term?.translation || local || romanize(entry.originalName) || entry.originalName
      }
    }
    names.set(entry.id,name)
  }
  return names
}

export async function validFacts(novelId:string, through:number) {
  const facts = loadFacts(novelId,through)
  if (!facts.length) return facts
  const chapters = await prisma.chapter.findMany({ where: { novelId, position:{lte:through} }, select:{id:true,position:true,sourceHash:true} })
  const current = new Map(chapters.map(c=>[c.id,c]))
  return facts.filter(f=>current.get(f.chapterId)?.sourceHash===f.sourceHash && current.get(f.chapterId)?.position===f.position &&
    [f.portrait?.sources,f.previous?.sources].every(rows=>!rows || rows.every(s=>current.get(s.chapterId)?.sourceHash===s.sourceHash && current.get(s.chapterId)?.position===s.position)) &&
    (!f.appearance || supportedAppearance(f.quote,f.appearance,f.originalName)))
}

export function linkHistory(entries: NameEntry[], names:Map<string,string>, facts: Fact[]) {
  const people = new Map(entries.filter(e=>e.type==='CHARACTER').map(e=>[e.originalName,e]))
  const history = new Map<string,NameLink[]>()
  const add = (key:string, link:NameLink) => {
    const list = history.get(key) ?? []
    if (!list.some(l=>l.originalName===link.originalName && l.kind===link.kind && l.previous===link.previous)) list.push(link)
    history.set(key,list)
  }
  for (const fact of facts) {
    if (!fact.previous || fact.previous.originalName===fact.originalName) continue
    const old = people.get(fact.previous.originalName)
    const next = people.get(fact.originalName)
    if (!next) continue
    const meta = { kind:fact.previous.kind, position:fact.position, ...(fact.previous.newBody ? {newBody:true} : {}) }
    add(fact.originalName,{ ...meta, previous:true, originalName:fact.previous.originalName, name:old ? names.get(old.id)! : fact.previous.translatedName })
    add(fact.previous.originalName,{ ...meta, previous:false, originalName:fact.originalName, name:names.get(next.id)! })
  }
  return history
}

export type WithDetails<T> = T & DictionaryDetails & { localizedDescription?:string }
type RelatedName=Pick<NameEntry,'id'|'type'|'originalName'> & Pick<DictionaryDetails,'nameHistory'>

export function identityRelations(entries:RelatedName[]) {
  const byName=new Map(entries.filter(e=>e.type==='CHARACTER').map(e=>[e.originalName,e]))
  return (entry:RelatedName,sameBody=false)=>{
    const ids=new Set([entry.id])
    const links=[...(entry.nameHistory || [])]
    for (const link of links) {
      if (sameBody && link.newBody) continue
      const other=byName.get(link.originalName)
      if (!other || ids.has(other.id)) continue
      ids.add(other.id)
      links.push(...(other.nameHistory || []))
    }
    return [...ids]
  }
}

export async function dictionaryView<T extends NameEntry>(novelId:string, through:number, entries:T[],
  enhanced = dictionaryMode()==='consistent', glossary?: Term[], target?:string): Promise<WithDetails<T>[]> {
  if (!entries.length) return []
  const novel=await prisma.novel.findUniqueOrThrow({where:{id:novelId},select:{sourceLanguage:true,targetLanguage:true}})
  const language=languageCode(target || targetFor(novel.targetLanguage))
  const alternate=language!==languageCode(novel.targetLanguage)
  const chinese=chineseSource(novel.sourceLanguage)
  if (!enhanced) entries=entries.filter(e=>e.type==='CHARACTER' || e.type==='PLACE')
  if (!enhanced && !alternate) return entries
  const [terms,facts] = await Promise.all([alternate?[]:glossary ?? prisma.glossaryTerm.findMany({where:{novelId},select:{source:true,translation:true,locked:true}}), enhanced ? validFacts(novelId, through) : []])
  const localized=availableLabels(novelId,language,through)
  const current=localized.length ? new Map((await prisma.chapter.findMany({
    where:{novelId,position:{lte:through}},select:{id:true,sourceHash:true,position:true}
  })).map(c=>[c.id,c])) : new Map()
  const local=new Map(localized.filter(l=>current.get(l.chapterId)?.sourceHash===l.sourceHash && current.get(l.chapterId)?.position===l.position).map(row=>[row.entry,row]))
  const names = stableNames(entries, terms)
  if (alternate) for (const entry of entries) {
    const label=local.get(entry.id)?.label
    if (label) names.set(entry.id,label)
    else if (entry.type!=='CHARACTER') names.delete(entry.id)
  }
  const history = linkHistory(entries, names, facts)
  const details = new Map<string,DictionaryDetails>()
  for (const fact of facts) {
    const current = details.get(fact.originalName) || {}
    if (fact.gender) current.gender = fact.gender
    if (fact.appearance) {
      current.physicalDescription = fact.appearance
      current.appearancePosition=fact.position
      current.appearanceSummary = undefined
    }
    const note=fact.portrait
    if (note && note.language===language) {
      if (note.kind==='appearance') {
        current.physicalDescription=note.text
        current.appearanceSummary=note.summary
        current.appearancePosition=fact.position
      }
      if (note.kind==='intro') {
        current.introduction=note.summary || note.text
        current.introductionPosition=fact.position
      }
      if (note.kind==='features') {
        const snapshot={position:fact.position,description:note.text}
        current.initialAppearance ??= snapshot
        current.physicalTraits=snapshot
      }
      if (note.kind==='status') current.storyStatus={text:note.summary || note.text,position:fact.position}
      if (note.kind==='costume') current.outfitContext={setting:note.summary || '',tailoring:note.text,position:fact.position}
      if (note.kind==='alias' || note.kind==='spelling') {
        const list=current.displayAliases ??= []
        if (!list.some(a=>a.name===note.text)) list.push({name:note.text,originalName:note.sourceName || '',kind:note.kind})
      }
    }
    details.set(fact.originalName,current)
  }
  const occupied = new Set(entries.map(e=>e.originalName))
  const claimed=new Set([...occupied,...names.values()].map(fold))
  const extraOwners=new Map<string,Set<string>>()
  for (const [key,info] of details) for (const a of info.displayAliases || []) {
    for (const name of [a.name,a.originalName]) {
      const list=extraOwners.get(fold(name)) || new Set<string>()
      list.add(key)
      extraOwners.set(fold(name),list)
    }
  }
  const shorts = new Map<string,number>()
  for (const entry of entries) for (const short of shortNames(entry)) shorts.set(short, (shorts.get(short)||0)+1)
  return entries.map(entry=>{
    const translatedName = names.get(entry.id) || null
    const label=local.get(entry.id)
    const safe = shortNames(entry).filter(n=> !occupied.has(n) && shorts.get(n)===1)
    const character = entry.type==='CHARACTER'
    const nameHistory = character ? history.get(entry.originalName) || [] : []
    // Keep alternate spellings as distinct lookup targets, with a dated link in
    // the popover. Never let one name intercept clicks on the other.
    const info: DictionaryDetails = character ? {...details.get(entry.originalName)} : {}
    if (character) {
      const pending = [entry.originalName]
      const visited = new Set<string>()
      while (pending.length) {
        const key = pending.shift()!
        if (visited.has(key)) continue
        visited.add(key)
        const known = details.get(key)
        if (known?.gender) info.gender ??= known.gender
        if (known?.introduction && (!info.introduction || (known.introductionPosition ?? Infinity)<(info.introductionPosition ?? Infinity))) {
          info.introduction=known.introduction
          info.introductionPosition=known.introductionPosition
        }
        if (known?.initialAppearance && (!info.initialAppearance || info.initialAppearance.position>known.initialAppearance.position))
          info.initialAppearance=known.initialAppearance
        if (known?.physicalTraits && (!info.physicalTraits || info.physicalTraits.position<known.physicalTraits.position))
          info.physicalTraits=known.physicalTraits
        if (known?.storyStatus && (!info.storyStatus || info.storyStatus.position<known.storyStatus.position)) info.storyStatus=known.storyStatus
        if (known?.outfitContext) info.outfitContext ??= known.outfitContext
        if (known?.physicalDescription && (!info.physicalDescription || (known.appearancePosition || 0)>(info.appearancePosition || 0))) {
          info.physicalDescription=known.physicalDescription
          info.appearanceSummary=known.appearanceSummary
          info.appearancePosition=known.appearancePosition
        }
        for (const link of history.get(key) || []) if (link.previous && !link.newBody) pending.push(link.originalName)
      }
      info.gender ??= 'unknown'
      info.introductionPosition ??= entry.firstPosition
      if (info.physicalTraits && (!info.physicalDescription || info.physicalTraits.position>(info.appearancePosition || 0))) {
        info.physicalDescription=info.physicalTraits.description
        info.appearancePosition=info.physicalTraits.position
        info.appearanceSummary=undefined
      }
      const available=(name:string)=>!claimed.has(fold(name)) && extraOwners.get(fold(name))?.size===1
      if (info.displayAliases) info.displayAliases=info.displayAliases.filter(a=>available(a.name) && available(a.originalName))
      for (const alias of info.displayAliases || []) safe.push(alias.name,alias.originalName)
    }
    return { ...entry, translatedName, aliasesJson:JSON.stringify([...new Set([entry.originalName,translatedName,...safe].filter(Boolean))]),
      localizedDescription:alternate ? label?.description || '' : undefined,
      romanization:enhanced ? (chinese ? romanize(entry.originalName) : label?.romanization) : undefined,
      romanizationLabel:chinese ? 'Pinyin' : languageCode(novel.sourceLanguage)==='ja' ? 'Romaji' : 'Romanization',
      ...(enhanced ? { nameHistory, ...info } : {}) }
  })
}

export function brief(entry: { type:string, romanization?:string, romanizationLabel?:string }, text:string) {
  if (!entry.romanization || entry.type==='CHARACTER') return text
  const limit = entry.type==='MONSTER' ? 70 : 128
  return (text.length>limit ? text.slice(0,limit).trimEnd()+'…' : text) + ' · '+(entry.romanizationLabel || 'Romanization')+' ' + entry.romanization
}
