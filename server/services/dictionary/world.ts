import { z } from 'zod'
import type { Evidence, Fact } from './store'
import { validFacts } from './identity'

export const worldObservation=z.object({setting:z.string(),attire:z.string(),quote:z.string()}).strict()
export const worldRules=[
  'Remember the world of this story. In world.setting give a brief, spoiler-free description of its cultural setting, era, magic or technology only as supported by this passage. In world.attire record any characteristic clothing, armor or materials explicitly described.',
  'The setting can be anything, can combine cultures or change. Never deduce a country, genre, era, wardrobe or architecture from the author, language or names. Do not mention people, plot or future developments.',
  'Choose ONE short continuous passage for world.quote. Every statement about the setting and attire must be directly supported by those exact words. Do not mix evidence from different passages. Attire is worn by characters, never scenery. Leave unknown fields empty. If there is no evidence, return all three fields empty.'
].join(' ')

export function worldFact(source:Evidence,text:string,world:z.infer<typeof worldObservation>):Fact | null {
  const quote=world.quote.replace(/\s+/g,'')
  if (quote.length<4 || quote.length>420 || !text.replace(/\s+/g,'').includes(quote)) return null
  const setting=world.setting.trim().slice(0,240)
  const attire=world.attire.trim().slice(0,200)
  if (!setting && !attire) return null
  return {chapterId:source.chapterId,sourceHash:source.sourceHash,position:source.position,originalName:'',quote,world:{setting,attire}}
}

export async function worldAt(novelId:string,through:number) {
  const records=(await validFacts(novelId,through)).filter(f=>f.world)
  if (!records.length) return undefined
  // Retain the premise and the most recent developments, with a firm prompt budget.
  const distinct=(key:'setting'|'attire')=>[...new Set(records.map(f=>f.world![key]).filter(Boolean))]
  const compact=(values:string[])=>values.length>2 ? [values[0]!,values.at(-1)!] : values
  return {setting:compact(distinct('setting')).join(' '),attire:compact(distinct('attire')).join(' '),through:records.at(-1)!.position}
}
