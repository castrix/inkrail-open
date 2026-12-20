export type DictionaryMode = 'consistent' | 'legacy'

/** Preserve the existing positions of every other type, including in mixed search results. */
export function orderDictionaryResults<T extends {name:string, entry:{type:string, mentionedChapterCount?:number}}>(
  matches: T[], query: string
) {
  const relevance = ({name}: T) => !query || name === query ? 0 : name.startsWith(query) ? 1 : name.includes(query) ? 2 : 3
  const ranked = query ? [...matches].sort((a,b) => relevance(a) - relevance(b)) : matches
  const characters = ranked.filter(row => row.entry.type === 'CHARACTER')
  if (characters.length < 2) return ranked
  // Stable ties keep the existing last-seen order. Exact search matches still come first.
  characters.sort((a,b) => relevance(a) - relevance(b) ||
    (b.entry.mentionedChapterCount ?? 0) - (a.entry.mentionedChapterCount ?? 0))
  let next = 0
  return ranked.map(row => row.entry.type === 'CHARACTER' ? characters[next++]! : row)
}

export const dictionaryTypes = ['CHARACTER','PLACE','MONSTER','SECT','ORGANIZATION','TECHNIQUE'] as const
export const dictionaryLabels: Record<string, string> = {
  CHARACTER:'Character', PLACE:'Place', MONSTER:'Monster', SECT:'Sect', ORGANIZATION:'Organization', TECHNIQUE:'Technique'
}
export type Gender = 'male' | 'female' | 'nonbinary' | 'other' | 'unknown'
export interface NameLink {
  name: string
  originalName: string
  position: number
  kind: 'alias' | 'rename'
  previous: boolean
  newBody?: boolean
}
export interface ReaderSkin {
  id:string
  entryId:string
  name:string
  description:string
  position:number
  avatarUrl:string
  fullBodyImageUrl:string|null
}
export interface DictionaryDetails {
  introduction?: string
  introductionPosition?: number
  initialAppearance?: {position:number,description:string}
  physicalTraits?: {position:number,description:string}
  appearancePosition?: number
  appearanceSummary?: string
  outfitContext?: {setting:string,tailoring:string,position:number}
  storyStatus?: {text:string,position:number}
  displayAliases?: {name:string, originalName:string, kind:'alias'|'spelling'}[]
  throughPosition?: number
  currentDescription?: string
  latestSkin?: { name:string, description:string, position:number }
  skinChoices?: ReaderSkin[]
  lockedSkinCount?: number
  romanization?: string
  romanizationLabel?: string
  gender?: Gender
  physicalDescription?: string
  nameHistory?: NameLink[]
}

export function completedPosition(progress?:{position:number,chapter:{position:number}} | null) {
  if (!progress) return 0
  return Math.max(0,progress.chapter.position-(progress.position>=0.999 ? 0 : 1))
}
