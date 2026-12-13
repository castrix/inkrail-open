import { describe, expect, it } from 'vitest'
import { dictionaryBatchSize, validateDictionaryBatch } from '../server/services/dictionary-batch'

describe('dictionary batches', () => {
  const namedEntity = {
    type: 'CHARACTER', matchedEntryId: '', originalName: '玄', translatedName: 'Xuan',
    aliases: [], shortDescription: 'Seorang tokoh.', physicalDescription: ''
  }
  it('preserves single-character Chinese names without rejecting the chapter', () => {
    const result = validateDictionaryBatch({ chapters: [{ chapterId: 'a', entities: [namedEntity] }] }, ['a'])
    expect(result.chapters[0].entities[0].originalName).toBe('玄')
  })
  it('trims names and still rejects empty or whitespace-only names', () => {
    const batch = (originalName: string) => ({ chapters: [{ chapterId: 'a', entities: [{ ...namedEntity, originalName }] }] })
    expect(validateDictionaryBatch(batch(' 玄 '), ['a']).chapters[0].entities[0].originalName).toBe('玄')
    for (const name of ['', '   ']) expect(() => validateDictionaryBatch(batch(name), ['a'])).toThrow()
  })
  it('bounds batches and permits a one-chapter control setting', () => {
    expect(dictionaryBatchSize('3')).toBe(3)
    expect(dictionaryBatchSize('1')).toBe(1)
    expect(dictionaryBatchSize('100')).toBe(5)
    expect(dictionaryBatchSize('-2')).toBe(1)
    expect(dictionaryBatchSize('invalid')).toBe(3)
  })
  it('accepts per-chapter empty results and out-of-order responses', () => {
    expect(validateDictionaryBatch({ chapters: [{ chapterId: 'b', entities: [] }, { chapterId: 'a', entities: [] }] }, ['a', 'b']).chapters).toHaveLength(2)
  })
  it('rejects missing, duplicate, or unrelated chapter results before saving any chapter', () => {
    for (const ids of [['a'], ['a', 'a'], ['a', 'wrong']]) {
      expect(() => validateDictionaryBatch({ chapters: ids.map(chapterId => ({ chapterId, entities: [] })) }, ['a', 'b'])).toThrow()
    }
  })
  it('requires physical and identity descriptions for every returned entity', () => {
    expect(() => validateDictionaryBatch({ chapters: [{ chapterId: 'a', entities: [{ type: 'CHARACTER', originalName: '林默' }] }] }, ['a'])).toThrow()
  })
})
