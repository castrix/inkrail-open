// A loopback HTTP/1.1 origin keeps the browser's real per-host connection limit.
// No intercepted requests, external sources, saved titles, or cloud account.
import { createServer, request } from 'node:http'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'

const app = 'http://127.0.0.1:' + (process.env.INKRAIL_TEST_PORT || 4024)
const image = await readFile('public/dusk-rail.webp')
const size = 442
const pages = Array.from({length:size}, (_,i) => ({
  id:'file'+(i+1), position:i+1, sourcePageId:String(i+1), downloadStatus:'COMPLETED', updatedAt:new Date(0).toISOString()
}))

export async function fixture() {
  const started = [], inflight = new Set()
  const state = { book:null, hold:false, holdFirst:false, unsupported:false, batches:[], peak:0, site:'ehentai', cloud:false, broken:new Set() }
  const server = createServer((req, res) => {
    const {pathname,searchParams} = new URL(req.url, app)
    const send = json => res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(json))
    const picture = () => res.writeHead(200,{'Content-Type':'image/webp','Cache-Control':'private, max-age=600'}).end(image)
    const page = pathname.match(/^\/api\/manga\/stream\/[^/]+\/sample\/(\d+)$/)?.[1]
      || pathname.match(/^\/api\/manga\/pages\/file(\d+)\/image$/)?.[1]
      || pathname.match(/^\/api\/archives\/page\/file(\d+)\/member$/)?.[1]
    if (pathname === '/api/manga/previews/ehentai/sample') {
      const positions = searchParams.get('pages').split(',').map(Number)
      state.batches.push(positions)
      if (state.unsupported) return res.writeHead(204).end()
      started.push(...positions)
      res.writeHead(200,{'Content-Type':'application/octet-stream','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'})
      const frame = index => {
        const header = Buffer.alloc(5)
        const data = state.broken.has(positions[index]) ? null : image
        header[0] = index
        header.writeUInt32BE(data?.byteLength || 0, 1)
        res.write(header)
        if (data) res.write(data)
      }
      const remaining = positions.map((_,i) => i).reverse()
      if (state.holdFirst) {
        for (const i of remaining.splice(0, remaining.length-1)) frame(i)
      }
      const finish = () => {
        for (const i of remaining) frame(i)
        res.end()
      }
      inflight.add(finish)
      state.peak = Math.max(state.peak, inflight.size)
      res.on('close', () => inflight.delete(finish))
      if (!state.hold && !state.holdFirst) finish()
      return
    }
    if (pathname.startsWith('/api/manga/previews/')) return res.writeHead(204).end()
    if (page || pathname.startsWith('/api/manga/stream/') || /^\/api\/manga\/pages\/pg\d+\/image$/.test(pathname)) {
      if (page) started.push(Number(page))
      if (state.broken.has(Number(page))) return res.writeHead(503).end()
      const finish = () => searchParams.get('transfer') || pathname.endsWith('/member') ? send({}) : picture()
      inflight.add(finish)
      state.peak = Math.max(state.peak, inflight.size)
      res.on('close', () => inflight.delete(finish))
      if (!state.hold) finish()
      return
    }
    if (pathname.startsWith('/api/')) {
      if (pathname.includes('/books/') || pathname === '/api/manga/sample' || pathname === '/api/manga/illustrations') return send(state.book || {
        id:'sample', slug:'sample', sourceSite:state.site, sourceNovelId:'sample', mediaType:'MANGA',
        sourceName:'Gallery', titleOriginal:'A book of illustrations for a long reading list',
        author:'Example', tags:['adventure','fantasy','illustration'], sourceLanguage:'en', contentRating:'SAFE',
        pages, mangaPages:pages, mangaChapters:[], libraryEntries:[{library:{id:'s',name:'Fiction'}}],
        cdn:state.cloud, provider:'r2'
      })
      if (pathname.endsWith('/preference')) return send({remembered:true,libraryId:'s',name:'Fiction'})
      if (pathname === '/api/libraries') return send([{id:'s',name:'Fiction'}])
      if (pathname.endsWith('/worker-count')) return send(0)
      return send({})
    }
    const proxy = request(app+req.url, {headers:{accept:req.headers.accept||'*/*'}}, response => {
      res.writeHead(response.statusCode, response.headers)
      response.pipe(res)
    })
    proxy.once('error',()=>res.destroy())
    proxy.end()
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  function release() {
    state.hold = false
    for (const finish of [...inflight]) finish()
  }
  return {origin:'http://127.0.0.1:'+server.address().port,state,started,inflight,release,
    close(){release();server.closeAllConnections();server.close()}}
}
