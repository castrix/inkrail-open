import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { createInterface } from 'node:readline'
import { stripVTControlCharacters } from 'node:util'
import { baiduClient } from './baidu-client'

// The optional QR build writes the same OS-user profile that the transfer
// client reads. Only consider a host-configured binary or this verified release.
const windowsDigest = '5a19c7e8846b5b6cc88b72a9fb5222736344b9e04ef01fdfc2a7b868402caa5a'
async function helper(verify: boolean) {
  const explicit = process.env.BAIDUPCS_QR
  const base = process.env.LOCALAPPDATA
  const path = explicit || (process.platform === 'win32' && base
    ? join(base,'Programs','BaiduPCS-Go','baidupcs-qr-v1.3.2.exe') : '')
  if (!path || !isAbsolute(path)) return
  try {
    if (!(await stat(path)).isFile()) return
    if (!explicit && verify) {
      const hash = createHash('sha256')
      for await (const chunk of createReadStream(path)) hash.update(chunk)
      if (hash.digest('hex') !== windowsDigest) return
    }
    return path
  } catch { return }
}

export function qrPixels(rows: string[]) {
  const width = rows[0]?.length || 0
  if (width < 25 || width > 193 || rows.length !== Math.ceil(width / 2) ||
      rows.some(row => row.length !== width || !/^[█▀▄ ]+$/.test(row))) return
  // The terminal renderer paints two rows of white modules per character.
  // Keep its quiet zone and add a white margin before scaling.
  const size = width + 8
  const pixels = Buffer.alloc(size * size, 255)
  for (let y = 0; y < width; y++) {
    const line = rows[y >> 1]!
    for (let x = 0; x < width; x++) {
      if (line[x] === ' ' || line[x] === (y % 2 ? '▀' : '▄')) pixels[(y + 4) * size + x + 4] = 0
    }
  }
  return { size, pixels }
}

type State = 'pending' | 'scan' | 'connected' | 'expired' | 'failed'
type Session = {
  id: string, state: State, expires: number, image?: string,
  close: () => void, timeout?: ReturnType<typeof setTimeout>
}
type Reply = { state: State | 'available' | 'missing' | 'busy' | 'cancelled', id?: string, image?: string, remaining?: number }
let session: Session | undefined
let starting = false
const active = (s: Session) => s.state === 'pending' || s.state === 'scan'
const connected = async () => {
  try { return !!await baiduClient().account() } catch { return false }
}
function finish(s: Session, state: State) {
  if (s !== session || !active(s)) return
  s.state = state
  s.image = undefined
  clearTimeout(s.timeout)
  s.close()
  s.timeout = setTimeout(() => { if (session === s) session = undefined }, 30_000)
  s.timeout.unref()
}
function launch(exe: string): Session {
  const child = spawn(exe, ['qrlogin','--timeout','300'], {
    windowsHide: true, stdio: ['ignore','pipe','pipe'], timeout: 305_000
  })
  const rows: string[] = []
  const s: Session = {
    id: randomUUID(), state: 'pending', expires: Date.now() + 300_000,
    close() {
      rows.length = 0
      if (child.exitCode === null && !child.killed) child.kill()
    }
  }
  session = s
  s.timeout = setTimeout(() => finish(s,'expired'), 300_000)
  s.timeout.unref()
  let encoding = false
  const consume = (input: string) => {
    if (encoding || s.state !== 'pending' || s !== session) return
    const row = stripVTControlCharacters(input)
    if (!/^[█▀▄ ]{25,193}$/.test(row)) return
    if (rows.length && rows[0]!.length !== row.length) rows.length = 0
    rows.push(row)
    if (rows.length * 2 < row.length) return
    const frame = qrPixels(rows)
    rows.length = 0
    if (!frame) return
    encoding = true
    void import('sharp').then(async ({ default: sharp }) => {
      const png = await sharp(frame.pixels,{raw:{width:frame.size,height:frame.size,channels:1}})
        .resize(frame.size * 8,frame.size * 8,{kernel:'nearest'}).png().toBuffer()
      if (s === session && s.state === 'pending') {
        s.image = png.toString('base64')
        s.state = 'scan'
      }
    }).catch(() => finish(s,'failed'))
  }
  // The client can print sensitive information on success. Only recognize
  // the QR matrix. No terminal output, URLs, or profile data go to the UI.
  for (const input of [child.stdout,child.stderr]) {
    const stream = createInterface({ input, crlfDelay: Infinity })
    stream.on('line',consume)
    stream.on('error',() => finish(s,'failed'))
  }
  child.once('error', () => finish(s,'failed'))
  child.once('close', async () => {
    if (session !== s || !active(s)) return
    finish(s, await connected() ? 'connected' : Date.now() >= s.expires - 3000 ? 'expired' : 'failed')
  })
  return s
}

export async function baiduLogin(action: 'status'|'start'|'poll'|'cancel', id?: string, hasImage = false): Promise<Reply> {
  if (action === 'poll' || action === 'cancel') {
    const s = session
    if (!s || s.id !== id) return { state:'expired' }
    if (action === 'cancel') {
      finish(s,'expired')
      return { state:'cancelled' }
    }
    if (Date.now() >= s.expires) finish(s,'expired')
    return { state:s.state, remaining:Math.max(0,Math.ceil((s.expires - Date.now())/1000)),
      ...(!hasImage && s.image ? { image:s.image } : {}) }
  }
  if (starting || (session && active(session))) return { state:'busy' }
  starting = true
  try {
    if (await connected()) return { state:'connected' }
    const exe = await helper(action === 'start')
    if (!exe) return { state:'missing' }
    if (action === 'status') return { state:'available' }
    const s = launch(exe)
    return { state:'pending',id:s.id }
  } finally { starting = false }
}
