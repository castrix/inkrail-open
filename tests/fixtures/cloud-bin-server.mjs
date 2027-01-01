// Single-use local Inkrail with synthetic credentials and an isolated deletion queue.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'

export const base = '/api/settings/cloud/r2-recently-deleted'
export const encode = value => Buffer.from(value).toString('base64url')
const hash = value => createHash('sha256').update(value).digest('hex')
const endpoint = 'https://' + '0'.repeat(32) + '.r2.cloudflarestorage.com'
const target = hash(endpoint + '/sample-bucket')

export async function binServer(t, build) {
  const dir = await mkdtemp(join(tmpdir(), 'inkrail-cloud-bin-test-'))
  const dbPath = join(dir, 'test.sqlite')
  const fixture = join(dir, 'remote.mjs')
  const objects = join(dir, 'remote.json')
  const stored = new Set()
  const save = () => writeFileSync(objects, JSON.stringify([...stored]))
  save()
  let server, db
  t.after(async () => {
    db?.close()
    if (server && server.exitCode === null) { server.kill(); await once(server, 'exit') }
    if (resolve(dir).startsWith(join(tmpdir(), 'inkrail-cloud-bin-test-'))) {
      await rm(dir, { recursive: true, force: true, maxRetries: 4 })
    }
  })
  await writeFile(fixture, [
    'import { readFileSync } from "node:fs"',
    'const native = globalThis.fetch',
    'globalThis.fetch = async (request, init) => {',
    '  const url = new URL(typeof request === "string" ? request : request.url)',
    '  if (url.origin !== process.env.INKRAIL_R2_ENDPOINT) return native(request, init)',
    '  const method = request.method || init?.method || "GET"',
    '  const keys = JSON.parse(readFileSync(new URL("./remote.json", import.meta.url), "utf8")).map(path => "inkrail/" + path)',
    '  if (url.searchParams.has("list-type")) {',
    '    const found = keys.filter(key => key.startsWith(url.searchParams.get("prefix")))',
    '    const body = found.map(key => "<Contents><Key>" + encodeURIComponent(key) + "</Key></Contents>").join("")',
    '    return new Response("<ListBucketResult><EncodingType>url</EncodingType><KeyCount>" + found.length + "</KeyCount><IsTruncated>false</IsTruncated>" + body + "</ListBucketResult>")',
    '  }',
    '  if (!keys.includes(decodeURIComponent(url.pathname.split("/").slice(2).join("/")))) return new Response(null, { status: 404 })',
    '  if (method === "HEAD") return new Response(null, { headers: { "content-length": "512", etag: "mock" } })',
    '  if (method === "GET" && url.pathname.endsWith("source.md")) {',
    '    const title = url.pathname.includes("000002--") ? "The boat home" : "The last crossing"',
    '    return new Response("# " + title + "\\n\\nA paper lantern swung above the river.\\n\\n<em>The ferry was late.</em>", { status: 206 })',
    '  }',
    '  return new Response(null, { status: 404 })',
    '}'
  ].join('\n'))
  const probe = createServer().listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const port = String(probe.address().port)
  await new Promise(done => probe.close(done))
  const origin = 'http://127.0.0.1:' + port
  const env = {
    ...process.env, DATA_DIR: dir, NUXT_DATA_DIR: dir, DATABASE_URL: 'file:' + dbPath.replaceAll('\\','/'),
    NITRO_HOST: '127.0.0.1', HOST: '127.0.0.1', NITRO_PORT: port, PORT: port,
    OWNER_PASSWORD: randomUUID(), OWNER_SESSION_SECRET: randomUUID() + randomUUID(),
    NUXT_AUTH_BYPASS: 'true', AUTH_BYPASS: 'true', INKRAIL_DISABLE_BACKGROUND_JOBS: 'true',
    INKRAIL_R2_PROFILE: '', INKRAIL_R2_ENDPOINT: endpoint, INKRAIL_R2_BUCKET: 'sample-bucket',
    INKRAIL_R2_ACCESS_KEY_ID: 'mock-access', INKRAIL_R2_SECRET_ACCESS_KEY: 'mock-secret',
    INKRAIL_BAIDU_ADAPTER: 'off', SCRAPER_DNS_ENABLED: 'false', CHECKPOINT_DISABLE: '1', RUST_LOG: 'info'
  }
  await writeFile(dbPath, '', { flag: 'wx' })
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js','db','push','--skip-generate'], { env, windowsHide: true })
  server = spawn(process.execPath, ['--import=' + pathToFileURL(fixture).href, resolve(build, 'server/index.mjs')],
    { env, windowsHide: true, stdio: ['ignore','ignore','pipe'] })
  let errors = ''
  server.stderr.on('data', chunk => { errors = (errors + chunk).slice(-1400) })
  for (let i = 0; i < 180; i++) {
    assert.equal(server.exitCode, null, errors)
    try {
      const response = await fetch(origin + '/api/auth/me')
      assert.equal(response.status, 200)
      assert.deepEqual(await response.json(), { owner: true, authBypass: true })
      break
    } catch (err) { if (i === 179 || err instanceof assert.AssertionError) throw err }
    await delay(100)
  }
  db = new DatabaseSync(dbPath)
  const setup = async () => {
    const next = Date.now() + 60 * 60 * 1000
    const insert = db.prepare('INSERT INTO InkrailR2Deletion(target,path,next) VALUES (?,?,?)')
    const add = (path, order = 0) => {
      stored.add(path)
      insert.run(target, path, next + order * 1800000)
    }
    const title = (slug, name, author, media, source = 'fixture') => {
      db.prepare('INSERT INTO Novel(id,slug,sourceSite,sourceNovelId,sourceUrl,indexUrl,titleOriginal,author,mediaType,updatedAt) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .run(slug, slug, source, slug, 'https://example.test', 'https://example.test', name, author, media, Date.now())
      return 'library/' + slug + '--' + source + '-' + hash(slug).slice(0,20) + '/'
    }
    const gallery = title('train', 'Night Train to the Sea', 'Jun Mori', 'MANGA')
    const series = title('atlas', 'The Paper Atlas', 'Lina Hart', 'MANGA', 'tachi-fixture')
    const novel = title('ferry', 'The Lantern Keeper', 'River Song', 'NOVEL')
    for (let n = 1; n <= 75; n++) add(gallery + 'pages/' + String(n).padStart(6,'0') + '.jpg')
    const chapters = ['Episode 7 · The map', 'Episode 8 · Northbound'].map((titleOriginal,i) =>
      ({ sourceChapterId: String(i + 7), titleOriginal, sourcePageIds: [] }))
    await mkdir(join(dir, series), { recursive: true })
    await writeFile(join(dir, series, 'manga-chapters.json'), JSON.stringify({ deferredChapters: true, pages: [], mangaChapters: chapters }))
    for (const [i, sourcePageId] of ['c7.p2','c8.p1','c7.p1'].entries()) {
      db.prepare('INSERT INTO MangaPage(id,novelId,sourcePageId,sourceUrl,position,updatedAt) VALUES (?,?,?,?,?,?)')
        .run('p' + i, 'atlas', sourcePageId, 'https://example.test', i + 1, Date.now())
      add(series + 'pages/00000' + (i + 1) + '.jpg', 1)
    }
    for (const i of [1,2]) add(novel + 'chapters/00000' + i + '--' + hash('chapter' + i).slice(0,20) + '/source.md', 2)
    add('archives/field-recordings.mp3', 3)
    add('archives/island-film.webm', 4)
    add('archives/collected-sketches.zip', 5)
    for (let i = 1; i <= 20; i++) add('archives/print-' + i + '.jpg', 5 + i)
    save()
    return {
      gallery, series, novel,
      missing: path => insert.run(target, path, next),
      lose: path => { stored.delete(path); save() },
      restore: path => { stored.add(path); save() },
      postpone: path => db.prepare('UPDATE InkrailR2Deletion SET next=next+1000 WHERE target=? AND path=?').run(target,path),
      remove: path => db.prepare('DELETE FROM InkrailR2Deletion WHERE target=? AND path=?').run(target,path)
    }
  }
  return { origin, password: env.OWNER_PASSWORD, setup, endpoint }
}
