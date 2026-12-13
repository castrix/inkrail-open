import { afterEach, describe, expect, it, vi } from 'vitest'
import { catalogFilters, loadCatalog, prepareCatalog } from '../composables/usePreparedCatalog'
import { cachedCoverImage } from '../server/services/source-cover-images'

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

describe('prepared source lists', () => {
  const manifest = { id: 'test-source', version: '1', filters: [{ key: 'sort', type: 'select', options: ['latest', 'popular'] }] }
  const signal = new AbortController().signal

  it('warms the first page of a saved query even when a previous session reached page three', async () => {
    const fetch = vi.fn(async () => ({ results: [], hasNext: true }))
    vi.stubGlobal('$fetch', fetch)
    vi.stubGlobal('navigator', {})
    vi.stubGlobal('localStorage', { getItem: () => JSON.stringify({ query: ' title ', page: 3, filters: { sort: 'popular' } }) })
    const preparing = prepareCatalog(manifest)
    const page = loadCatalog(manifest.id, manifest.version, { sort: 'popular', page: 1, query: 'title' }, signal)
    expect(page).toBe(preparing)
    expect(fetch).toHaveBeenCalledTimes(1)
    await page
    await loadCatalog(manifest.id, manifest.version, { sort: 'popular', page: 3, query: 'other' }, signal)
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('retains only declared fields and omits browse-only sorting during a search', () => {
    const fields = [
      { key:'sort', label:'Sort by', type:'select', options:['new', 'hot'], browseOnly:true },
      { key:'status', label:'Status', type:'select', options:['all','completed'], default:'all' }
    ]
    const saved = { sort:'hot', status:'old', removed:'anything' }
    expect(catalogFilters(fields, saved)).toEqual({sort:'hot', status:'all'})
    expect(catalogFilters(fields, saved, ' dragon ')).toEqual({status:'all'})
    expect(catalogFilters(fields, null)).toEqual({sort:'new', status:'all'})
  })

  it('leaves data-saver connections idle until a catalog opens', () => {
    const fetch = vi.fn()
    vi.stubGlobal('$fetch', fetch)
    vi.stubGlobal('navigator', { connection: { saveData: true } })
    expect(prepareCatalog(manifest)).toBeUndefined()
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('source cover bytes', () => {
  it('coalesces requests and retries after failure or expiry', async () => {
    vi.useFakeTimers()
    const image = { binary: Buffer.from('cover'), contentType: 'image/jpeg' }
    const load = vi.fn(async () => image).mockRejectedValueOnce(new Error('unavailable'))
    await expect(cachedCoverImage('cover-test', load)).rejects.toThrow('unavailable')
    const first = cachedCoverImage('cover-test', load)
    expect(cachedCoverImage('cover-test', load)).toBe(first)
    await first
    expect(await cachedCoverImage('cover-test', load)).toBe(image)
    expect(load).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(300_001)
    await cachedCoverImage('cover-test', load)
    expect(load).toHaveBeenCalledTimes(3)
  })
})
