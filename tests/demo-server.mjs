// Never point release screenshots or browser tests at a user's server or library.
import { createServer } from 'node:net'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'

export async function withDemoServer(run, { unlocked = true } = {}) {
  const data = await mkdtemp(join(tmpdir(), 'inkrail-demo-'))
  let child
  let logs = ''
  try {
    const file = join(data, 'demo.db')
    await writeFile(file, '')
    const password = randomBytes(32).toString('hex')
    const env = {
      ...process.env, DATA_DIR: data, DATABASE_URL: 'file:' + file.replaceAll('\\','/'),
      HOST:'127.0.0.1', NITRO_HOST:'127.0.0.1', TAILSCALE_IP:'', SCRAPER_DNS_ENABLED:'false',
      OWNER_PASSWORD: password, OWNER_SESSION_SECRET: randomBytes(40).toString('hex'),
      AUTH_BYPASS: String(unlocked), NUXT_AUTH_BYPASS: String(unlocked), INKRAIL_DISABLE_BACKGROUND_JOBS:'true',
      INKRAIL_DOWNLOAD_WORKERS_ONLY:'false', INKRAIL_ENABLE_TRANSLATION:'false', INKRAIL_APPS_FILE:''
    }
    execFileSync(process.execPath, ['node_modules/prisma/build/index.js','db','push','--skip-generate'], { windowsHide:true, env })
    const socket = createServer()
    socket.listen(0, '127.0.0.1')
    await once(socket, 'listening')
    const port = socket.address().port
    socket.close()
    await once(socket, 'close')
    child = spawn(process.execPath, ['.output/server/index.mjs'], {
      env:{ ...env, PORT:String(port), NITRO_PORT:String(port) }, stdio:['ignore','pipe','pipe'], windowsHide:true
    })
    const log = part => { logs = (logs + part).slice(-2000) }
    child.stdout.on('data', log)
    child.stderr.on('data', log)
    const origin = 'http://127.0.0.1:' + port
    for (let n=0; n<160 && child.exitCode === null; n++) {
      if (logs.includes('Listening on') && (await fetch(origin+'/login').catch(() => null))?.ok) {
        return await run({ origin, password, port })
      }
      await delay(175)
    }
    throw new Error('Build Inkrail before running browser checks. ' + logs)
  } finally {
    if (child && child.exitCode == null && !child.signalCode) {
      const ended = once(child,'exit')
      child.kill()
      await ended
    }
    await rm(data,{recursive:true,force:true,maxRetries:8,retryDelay:150})
  }
}
