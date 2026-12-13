import { afterEach, expect, it, vi } from 'vitest'
import { cachedNovelDirectory, refreshNovelDirectory, rememberNovelDirectory } from '../server/services/novel-directory'

const fetchDirectory = vi.hoisted(() => vi.fn())
vi.mock('../server/services/sources', () => ({ fetchSourceDirectory: fetchDirectory }))

const chapter = {
  sourceChapterId:'1', sourceUrl:'https://example.org/1', position:1,
  titleOriginal:'The first night', kind:'MAIN' as const
}

afterEach(() => {
  vi.useRealTimers()
  fetchDirectory.mockReset()
})

it('uses the directory already fetched for a download until it expires', async () => {
  vi.useFakeTimers()
  rememberNovelDirectory('train', [chapter])
  const check = () => refreshNovelDirectory('train', 'source', 'rail')
  expect(check().state).toMatchObject({ refreshing:false, total:1, error:'' })
  expect(fetchDirectory).not.toHaveBeenCalled()
  vi.advanceTimersByTime(300_001)
  fetchDirectory.mockResolvedValueOnce({ parsed:{ chapters:[] } })
  await check().pending
  expect(fetchDirectory).toHaveBeenCalledOnce()
  expect(cachedNovelDirectory('train')).toEqual([])
})

it('ignores an older check that finishes after the new directory was saved and permits a manual retry', async () => {
  let finish!: () => void
  fetchDirectory.mockReturnValueOnce(new Promise(resolve => {
    finish = () => resolve({ parsed:{ chapters:[] } })
  }))
  const { pending } = refreshNovelDirectory('sky', 'source', 'rail')
  rememberNovelDirectory('sky', [chapter])
  finish()
  await pending
  expect(cachedNovelDirectory('sky')).toEqual([chapter])
  fetchDirectory.mockResolvedValueOnce({ parsed:{ chapters:[] } })
  await refreshNovelDirectory('sky', 'source', 'rail', true).pending
  expect(fetchDirectory).toHaveBeenCalledTimes(2)
  expect(cachedNovelDirectory('sky')).toEqual([])
})

it('bounds snapshots without dropping the most recent download', () => {
  for (let i = 0; i < 51; i++) rememberNovelDirectory('station-' + i, [chapter])
  expect(cachedNovelDirectory('station-0')).toEqual([])
  expect(cachedNovelDirectory('station-1')).toEqual([chapter])
  expect(cachedNovelDirectory('station-50')).toEqual([chapter])
})
