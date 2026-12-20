import { describe, expect, it, vi } from 'vitest'
import { R2Error } from '../server/services/r2-client'
import { forgetBinCopy, verifiedBinRows, type BinClient } from '../server/services/r2-bin-availability'

const a = {path:'library/Sea #1/pages/000001.jpg', next:'2000'}
const b = {path:'library/Sea #1/pages/000002.jpg', next:'2000'}
const single = {path:'archives/single.jpg', next:'2000'}
const hit = async () => ({size:10,etag:'sample',type:'image/jpeg'})
const page = (paths:string[], next?:string) =>
  '<ListBucketResult><EncodingType>url</EncodingType><IsTruncated>' + Boolean(next) + '</IsTruncated>' +
  '<KeyCount>' + paths.length + '</KeyCount>' + paths.map(path =>
    '<Contents><Key>' + encodeURIComponent('inkrail/' + path) + '</Key></Contents>').join('') +
  (next ? '<NextContinuationToken>' + next + '</NextContinuationToken>' : '') + '</ListBucketResult>'

describe('Cloud Bin checks remote copies independently of pending local deletions', () => {
  it('lists a title once across concurrent views and follows pages to match exact filenames', async () => {
    const list = vi.fn(async (_prefix:string, token?:string) => token
      ? page([b.path]) : page([a.path + '.old'], 'page2'))
    const head = vi.fn(hit)
    const client = {identity:'list',list,head}
    const checks = await Promise.all([verifiedBinRows(client,[a,b]),verifiedBinRows(client,[a,b])])
    expect(checks).toEqual([[b],[b]])
    expect(head).not.toHaveBeenCalled()
    expect(list).toHaveBeenCalledTimes(2)
    expect(list.mock.calls.map(([prefix, token])=>[prefix,token])).toEqual([
      ['inkrail/library/Sea #1/',undefined],['inkrail/library/Sea #1/','page2']
    ])
  })

  it('refreshes on file removal, explicit recheck, queue change or bucket change', async () => {
    const head = vi.fn(hit)
    const client: BinClient = {identity:'cache',head,list:vi.fn()}
    expect(await verifiedBinRows(client,[single])).toEqual([single])
    await verifiedBinRows(client,[single])
    expect(head).toHaveBeenCalledTimes(1)
    forgetBinCopy(client,single.path)
    head.mockRejectedValueOnce(new R2Error('missing',404))
    expect(await verifiedBinRows(client,[single])).toEqual([])
    expect(await verifiedBinRows({...client,identity:'another'},[single])).toEqual([single])
    expect(await verifiedBinRows(client,[single])).toEqual([])
    expect(await verifiedBinRows(client,[{...single,next:'3000'}])).toHaveLength(1)
    await verifiedBinRows(client,[{...single,next:'3000'}],true)
    expect(head).toHaveBeenCalledTimes(5)
  })

  it('does not turn an outage or access denial into an empty library', async () => {
    const head = vi.fn(hit).mockRejectedValueOnce(new R2Error('denied',403)).mockRejectedValueOnce(new R2Error('unavailable',502))
    const client = {identity:'recovery',head,list:vi.fn()}
    for (let i=0;i<2;i++) await expect(verifiedBinRows(client,[single])).rejects.toMatchObject({statusCode:503})
    expect(await verifiedBinRows(client,[single])).toEqual([single])
  })

  it('rejects truncated, malformed and wrong-folder listings without caching a partial result', async () => {
    const list=vi.fn(async () => page([b.path]))
      .mockResolvedValueOnce(page([a.path],'loop'))
      .mockResolvedValueOnce(page([a.path],'loop'))
      .mockResolvedValueOnce(page([a.path]).replace('KeyCount>1','KeyCount>2'))
      .mockResolvedValueOnce(page([]).replace('</ListBucketResult>',''))
      .mockResolvedValueOnce(page(['library/another/000001.jpg']))
      .mockResolvedValueOnce('<error/>')
    const client={identity:'incomplete',list,head:hit}
    for (let i=0;i<5;i++) await expect(verifiedBinRows(client,[a,b])).rejects.toMatchObject({statusCode:503})
    expect(await verifiedBinRows(client,[a,b])).toEqual([b])
  })
})
