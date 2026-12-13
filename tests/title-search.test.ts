import { describe, expect, it } from 'vitest'
import { metadataSearch, titleLinks } from '../shared/utils/title-search'

describe('metadata navigation', () => {
  it('moves long genre lists into chips while preserving the genre filter and removing repeated tags', () => {
    const title = { category:'Action, Fantasy, Slice of Life', tags:['Fantasy', 'Time travel'] }
    const {chips} = titleLinks(title, title, 'stories')
    expect(chips.map(item => item.label)).toEqual(['Action','Fantasy','Slice of Life','Time travel'])
    expect(chips[1]?.to.query).toEqual({ q:'Fantasy', by:'category' })
    expect(chips.at(-1)?.to.query).toEqual({ q:'Time travel', by:'tag' })
  })
  const original = { author:'山田, Hana', category:'Fantasy', tagsJson:'["夜", "Train & Tracks"]', contentRating:'ADULT' }
  const translated = { author:'Yamada, Hana', category:'Fantasi', tags:['Malam', 'Kereta & Rel'] }
  it('keeps translated labels but queries the indexed creator, tag and category', () => {
    const links = titleLinks(original, translated)
    expect(links.creators.map(link => link.label)).toEqual(['Yamada','Hana'])
    expect(links.creators[0]?.to).toEqual({ path:'/search', query:{ q:'山田' } })
    expect(links.tags[0]?.label).toBe('Malam')
    expect(links.tags[0]?.to.query.q).toBe('夜')
    expect(links.categories[0]?.to.query.q).toBe('Fantasy')
    expect(titleLinks({tagsJson:'broken'}, {tagsJson:'broken'}).tags).toHaveLength(0)
  })
  it('retains repository-specific source IDs and uses declared capabilities', () => {
    expect(titleLinks(original, original, 'repo.id-2').tags[1]?.to).toEqual({
      path:'/sources/repo.id-2', query:{ q:'Train & Tracks', by:'tag' }
    })
    const fields = [{key:'artist',type:'text'}, {key:'category',type:'select',options:['all','fiction']}]
    expect(metadataSearch('source', fields, 'author', 'Hana')).toEqual({key:'artist',value:'Hana',query:''})
    expect(metadataSearch('source', fields, 'category', 'FICTION')).toEqual({key:'category',value:'fiction',query:''})
    expect(metadataSearch('source', fields, 'category', 'Fantasy')).toEqual({query:'Fantasy'})
    expect(metadataSearch('source', fields, '__proto__', 'x')).toBeNull()
    expect(metadataSearch('source', fields, 'sort', 'popular')).toBeNull()
    expect(metadataSearch('hitomi', [], 'author', 'Jane Doe')).toEqual({query:'artist:"Jane Doe"'})
    expect(metadataSearch('hitomi', [], 'tag', 'long term')).toEqual({query:'tag:"long term"'})
  })
})
