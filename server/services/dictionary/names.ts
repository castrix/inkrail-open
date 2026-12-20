import type { DictionaryDetails } from '../../../shared/utils/dictionary'
import type { NameEntry } from './identity'

interface Term { source:string, translation:string, locked:boolean }

export function sourceSpellings(entry: NameEntry):string[] {
  let list:unknown
  try { list=JSON.parse(entry.aliasesJson || '[]') } catch { list=[] }
  const names=new Set<string>([entry.originalName])
  if (Array.isArray(list)) for (const n of list) {
    if(typeof n==='string' && n && n!==entry.translatedName && entry.originalName.startsWith(n)) names.add(n)
  }
  return [...names]
}

// A confirmed epithet has its own label. A historical translation spelling
// is only a reader lookup hint, never a new source term.
const epithets=(entry:NameEntry & DictionaryDetails)=>
  (entry.displayAliases || []).filter(a=>a.kind==='alias' && a.originalName && a.name)

export function wordPattern(source:string) {
  const spaced=/[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Arabic}]/u
  return (spaced.test(source[0]!) ? '(?<![\\p{L}\\p{N}])' : '')+escape(source)+(spaced.test(source.at(-1)!) ? '(?![\\p{L}\\p{N}])' : '')
}
export function containsName(text:string,source:string) {
  return !!source && text.includes(source) && new RegExp(wordPattern(source),'u').test(text)
}

export function present<T extends NameEntry>(entries:T[], text:string) {
  return entries.filter(entry=>sourceSpellings(entry).some(name=>containsName(text,name)) ||
    epithets(entry).some(a=>containsName(text,a.originalName)))
}

export function knownProfile(entry:NameEntry & DictionaryDetails & { localizedDescription?:string, mentions:{description:string,chapterPosition:number}[] }) {
  return {id:entry.id,type:entry.type,originalName:entry.originalName,translatedName:entry.translatedName,
    gender:entry.gender,physicalDescription:entry.physicalDescription,aliases:sourceSpellings(entry),epithets:epithets(entry),
    nameHistory:entry.nameHistory,identityDescription:entry.localizedDescription ?? entry.mentions[0]?.description ?? '',
    identityThroughChapter:entry.mentions[0]?.chapterPosition || entry.firstPosition}
}

export const protectRules = [
  'Every ⟦n⟧ is a protected name. Copy each token EXACTLY as written, including its brackets, once per occurrence in the same paragraph or title, in the correct grammatical position. Inkrail expands them after translation.',
  'The names table maps each token to the person or term represented there. Use natural target-language word order even in titles. Keep spaces around each token wherever the expanded name needs spaces. Never add, omit, duplicate, spell out, exchange or rename a token. Never add these names to glossarySuggestions.',
  'Follow the name used in the original passage, including new titles and aliases. Dated nameHistory only links prior identities for continuity. It never licenses silent substitutions or spoilers.'
].join(' ')

const pattern = /⟦\d+⟧/g
const escape = (s:string)=>s.replace(/[.*+?^\x24{}()|[\]\\]/g,'\\$&')

// Protect each distinct source spelling; never merge people on a Latin name.
// Single-character words and ambiguous spellings remain context-dependent.
export function protectNames(entries:NameEntry[], terms:Term[], text:string) {
  const owners=new Map<string,string | null>()
  for (const e of entries) {
    if (!e.translatedName) continue
    const labels=new Map(sourceSpellings(e).map(s=>[s,e.translatedName!]))
    for (const a of epithets(e)) labels.set(a.originalName,a.name)
    for (const [source,label] of labels) owners.set(source, owners.has(source) ? null : label)
  }
  for (const t of terms) if (t.locked && containsName(text,t.source)) owners.set(t.source,t.translation)
  const spellings=[...owners.keys()].filter(s=>s.length>1 && owners.get(s) && text.includes(s)).sort((a,b)=>b.length-a.length)
  const match=spellings.length ? new RegExp(spellings.map(wordPattern).join('|'),'gu') : null
  const table=new Map<string,{source:string,name:string}>()
  const tokenFor=new Map<string,string>()
  for (const source of spellings) {
    let i=table.size+1
    while (text.includes('⟦'+i+'⟧') || table.has('⟦'+i+'⟧')) i++
    const token='⟦'+i+'⟧'
    table.set(token,{source,name:owners.get(source)!})
    tokenFor.set(source,token)
  }
  function encode(value:string) {
    return match ? value.replace(match,source=>tokenFor.get(source)!) : value
  }
  function restore(source:string, translated:string) {
    if (!table.size) return translated
    const wanted:string[]=source.match(pattern) || []
    const given:string[]=translated.match(pattern) || []
    if (given.some(t=>!wanted.includes(t))) throw new Error('Unexpected protected name')
    // Some providers render a name directly. Only accept that if every missing
    // occurrence is already the exact canonical label in this paragraph.
    let rest=translated
    for (const token of new Set(wanted)) {
      const missing=wanted.filter(t=>t===token).length-given.filter(t=>t===token).length
      if (missing<0) throw new Error('Duplicated protected name')
      for (let n=0;n<missing;n++) {
        const name=table.get(token)?.name
        const literal=name && new RegExp('(?<![\\p{L}\\p{N}])'+escape(name)+'(?![\\p{L}\\p{N}])','u')
        if (!literal || !literal.test(rest)) throw new Error('Missing protected name')
        rest=rest.replace(literal,'')
      }
    }
    return translated.replace(pattern,(token,index:number)=>{
      const name=table.get(token)?.name
      if (!name) return token
      const letters=/[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}]/u
      const before=letters.test(translated[index-1]||'') && letters.test(name[0]!) ? ' ' : ''
      const after=letters.test(name.at(-1)!) && letters.test(translated[index+token.length]||'') ? ' ' : ''
      return before+name+after
    })
  }
  return {encode,restore,table:Object.fromEntries(table),protectedSource:(s:string)=>tokenFor.has(s)}
}
