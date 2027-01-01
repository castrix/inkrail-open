import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { execFileSync } from 'node:child_process'
import { copyFile, mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { type DatabaseSync } from 'node:sqlite'
import { baiduSettings } from '../server/services/baidu-sync'
import { r2Database } from '../server/services/r2-state'
import { BackupError, type CloudProvider, packCatalog, publicUrl, portablePath, unpackCatalog, sha, validateCatalog } from '../server/services/cloud-catalog'
import { cloudRemote, type CloudObject, type CloudRemote } from '../server/services/cloud-remote'
import { catalogFromLibrary, localLibrary, openLibrary } from '../server/services/cloud-library'
import { backupAllowed, hostWriter, mounted, registerWriter, setupDb, setupStatus, type TaskControl } from '../server/services/cloud-setup-state'
import { inspectBackup, publishIndex, runSetup } from '../server/services/cloud-backup'
import { sampleLibrary } from './fixtures/cloud-library'
import { setArchiveBackupExcluded } from '../server/services/archive-backup-policy'
import { novelDirectory } from '../server/services/storage'

vi.mock('../server/lib/prisma', () => ({ default: { scrapeJob: { findMany: async () => [] } } }))
let root: string, template: string, dir: string, state: DatabaseSync
const task: TaskControl = { report() {}, check() {}, close() {} }
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(),'inkrail-backup-'))
  template = join(root, 'blank.db')
  await writeFile(template, '', { flag: 'wx' })
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js','db','push','--skip-generate'], {
    env: { ...process.env, DATABASE_URL: 'file:' + template.replaceAll('\\','/'), DATA_DIR: root, CHECKPOINT_DISABLE: '1' },
    windowsHide: true, stdio: 'pipe'
  })
}, 60000)
beforeEach(async () => {
  dir = await mkdtemp(join(root, 'host-'))
  const database = join(dir, 'app.db')
  await copyFile(template, database)
  vi.stubEnv('DATA_DIR', dir)
  vi.stubEnv('DATABASE_URL','file:' + database.replaceAll('\\','/'))
  for (const variable of ['PROFILE','BUCKET','ENDPOINT','SECRET_ACCESS_KEY','ACCESS_KEY_ID']) vi.stubEnv('INKRAIL_R2_' + variable,'')
  state = setupDb()
})
afterEach(() => { state?.close(); vi.unstubAllEnvs() })
afterAll(async () => { if (root) await rm(root, { recursive: true, force: true, maxRetries: 4 }) })

async function cloud(provider: CloudProvider = 'r2') {
  const { catalog, files } = sampleLibrary(provider)
  const data = await packCatalog(catalog)
  const item = { data, revision: sha(data) }
  let current: CloudObject | null = item
  const remote: CloudRemote = {
    provider, target: sha('test'), account: 'fixture',
    index: async () => current,
    hasDownloads: async () => false,
    publish: vi.fn(async (bytes: Buffer) => { current = { data: bytes, revision: sha(bytes) } }),
    read: vi.fn(async f => new Response(new Uint8Array(files.get(f.path)!)))
  }
  return { remote, catalog, files, item, replace: (next: CloudObject | null) => { current = next } }
}

it.each(['r2','baidu'] as const)('restores %s metadata first and can download a verified copy later', async provider => {
  const { remote, catalog, files } = await cloud(provider)
  expect((await baiduSettings()).paused).toBe(true)
  const info = await inspectBackup(state, remote)
  expect(info.summary).toMatchObject({ titles: 1, translations: 1, chapters: 1, files: 2 })
  expect(JSON.stringify(setupStatus(state,provider))).not.toContain(remote.target)
  expect(localLibrary().empty).toBe(true)
  expect((await baiduSettings()).cdn).toBe(false)
  const app = openLibrary(false)
  try {
    app.prepare('INSERT INTO Library(id,name,isDefault,isPrivate,createdAt,updatedAt) VALUES(?,?,1,0,1,1)').run('blank','Default')
    await runSetup(state, remote, 'stream', task, info.revision)
    expect(remote.read).not.toHaveBeenCalled()
    expect(mounted(state)).toMatchObject({ mode:'stream', provider })
    expect(await baiduSettings()).toMatchObject({ paused:true, cdn:true, provider })
    expect(backupAllowed(provider, remote.target, true)).toBe(false)
    expect(app.prepare('SELECT libraryId FROM LibraryNovel').get()?.libraryId).toBe('blank')
    expect(app.prepare('SELECT count(*) n FROM Library WHERE isPrivate=1').get()?.n).toBe(1)
    expect(app.prepare('SELECT sourcePath FROM Chapter').get()?.sourcePath).toBe(join(dir,catalog.chapters[0]!.sourcePath!))
    expect(app.prepare('SELECT COUNT(*) n FROM ScrapeJob').get()?.n).toBe(0)
    await expect(runSetup(state,remote,'stream',task,info.revision)).rejects.toMatchObject({ code: 'conflict' })
    await runSetup(state, remote,'download',task,info.revision)
    expect(remote.read).toHaveBeenCalledTimes(2)
    for (const [path, bytes] of files) expect(await readFile(join(dir,path))).toEqual(bytes)
    expect(mounted(state)?.mode).toBe('local')
    expect(await baiduSettings()).toMatchObject({ paused:true, cdn:false })
    expect(remote.publish).not.toHaveBeenCalled()
    const copy = await catalogFromLibrary(provider,randomUUID(),catalog.files)
    expect(copy.titles[0]?.titleOriginal).toBe(catalog.titles[0]!.titleOriginal)
    expect(JSON.stringify(copy)).not.toContain('host-')
  } finally { app.close() }
})

it.each(['r2','baidu'] as const)('preserves saved and downloaded Reels in a mixed %s backup', async provider => {
  const { remote, catalog, files, replace } = await cloud(provider)
  const creator = { ...catalog.titles[0]!, id: 'creator', slug: 'reels-test-river', sourceSite: 'test',
    sourceNovelId: 'river', mediaType: 'REELS' as const, titleOriginal: '@river' }
  catalog.titles.push(creator)
  catalog.listings.push({ id: 'saved', novelId: creator.id, libraryId: 'private', addedAt: catalog.savedAt })
  const folder = relative(dir, novelDirectory(creator)).split(sep).join('/')
  const video = folder + '/pages/000002.mp4'
  const addFile = (path: string, body: string, embed = false) => {
    const bytes = Buffer.from(body)
    files.set(path, bytes)
    const hash = createHash(provider === 'r2' ? 'md5' : 'sha256').update(bytes).digest('hex')
    catalog.files.push({ path, hash, bytes: bytes.length, ...(embed ? { metadata: body } : {}) })
  }
  for (const position of [1, 2]) {
    const id = 'clip-' + position
    catalog.pages.push({ id, novelId: creator.id, sourcePageId: id, sourceUrl: '', position,
      imagePath: position === 2 ? { path: video } : null, downloadedAt: position === 2 ? catalog.savedAt : null })
    addFile(folder + '/reels/' + String(position).padStart(6, '0') + '.json', JSON.stringify({ id, username: 'river', tags: ['Travel'] }), true)
  }
  addFile(video, 'video bytes')
  const data = await packCatalog(catalog)
  replace({ data, revision: sha(data) })
  const info = await inspectBackup(state, remote)
  expect(info.summary).toMatchObject({ titles: 2, novels: 1, reels: 1, manga: 0 })
  await runSetup(state, remote, 'stream', task, info.revision)
  expect(remote.read).not.toHaveBeenCalled()
  for (const file of catalog.files.filter(f => f.metadata)) {
    expect(await readFile(join(dir, file.path), 'utf8')).toBe(file.metadata)
  }
  const app = openLibrary()
  try {
    expect(app.prepare('SELECT downloadStatus FROM MangaPage ORDER BY position').all())
      .toEqual([{ downloadStatus: 'NOT_DOWNLOADED' }, { downloadStatus: 'COMPLETED' }])
  } finally { app.close() }
  await runSetup(state, remote, 'download', task, info.revision)
  expect(await readFile(join(dir, video))).toEqual(files.get(video))
  const copy = await catalogFromLibrary(provider, randomUUID(), catalog.files.map(({ metadata, ...file }) => file))
  expect(copy.files).toEqual(catalog.files)
  expect(copy.pages).toEqual(catalog.pages)
  expect(copy.titles.find(t => t.id === creator.id)?.mediaType).toBe('REELS')
  expect(copy.listings.find(l => l.novelId === creator.id)?.libraryId).toBe('private')
})

it('only embeds numbered clip metadata with matching content and size', () => {
  const { catalog } = sampleLibrary('baidu')
  const metadata = '{"id":"clip"}'
  const clip = { path: 'library/creator/reels/000001.json', metadata, bytes: Buffer.byteLength(metadata), hash: sha(metadata) }
  const check = (file: typeof clip) => validateCatalog({ ...catalog, files: [...catalog.files, file] }, 'baidu')
  expect(() => check(clip)).not.toThrow()
  expect(() => check({ ...clip, path: 'library/creator/reels/settings.json' })).toThrow(BackupError)
  expect(() => check({ ...clip, path: 'library/creator/pages/000001.json' })).toThrow(BackupError)
  expect(() => check({ ...clip, metadata: '{"id":"fake"}' })).toThrow(BackupError)
  expect(() => check({ ...clip, bytes: clip.bytes + 1 })).toThrow(BackupError)
})

it('keeps cloud reading on after a failed transfer, reusing already verified files on resume', async () => {
  const { remote, files } = await cloud()
  const info = await inspectBackup(state,remote)
  const read = remote.read
  remote.read = async (file, signal) => {
    expect(mounted(state)?.mode).toBe('stream')
    if (file.path.endsWith('/id.md')) {
      await new Promise(resolve => setTimeout(resolve,120))
      throw new BackupError('paused')
    }
    return read(file,signal)
  }
  await expect(runSetup(state,remote,'download',task,info.revision)).rejects.toMatchObject({ code:'paused' })
  expect((await baiduSettings()).cdn).toBe(true)
  expect([...files].length).toBe(2)
  remote.read = read
  await runSetup(state,remote,'download',task,info.revision)
  expect(read).toHaveBeenCalledTimes(2)
  expect(mounted(state)?.mode).toBe('local')
})

it('rejects corrupt media and cleans up the partial file', async () => {
  const { remote } = await cloud()
  const info = await inspectBackup(state,remote)
  remote.read = async file => new Response('x'.repeat(file.bytes))
  await expect(runSetup(state,remote,'download',task,info.revision)).rejects.toMatchObject({ code:'integrity' })
  expect((await baiduSettings()).cdn).toBe(true)
  expect((await readdir(join(dir,'library'),{recursive:true})).some(name => /\.(tmp|md)$/.test(name))).toBe(false)
})

it('rejects an index changed between preview and restore and a locally populated destination', async () => {
  const { remote, replace, item } = await cloud()
  const info = await inspectBackup(state,remote)
  replace({ ...item, revision: sha('changed') })
  await expect(runSetup(state, remote,'stream',task,info.revision)).rejects.toMatchObject({ code:'changed' })
  replace(item)
  const library = openLibrary(false)
  library.prepare('INSERT INTO Library(id,name,isDefault,isPrivate,createdAt,updatedAt) VALUES(?,?,0,0,1,1)').run('other','Existing')
  library.close()
  await expect(runSetup(state, remote,'stream',task,info.revision)).rejects.toMatchObject({ code:'conflict' })
  expect(mounted(state)).toBeUndefined()
  expect(remote.read).not.toHaveBeenCalled()
})

it('does not enroll a files-only backup or initialize when another host wins the race', async () => {
  const { remote, item, replace } = await cloud('baidu')
  replace(null)
  remote.hasDownloads = async () => true
  const legacy = await inspectBackup(state,remote)
  expect(legacy.kind).toBe('legacy')
  await expect(runSetup(state,remote,'initialize',task,legacy.revision)).rejects.toMatchObject({ code:'conflict' })
  remote.hasDownloads = async () => false
  const empty = await inspectBackup(state,remote)
  expect(empty.kind).toBe('empty')
  replace(item)
  await expect(runSetup(state,remote,'initialize',task,empty.revision)).rejects.toMatchObject({ code:'changed' })
  expect(backupAllowed('baidu',remote.target,true)).toBe(false)
  expect(remote.publish).not.toHaveBeenCalled()
  expect((await baiduSettings()).paused).toBe(true)
})

it('enrolls an empty location only after confirmation and blocks account changes', async () => {
  const { remote, replace } = await cloud('baidu')
  replace(null)
  const info = await inspectBackup(state,remote)
  expect(backupAllowed('baidu',remote.target,false)).toBe(false)
  await runSetup(state,remote,'initialize',task,info.revision)
  expect(await baiduSettings()).toMatchObject({ paused:false, initialPending:true })
  expect(backupAllowed('baidu',remote.target,false)).toBe(true)
  expect(backupAllowed('baidu',sha('different'),true)).toBe(false)
})

it('skips new offline archive files while preserving already backed-up ones in a new index', async () => {
  const { remote, replace } = await cloud()
  replace(null)
  registerWriter(state, remote.provider, remote.target)
  const old = 'archives/previous.archive', local = 'archives/not-uploaded.mp4'
  await mkdir(dirname(join(dir,old)), {recursive:true})
  await writeFile(join(dir,old), 'old')
  const db = await r2Database()
  const { fingerprint } = await import('../server/services/download-inventory')
  db.prepare('INSERT INTO copies VALUES(?,?,?,?,?,?)').run(remote.target,old,await fingerprint(join(dir,old)),3,'149603e6c03516362a8da23f624db945','application/octet-stream')
  db.close()
  await publishIndex(state,remote,task)
  setArchiveBackupExcluded(old,true)
  setArchiveBackupExcluded(local,true)
  await writeFile(join(dir,local),'kept on this PC')
  await publishIndex(state,remote,task)
  const catalog = await unpackCatalog((await remote.index())!.data, remote.provider)
  expect(catalog.files.map(file => file.path)).toEqual([old])
  expect(remote.read).not.toHaveBeenCalled()
})

it('publishes only verified files, removes token parameters and refuses foreign indexes', async () => {
  const { remote, files, catalog, replace } = await cloud()
  registerWriter(state, remote.provider, remote.target)
  await expect(publishIndex(state,remote,task)).rejects.toMatchObject({ code:'remote' })
  replace(null)
  const db = await r2Database()
  const path = catalog.files[0]!.path
  const disk = join(dir,path)
  await mkdir(dirname(disk),{recursive:true})
  await writeFile(disk,files.get(path)!)
  await expect(publishIndex(state,remote,task)).rejects.toMatchObject({ code:'incomplete' })
  const { fingerprint } = await import('../server/services/download-inventory')
  db.prepare('INSERT INTO copies VALUES(?,?,?,?,?,?)').run(remote.target,path,await fingerprint(disk),files.get(path)!.length,catalog.files[0]!.hash,'text/plain')
  db.close()
  await publishIndex(state,remote,task)
  const saved = await unpackCatalog((await remote.index())!.data, remote.provider)
  expect(saved.writer).toBe(hostWriter(state))
  expect(saved.files[0]!.path).toBe(path)
  expect(publicUrl('https://example.org/page?id=2&token=secret#user')).toEqual('https://example.org/page?id=2')
  expect(publicUrl('https://a:b@example.org')).toBe('')
})

it('rejects path escapes, aliases, unknown fields, malformed indexes and the wrong provider', async () => {
  const { catalog, item } = await cloud()
  for (const p of ['../files','C:/temp/file','library/x/../settings','library/x/.env','library/x:a','library/PRN.txt','torrents/not-a-hash/a','archives/f/a','archives/a\\b']) expect(portablePath(p)).toBe(false)
  expect(() => validateCatalog({ ...catalog, secret:'bad' },'r2')).toThrow(BackupError)
  expect(() => validateCatalog({ ...catalog, titles: [{ ...catalog.titles[0], mediaType:'UNKNOWN' }] },'r2')).toThrow(BackupError)
  expect(() => validateCatalog({ ...catalog, files:[...catalog.files, { ...catalog.files[0], path:catalog.files[0]!.path.toUpperCase().replace('LIBRARY','library') }] },'r2')).toThrow(BackupError)
  await expect(unpackCatalog(item.data, 'baidu')).rejects.toMatchObject({ code:'invalid' })
  await expect(unpackCatalog(item.data.subarray(0,12), 'r2')).rejects.toMatchObject({ code:'invalid' })
})

it('checks R2 object revisions across compressed and identity text responses', async () => {
  const r2 = await import('../server/services/r2-client')
  const client = r2.createR2Client({
    endpoint: 'https://' + '0'.repeat(32) + '.r2.cloudflarestorage.com', bucket:'demo-test',
    key:'example'.repeat(4), secret:'example'.repeat(8)
  })
  const stub = vi.spyOn(r2,'r2Client').mockResolvedValue(client)
  const get = vi.spyOn(globalThis,'fetch')
  try {
    const {catalog,files} = await cloud()
    const file = catalog.files[0]!
    const body = new Uint8Array(files.get(file.path)!)
    get.mockResolvedValueOnce(new Response(body,{headers:{ etag:'W/"' + file.hash + '"' }}))
      .mockResolvedValueOnce(new Response(body,{headers:{ etag:'"other"' }}))
    const remote = await cloudRemote('r2')
    const response = await remote.read(file, new AbortController().signal)
    expect(new Headers(get.mock.calls[0]?.[1]?.headers).get('accept-encoding')).toBe('identity')
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(body)
    await expect(remote.read(file, new AbortController().signal)).rejects.toMatchObject({code:'changed'})
  } finally { get.mockRestore(); stub.mockRestore() }
})

it('prevents a stream restore from masking conflicting local files', async () => {
  const { remote, catalog } = await cloud()
  const info = await inspectBackup(state,remote)
  const path = join(dir,catalog.files[0]!.path)
  await mkdir(dirname(path),{recursive:true})
  const contents = Buffer.alloc(catalog.files[0]!.bytes,0x61)
  await writeFile(path,contents)
  await expect(runSetup(state,remote,'stream',task,info.revision)).rejects.toMatchObject({ code:'conflict' })
  expect(await readFile(path)).toEqual(contents)
  expect(mounted(state)).toBeUndefined()
  expect(remote.read).not.toHaveBeenCalled()
})

it('never shows another bucket’s status and does not advance the local snapshot on resume', async () => {
  const {remote, replace} = await cloud()
  const info = await inspectBackup(state,remote)
  const other = sha('other')
  expect(setupStatus(state,'r2',other)).toMatchObject({writer:false,preview:null})
  await runSetup(state,remote,'stream',task,info.revision)
  replace(null)
  await runSetup(state,remote,'download',task,info.revision)
  expect(mounted(state)).toMatchObject({ mode:'local',revision:info.revision })
  expect(remote.read).toHaveBeenCalledTimes(2)
})

it('does not overwrite files or follow a directory link outside storage', async () => {
  const { remote } = await cloud()
  const info = await inspectBackup(state,remote)
  const other = await mkdtemp(join(root,'unrelated-'))
  await symlink(other,join(dir,'library'),process.platform === 'win32' ? 'junction' : 'dir')
  await expect(runSetup(state,remote,'download',task,info.revision)).rejects.toMatchObject({ code:'conflict' })
  expect(await readdir(other)).toEqual([])
  expect(remote.read).not.toHaveBeenCalled()
})
