import { createServer } from 'node:net'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import { execFileSync, spawn } from 'node:child_process'
import { mkdir, writeFile, mkdtemp, copyFile, access, rm } from 'node:fs/promises'
import { resolve, join, sep } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { ExtensionManager, manifestSchema } from '../../extensions/runtime.mjs'
import ffmpeg from 'ffmpeg-static'

export async function launchReelServer(output, config = {}) {
  const entry = resolve(output, 'server/index.mjs')
  await access(entry)
  await mkdir('work', { recursive: true })
  const root = await mkdtemp(resolve('work', 'reel-test-'))
  const manager = new ExtensionManager(root)
  const socket = createServer().listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const port = String(socket.address().port)
  const resolver = createServer().listen(0, '127.0.0.1')
  await once(resolver, 'listening')
  const dnsPort = String(resolver.address().port)
  resolver.close()
  socket.close()
  const origin = 'http://127.0.0.1:' + port
  const env = {
    ...process.env, OWNER_PASSWORD:randomBytes(24).toString('hex'), OWNER_SESSION_SECRET:randomBytes(32).toString('hex'),
    HOST:'127.0.0.1', NITRO_HOST:'127.0.0.1', PORT:port, NITRO_PORT:port, SCRAPER_DNS_PORT:dnsPort, DATA_DIR:root,
    DATABASE_URL:'file:' + join(root,'test.db').replaceAll('\\','/'), INKRAIL_ENABLE_TRANSLATION:'false',
    INKRAIL_DISABLE_BACKGROUND_JOBS:'false', INKRAIL_DOWNLOAD_WORKERS_ONLY:'true'
  }
  let child
  const close = async () => {
    if (child && child.exitCode === null) {
      child.kill()
      await Promise.race([once(child,'exit'),delay(4000)])
    }
    if (root.startsWith(resolve('work') + sep + 'reel-test-')) await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:400})
  }
  try {
    await writeFile(join(root, 'test.db'), '', { flag:'wx' })
    execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'db', 'push', '--skip-generate'], {env, windowsHide:true,stdio:'pipe'})
    await mkdir(join(root,'settings'))
    await writeFile(join(root,'settings','workers.json'), JSON.stringify({ novel:0, manga:1, archive:0, torrent:0, translation:0, image:0, dynamic:['manga'] }))
    const registry = await manager.load()
    const id = 'reeldemo'
    const dir = join(manager.root, 'packages', id)
    await mkdir(dir,{recursive:true})
    const manifest = manifestSchema.parse({id,name:'Reel Studio',version:'1.0.0',protocol:1,entry:'index.mjs',mediaType:'REELS',contentRating:'ADULT',
      language:'en',sourceLanguage:'en',baseUrl:'https://reels.example.test',icon:'RS',capabilities:['reels','search']})
    registry.installed[id] = { manifest, directory:id, publisher:'6'.repeat(64),repositoryName:'Test',enabled:true,config }
    registry.owners[id] = registry.installed[id].publisher
    await copyFile('tests/fixtures/reel-source.mjs', join(dir,'index.mjs'))
    const generate = args => execFileSync(ffmpeg, ['-hide_banner','-loglevel','error', ...args], {cwd:dir,windowsHide:true,timeout:30000})
    generate(['-f','lavfi','-i','gradients=s=360x640:r=15:c0=0x173258:c1=0xe3976f:c2=0x50306d:n=3:speed=.05',
      '-f','lavfi','-i','anullsrc','-t','8','-c:v','libx264','-threads','1','-preset','ultrafast','-pix_fmt','yuv420p','-g','15',
      '-c:a','aac','-movflags','+faststart','test.mp4'])
    generate(['-i','test.mp4','-frames:v','1','poster.jpg'])
    for (const [filename, filter] of [['wide.mp4','transpose=clock'],['square.mp4','crop=360:360']]) {
      generate(['-i','test.mp4','-vf',filter,'-c:v','libx264','-threads','1','-preset','ultrafast',
        '-pix_fmt','yuv420p','-g','15','-c:a','copy','-movflags','+faststart',filename])
    }
    await manager.save(registry)
    child = spawn(process.execPath,[entry],{env,windowsHide:true,stdio:['ignore','inherit','inherit']})
    for (let i=0;i<100;i++) {
      if (child.exitCode !== null) throw Error('QA server exited early.')
      try {
        const result=await fetch(origin+'/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({password:env.OWNER_PASSWORD}),signal:AbortSignal.timeout(5000)})
        if (result.ok) {
          const headers={'content-type':'application/json',cookie:result.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')}
          return { root, origin, headers, env, close }
        }
      } catch {}
      await delay(250)
    }
    throw Error('QA startup timed out.')
  } catch(error) { await close(); throw error }
}
