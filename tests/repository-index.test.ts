import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { describe, expect, it, vi, afterEach } from 'vitest'
import { BinaryWriter } from '@bufbuild/protobuf/wire'
import { gzipSync } from 'node:zlib'
import { readIndex } from '../server/services/tachiyomi/index-format'
import { inspectIndex, keiyoushi, parseCatalog, boundedFetch } from '../server/services/tachiyomi/repository-index'
import { publicInkrail, repoPresets, repositoryUrl } from '../shared/utils/repositories'
import { bridgeId, bridgeRepository } from '../shared/utils/tachiyomi'
import { itemKey } from '../shared/utils/browse'

const id = '2499283573021220255'
const key = '7f'.repeat(32)
const pkg = 'eu.kanade.tachiyomi.extension.en.example'
const repoUrl = 'https://reader.example/releases/index.pb'
const repo = { ...keiyoushi, id:'fe'.repeat(8), url:repoUrl, fingerprint:key }
function store() {
  const source = new BinaryWriter().tag(1,0).uint64(BigInt(id)).tag(2,2).string('Reader').tag(3,2).string('en').finish()
  const resources = new BinaryWriter().tag(1,2).string('apk/reader.apk').tag(2,2).string('icon/reader.png').finish()
  const extension = new BinaryWriter().tag(1,2).string('Example').tag(2,2).string(pkg)
    .tag(3,2).bytes(resources).tag(4,2).string('1.4').tag(5,0).uint32(6).tag(6,2).string('1.4.6')
    .tag(7,0).uint32(1).tag(8,2).bytes(source).finish()
  const list = new BinaryWriter().tag(1,2).bytes(extension).finish()
  return new BinaryWriter().tag(1,2).string('Examples').tag(2,2).string('EX')
    .tag(3,2).string(key).tag(42,2).string('skipped').tag(101,2).bytes(list).finish()
}
afterEach(() => { vi.unstubAllGlobals() })
describe('repository imports', () => {
  it('recognizes direct indexes, GitHub links and mobile deep links, including alternate links to built-ins', () => {
    expect(repositoryUrl(' https://github.com/keiyoushi/extensions ')).toBe(keiyoushi.url)
    expect(repositoryUrl('https://github.com/keiyoushi/extensions/raw/repo/index.pb')).toBe(keiyoushi.url)
    expect(repositoryUrl('https://raw.githubusercontent.com/keiyoushi/extensions/refs/heads/repo/index.min.json')).toBe(keiyoushi.url)
    expect(repositoryUrl('github.com/castrix/inkrail-sources')).toBe(publicInkrail.index)
    expect(repositoryUrl('https://github.com/org/project/blob/repo/index.min.json?raw=true')).toBe('https://raw.githubusercontent.com/org/project/repo/index.min.json')
    expect(repositoryUrl('tachiyomi://add-repo?url=' + encodeURIComponent(repoUrl))).toBe(repoUrl)
    expect(repositoryUrl('https://reader.example/index.json#sample')).toBe('https://reader.example/index.json')
    for (const url of ['file:///x','https://user:pass@reader.example','http://reader.example','']) expect(() => repositoryUrl(url)).toThrow()
  })
  it('reads gzip, protobuf and legacy JSON preserving 64-bit variant IDs', () => {
    const data = readIndex(gzipSync(store()))
    expect(parseCatalog(data, repo)[0]).toMatchObject({
      packageName:pkg, version:'1.4.6', versionCode:6, rating:'SAFE',
      apkUrl:'https://reader.example/releases/apk/reader.apk', sources:[{id,language:'en'}]
    })
    expect(readIndex(Buffer.from('{"id":' + id + '}')).id).toBe(id)
    expect(() => readIndex(Buffer.from('<html>no catalog here</html>'))).toThrow()
    expect(() => parseCatalog({ ...data, signingKey:'x' },repo)).toThrow('publisher')
    const original = data.extensionList.extensions[0]
    for (const apkUrl of ['file:///x.apk','http://127.0.0.1/a.apk','https://localhost/a.apk','data:text/html,a','https://reader.example/a.zip']) {
      expect(() => parseCatalog({ ...data, extensionList:{extensions:[{...original,resources:{apkUrl}}]} },repo)).toThrow()
    }
  })
  it('follows a descriptor and rejects a changed signing key', async () => {
    const fetch = vi.fn(async (url:string) => url.endsWith('repo.json')
      ? Response.json({ meta:{ signingKeyFingerprint:key.toUpperCase() }, index_v2:'index.pb' }) : new Response(gzipSync(store())))
    vi.stubGlobal('fetch',fetch)
    const { info,items } = await inspectIndex('https://reader.example/releases/repo.json')
    expect(info).toMatchObject({ name:'Examples',badge:'EX',fingerprint:key,count:1,kind:'tachiyomi' })
    expect(items[0]?.sources[0]?.id).toBe(id)
    expect(fetch.mock.calls.map(([url])=>url)).toEqual(['https://reader.example/releases/repo.json',repoUrl])
    await expect(inspectIndex(repoUrl, '0'.repeat(64))).rejects.toThrow('publisher changed')
  })
  it('accepts a legacy index with a companion signing key and refuses obsolete placeholders', async () => {
    let name = 'Tachiyomi: Example'
    vi.stubGlobal('fetch',async (url:string) => url.endsWith('/repo.json')
      ? Response.json({meta:{ name:'Examples', signingKeyFingerprint:key }})
      : Response.json([{name,pkg,apk:'example.apk',version:'1.4.1',code:1,nsfw:1,sources:[{id,name:'Example',lang:'en'}]}]))
    const { items } = await inspectIndex('https://reader.example/index.min.json')
    expect(items[0]).toMatchObject({ name:'Example',rating:'ADULT',apkUrl:'https://reader.example/apk/example.apk' })
    name = 'Outdated app, please upgrade'
    await expect(inspectIndex('https://reader.example/index.min.json')).rejects.toThrow('No compatible')
  })
  it('resolves a GitHub project to its real index and accepts older repo.json metadata', async () => {
    vi.stubGlobal('fetch', async (url:string) => {
      if (url.endsWith('/index.min.json')) return Response.json([{ name:'Example', pkg, apk:'example.apk',version:'1.4.1', code:1, nsfw:0, sources:[{ id, name:'Example',lang:'en' }] }])
      if (url.endsWith('/repo.json')) return Response.json({ meta:{ name:'Legacy', shortName:'LEG', signingKeyFingerprint:key } })
      return new Response('',{ status:404 })
    })
    const base = 'https://raw.githubusercontent.com/org/project/repo/'
    const { info } = await inspectIndex('https://github.com/org/project')
    expect(info).toMatchObject({ name:'Legacy',badge:'LEG',url:base + 'index.min.json' })
    expect((await inspectIndex(base + 'repo.json')).info.count).toBe(1)
  })
  it('keeps a warm listing available during refresh and persists repository removals', async () => {
    const dir = await mkdtemp(resolve(tmpdir(), 'inkrail-repository-test-'))
    vi.stubEnv('DATA_DIR',dir)
    const fetch = vi.fn(async () => new Response(gzipSync(store())))
    vi.stubGlobal('fetch', fetch)
    try {
      vi.resetModules()
      const registry = await import('../server/services/tachiyomi/catalog')
      expect(await registry.tachiRepositories()).toEqual([])
      expect((await registry.getCatalog()).items).toEqual([])
      expect((await registry.getCatalog(true)).items).toEqual([])
      expect(fetch).not.toHaveBeenCalled()
      expect(repoPresets.map(item=>item.index)).toEqual([publicInkrail.index])
      const custom = await registry.addTachiRepository(repoUrl,key)
      expect((await registry.getCatalog()).items).toHaveLength(1)
      await expect(registry.addTachiRepository(repoUrl,key)).rejects.toThrow('already')
      let release!: (res:Response) => void
      fetch.mockImplementationOnce(() => new Promise<Response>(done => { release = done }))
      const now = Date.now() + 7 * 3600_000
      vi.spyOn(Date, 'now').mockReturnValue(now)
      const warm = await registry.getCatalog()
      expect(warm.items[0]?.origin.repoId).toBe(custom.id)
      const during = registry.refreshTachiRepository(custom.id)
      expect((await registry.getCatalog()).items).toBe(warm.items)
      release(new Response('', { status:503 }))
      await expect(during).rejects.toThrow('503')
      expect((await registry.getCatalog()).stale).toBe(true)
      expect(fetch).toHaveBeenCalledTimes(2)
      await registry.refreshTachiRepository(custom.id)
      expect((await registry.getCatalog()).stale).toBe(false)
      await registry.removeTachiRepository(custom.id)
      vi.resetModules()
      const restarted = await import('../server/services/tachiyomi/catalog')
      expect(await restarted.tachiRepositories()).toEqual([])
      expect((await restarted.getCatalog()).items).toEqual([])
    } finally {
      vi.restoreAllMocks()
      vi.unstubAllEnvs()
      if (dir.startsWith(resolve(tmpdir(), 'inkrail-repository-test-'))) await rm(dir,{ recursive:true, force:true })
    }
  })
  it('rejects invalid redirects and oversized responses', async () => {
    vi.stubGlobal('fetch',async () => Response.redirect('http://localhost/data'))
    await expect(boundedFetch(repoUrl,1024)).rejects.toThrow('insecure')
    vi.stubGlobal('fetch',async () => new Response('example'))
    await expect(boundedFetch(repoUrl,6)).rejects.toThrow('size limit')
  })
  it('isolates the same package and source ID across two catalogs', () => {
    const one = { id:pkg,name:'Example',language:'en',repoBadge:'EX',repository:'Example',repoId:repo.id }
    const two = { ...one, repoId:'bd'.repeat(8) }
    expect(itemKey(one)).not.toBe(itemKey(two))
    expect(bridgeId(id,one.repoId)).not.toBe(bridgeId(id,two.repoId))
    expect(bridgeRepository(bridgeId(id,one.repoId))).toBe(one.repoId)
    expect(bridgeRepository(bridgeId(id))).toBe('kei')
    expect(() => bridgeRepository('tachi-../x.' + id)).toThrow()
  })
})
