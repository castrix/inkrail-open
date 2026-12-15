// Private, disconnected test double for the synthetic host. Never intercept the
// normal Inkrail process. Only the reserved synthetic account is recognized.
import { readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { basename, resolve } from 'node:path'
import { existsSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
const host = '0'.repeat(32) + '.r2.cloudflarestorage.com'
const { DATA_DIR: root, INKRAIL_DEMO_HOST: check } = process.env
if (!root || check !== root || !/[/\\]demo-[a-zA-Z0-9]{6}$/.test(root)) throw new Error('Missing demo directory')
// Only the test process uses Node as a local, disconnected CLI. It cannot
// load or update a personal Baidu profile or contact a real transfer endpoint.
if (process.env.INKRAIL_DEMO_BAIDU === '1') {
  const cmd = basename(process.argv[1] || '')
  const confirmed = resolve(root,'confirmed')
  if (cmd === 'who') {
    console.log(existsSync(confirmed) ? 'uid: 7000001' : 'uid: 0')
    process.exit(0)
  }
  if (cmd === 'qrlogin') {
    const { encode } = await import('uqr')
    const { size,data } = encode('Inkrail demo only. This code cannot sign in.',{border:4,minVersion:5})
    for (let y = 0; y < size; y += 2) {
      let line = ''
      for (let x = 0; x < size; x++) line += data[y][x] ? (data[y+1]?.[x] ? ' ' : '▄') : (data[y+1]?.[x] ? '▀' : '█')
      console.log(line)
    }
    for (let i=0;i<500 && !existsSync(confirmed);i++) await wait(100)
    console.log('sample-private-output')
    process.exit(existsSync(confirmed) ? 0 : 1)
  }
  if (cmd === 'locate') {
    const remote = process.argv[2]
    if (!existsSync(confirmed) || !remote.startsWith('/inkrail-open/')) process.exit(1)
    const path = remote.slice('/inkrail-open/'.length)
    const objects = JSON.parse(await readFile(resolve(root,'objects.json'),'utf8'))
    if (!Object.hasOwn(objects,path)) console.log('代码: 31066')
    else console.log('https://demo.baidupcs.com/inkrail/'+path+'?sample=1')
    process.exit(0)
  }
  if (cmd === 'ls') {
    console.log('empty')
    process.exit(0)
  }
  if (cmd === 'upload' || cmd === 'mkdir') process.exit(1)
}
const fetchHttp = globalThis.fetch
globalThis.fetch = async function (input, options) {
  const url = new URL(input.url || input)
  if (url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]') return fetchHttp(input,options)
  if (url.hostname !== host && !(process.env.INKRAIL_DEMO_BAIDU === '1' && url.hostname === 'demo.baidupcs.com')) throw new Error('Outside demo')
  const method = options?.method || input.method || 'GET'
  if (!['GET','HEAD','PUT'].includes(method)) return new Response(null, {status:403})
  const fixture = JSON.parse(await readFile(resolve(root,'objects.json'),'utf8'))
  if (url.searchParams.has('list-type')) return new Response('<ListBucketResult><KeyCount>' + (fixture.legacy ? 1 : 0) + '</KeyCount></ListBucketResult>')
  const name = decodeURIComponent(url.pathname.split('/inkrail/')[1] || '')
  if (method === 'PUT') {
    if (!['backup/library-v1.json.gz','library/lantern/cover.png'].includes(name)) return new Response(null, {status:403})
    const digest = bytes => '"' + createHash('md5').update(bytes).digest('hex') + '"'
    if (name.startsWith('backup/')) {
      if (Object.hasOwn(fixture,name) ? input.headers.get('if-match') !== digest(Buffer.from(fixture[name],'base64'))
        : input.headers.get('if-none-match') !== '*') return new Response(null,{status:412})
    }
    const bytes = Buffer.from(await input.arrayBuffer())
    fixture[name] = bytes.toString('base64')
    await writeFile(resolve(root,'objects.json'),JSON.stringify(fixture))
    return new Response(null, {status:200,headers:{etag:digest(bytes)}})
  }
  if (!Object.hasOwn(fixture,name)) return new Response(null,{status:404})
  const data = Buffer.from(fixture[name],'base64')
  if (!name.startsWith('backup/')) await wait(1800)
  return new Response(method === 'HEAD' ? null : data,{headers:{etag:'"' + createHash('md5').update(data).digest('hex') + '"','Content-Length':String(data.length)}})
}
