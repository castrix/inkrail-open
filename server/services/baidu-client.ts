import { spawn } from 'node:child_process'
import { posix, resolve } from 'node:path'
import { stat } from 'node:fs/promises'
import { baiduTransport, BaiduError } from './baidu-transport'

function run(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.env.BAIDUPCS_GO || 'BaiduPCS-Go', args, {
      windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']
    })
    let tail = ''
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8').on('data', chunk => { tail = (tail + chunk).slice(-65536) })
    }
    child.once('error', () => reject(new Error('Could not start BaiduPCS-Go. Check BAIDUPCS_GO.')))
    child.once('close', code => {
      if (code === 0) resolve(tail)
      else reject(Object.assign(new Error(`BaiduPCS-Go ${args[0]} failed (exit ${code}).`), { completedPaths:
        Array.from(tail.matchAll(/(?:上传文件成功|秒传成功), 保存到网盘路径: ([^\r\n]+)/g), match => match[1]) }))
    })
  })
}

// Only use URLs actually issued by Baidu. Never rewrite a signed query, expose
// login credentials, or construct alternative hosts from a URL template.
export function baiduLinks(raw: string[]) {
  const hosts = new Map<string, string>()
  for (const candidate of raw) {
    if (typeof candidate !== 'string' || candidate.length > 16384) continue
    let url: URL
    try { url = new URL(candidate) } catch { continue }
    if (!/^https?:$/.test(url.protocol) || !/^[a-z0-9-]+\.baidupcs\.com$/.test(url.hostname) || url.username || url.password || url.port || url.hash) continue
    if (Array.from(url.searchParams.keys()).some(key => /^(?:access_token|bduss|stoken|ptoken|cookie|authorization|refresh_token)$/i.test(key))) continue
    url.protocol = 'https:'
    if (!hosts.has(url.hostname)) hosts.set(url.hostname, url.href)
    if (hosts.size === 6) break
  }
  const found = [...hosts.values()]
  if (!found.length) throw new BaiduError('links')
  return found
}

let checking: Promise<string> | undefined
async function cliAccount() {
  if (checking) return checking
  checking = (async () => {
    const uid = (await run(['who'])).match(/uid:\s*(\d+)/i)?.[1]
    if (!uid || uid === '0') throw new BaiduError('login')
    return uid
  })()
  try { return await checking } finally { checking = undefined }
}

// Keep a bounded set of recently confirmed directories. The component below
// coalesces overlapping mkdir calls when a whole gallery opens at once.
const folders = new Map<string, { until: number, ready: Promise<void> }>()
export function baiduClient() {
  let transport = baiduTransport()
  let identity: Promise<string> | undefined
  async function account(): Promise<string> {
    if (!identity) identity = (async () => {
      if (transport) {
        try {
          const uid = (await transport.call({ op: 'account' })).account
          if (!uid || !/^[1-9]\d*$/.test(uid)) throw new BaiduError('login')
          return uid
        } catch (error) {
          // Keep compatibility with older installations and user-configured
          // proxies. Never try a second account after an authentication error.
          if (!(error instanceof BaiduError) || !['legacy', 'unavailable'].includes(error.kind)) throw error
          transport = undefined
        }
      }
      return cliAccount()
    })()
    return identity
  }

  async function mkdir(path: string): Promise<void> {
    const uid = await account()
    const key = JSON.stringify([uid, path])
    const exists = folders.get(key)
    if (exists && exists.until > Date.now()) return exists.ready
    const ready = (async () => {
      if (posix.dirname(path) !== '/') await mkdir(posix.dirname(path))
      if (transport) {
        await transport.call({ op: 'mkdir', account: uid, remote: path })
        return
      }
      const output = await run(['mkdir', path])
      if (!output.includes('创建目录成功:') && !/代码:\s*31061\b/.test(output)) throw new Error('Could not create Netdisk directory.')
    })()
    folders.set(key, { until: Date.now() + 10 * 60_000, ready })
    if (folders.size > 4096) folders.delete(folders.keys().next().value!)
    try { await ready } catch (cause) { folders.delete(key); throw cause }
  }

  async function hasDownloads() {
    const uid = await account()
    if (await cliAccount() !== uid) throw new BaiduError('account')
    const listing = await run(['ls', '/inkrail-open'])
    if (/代码:\s*(?:31066|-9)\b/.test(listing)) return false
    if (/代码:\s*-?\d+/.test(listing) || !listing.trim()) throw new BaiduError('network')
    return /(?:^|\s)(?:library|torrents|archives)\/(?:$|\s)/im.test(listing)
  }

  async function directLinks(remote: string) {
    const uid = await account()
    if (transport) {
      const result = await transport.call({ op: 'links', account: uid, remote })
      return baiduLinks(result.links || [])
    }
    const output = await run(['locate', remote])
    if (/代码:\s*31066\b/.test(output)) throw new BaiduError('remote:31066')
    return baiduLinks(output.match(/https?:\/\/[^\s]+/g) || [])
  }

  async function range(remote: string, offset: number, length: number) {
    const uid = await account()
    if (!transport) throw new BaiduError('legacy')
    const reply = await transport.call({ op: 'range', account: uid, remote, offset, length }, 45000)
    const data = Buffer.from(reply.data || '', 'base64')
    const size = Number(reply.size)
    if (data.length !== length || !Number.isSafeInteger(size) || size < offset + length) throw new BaiduError('integrity')
    return { data, size }
  }

  async function upload(local: string, remote: string) {
    const uid = await account()
    const parent = posix.dirname(remote)
    if (transport) {
      const size = (await stat(local)).size
      const send = () => transport!.call({ op: 'upload', local: resolve(local), remote, account: uid }, 210_000 + Math.ceil(size / 65536) * 1000)
      try {
        await send()
        return
      } catch (error) {
        if (!(error instanceof BaiduError)) throw error
        // Concurrent chapter and translation uploads can race to create the
        // same directory. Re-establish the parent, then require a real upload
        // receipt on retry. A 31061 alone does not confirm the file exists.
        if (['remote:31061', 'remote:31066', 'remote:-9'].includes(error.kind)) {
          folders.delete(JSON.stringify([uid, parent]))
          await mkdir(parent)
          await send()
          return
        }
        if (error.kind !== 'legacy' || await cliAccount() !== uid) throw error
      }
    }
    await mkdir(parent)
    await run(['upload', '--norapid', '--policy', 'overwrite', local, parent])
  }

  async function uploadGroup(local: string[], parent: string) {
    await mkdir(parent)
    await run(['upload', '--norapid', '--policy', 'overwrite', '-l', '8', ...local, parent])
  }

  return {
    account, directLinks, hasDownloads, mkdir, upload, range,
    async directLink(remote: string) { return (await directLinks(remote))[0]! },
    // The shared helper caps actual network requests across files and parts.
    get uploadConcurrency(): number { return transport ? 8 : 1 },
    get uploadGroup() { return transport ? undefined : uploadGroup }
  }
}
