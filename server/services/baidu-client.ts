import { spawn } from 'node:child_process'
import { posix } from 'node:path'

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

export function baiduClient() {
  const directories = new Set<string>()
  async function mkdir(path: string) {
    if (directories.has(path)) return
    if (posix.dirname(path) !== '/') await mkdir(posix.dirname(path))
    const output = await run(['mkdir', path])
    if (!output.includes('创建目录成功:') && !/代码:\s*31061\b/.test(output)) {
      throw new Error(`Could not create Netdisk directory ${path}.`)
    }
    directories.add(path)
  }
  return {
    async account() {
      const uid = (await run(['who'])).match(/uid:\s*(\d+)/i)?.[1]
      if (!uid || uid === '0') throw new Error('Sign in to BaiduPCS-Go as the user running Inkrail.')
      return uid
    },
    async directLink(remote: string) {
      const output = await run(['locate', remote])
      for (const raw of output.match(/https?:\/\/[^\s]+/g) || []) {
        const url = new URL(raw)
        if (!url.hostname.endsWith('.baidupcs.com') || url.username || url.password || url.port) continue
        if (Array.from(url.searchParams.keys()).some(key => /^(access_token|bduss|stoken|cookie)$/i.test(key))) continue
        url.protocol = 'https:'
        return url.href
      }
      throw new Error('Baidu did not issue a direct file link.')
    },
    mkdir,
    async uploadGroup(local: string[], parent: string) {
      await mkdir(parent)
      await run(['upload', '--norapid', '--policy', 'overwrite', '-l', '8', ...local, parent])
    },
    async upload(local: string, remote: string) {
      const parent = posix.dirname(remote)
      await mkdir(parent)
      await run(['upload', '--norapid', '--policy', 'overwrite', local, parent])
    }
  }
}
