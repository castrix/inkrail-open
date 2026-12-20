import { describe, expect, it, vi } from 'vitest'
import { defaultReelFilters, matchesReel, reelLink, reelSearch, reelTarget, reelTime, reelTagTarget, withReelTags, type ReelClip } from '../shared/utils/reels'
import { reelBytes } from '../server/services/reel-download'

vi.mock('../server/services/reel-source', () => ({ reelTransfer:vi.fn() }))
vi.mock('../server/services/job-cancellation', () => ({ beginJob:vi.fn(), withCancellation:vi.fn() }))
vi.mock('../server/lib/prisma', () => ({ default:{} }))
vi.mock('../server/services/storage', () => ({ novelDirectory:vi.fn() }))

describe('Reel navigation', () => {
  it('retains query, supported sort, tags and independent filters in a single history link', () => {
    const target = reelSearch('river', 'top28')
    const merged = withReelTags(target, ['Summer','Forest','forest'])
    expect(reelLink('site',merged,true,{...defaultReelFilters,audio:'silent',verified:true}).query)
      .toEqual({mode:'search',q:'river',order:'top28',tags:'Summer,Forest',audio:'silent',verified:'1'})
    expect(reelTagTarget(merged,'FOREST',true)).toEqual({...target,tags:'Summer'})
    expect(reelTagTarget(reelTarget('tags','Summer','latest'),'Forest')).toEqual(reelTarget('tags','Summer,Forest','latest'))
    expect(reelTarget('niche','travel','latest').order).toBe('new')
  })
  it('keeps full-text, tags, creator names and different sort orders distinct', () => {
    expect(reelSearch('  ')).toEqual(reelTarget())
    expect(reelSearch('@River', 'top28')).toEqual({mode:'creator',q:'River',order:'latest'})
    expect(reelSearch('coastal walk')).toEqual(reelTarget('search','coastal walk'))
    expect(reelSearch('#Travel #Ocean View')).toEqual(reelTarget('tags','Travel,Ocean View'))
    expect(reelTarget('niche','studio','oldest').order).toBe('new')
    expect(reelLink('site',reelTarget(),true)).toEqual({path:'/sources/site/explore',query:{}})
    expect(reelLink('site',reelTarget('creator','River','top'))).toEqual({path:'/sources/site/reels',query:{mode:'creator',q:'River',order:'top'}})
  })
  it('combines frame, audio, duration and verification filters without losing unknown-length clips in Explore', () => {
    const item = {duration:15,hasAudio:true,verified:true,width:360,height:640} as ReelClip
    expect(matchesReel(item,{audio:'sound',verified:true,duration:'medium',orientation:'portrait'})).toBe(true)
    expect(matchesReel({...item,duration:0},defaultReelFilters)).toBe(true)
    expect(matchesReel({...item,duration:0},{...defaultReelFilters,duration:'short'})).toBe(false)
    expect(matchesReel(item,{...defaultReelFilters,orientation:'square'})).toBe(false)
    expect(matchesReel(item,{...defaultReelFilters,audio:'silent'})).toBe(false)
    expect(reelTime(62.9)).toBe('1:02')
  })
})

const bytes = Buffer.concat([Buffer.from([0,0,0,16]),Buffer.from('ftypisom'),Buffer.alloc(2100000)])
const read = async (start:number, end:number) => ({
  kind:'video', type:'video/mp4', start, total:bytes.length, base64:bytes.subarray(start,end+1).toString('base64')
})
async function download(load:typeof read, signal=new AbortController().signal) {
  const parts: Buffer[] = []
  for await (const part of reelBytes(load,signal)) parts.push(part)
  return Buffer.concat(parts)
}
describe('Reel downloads', () => {
  it('assembles consecutive ranges into the selected MP4', async () => {
    const load = vi.fn(read)
    expect((await download(load)).equals(bytes)).toBe(true)
    expect(load).toHaveBeenCalledTimes(2)
    expect(load.mock.calls[1]![0]).toBe(load.mock.calls[0]![1]+1)
  })
  it('rejects mismatched ranges, unrecognized data, changing sizes and canceled jobs', async () => {
    await expect(download(async (s,e)=>({...await read(s,e),start:5}))).rejects.toThrow('range')
    await expect(download(async (s,e)=>({...await read(s,e),base64:'SGVsbG8='}))).rejects.toThrow('MP4')
    await expect(download(async (s,e)=>({...await read(s,e),total:bytes.length + (s?1:0)}))).rejects.toThrow('size')
    const controller = new AbortController()
    controller.abort(new Error('canceled'))
    const load = vi.fn(read)
    await expect(download(load,controller.signal)).rejects.toThrow('canceled')
    expect(load).not.toHaveBeenCalled()
  })
})
