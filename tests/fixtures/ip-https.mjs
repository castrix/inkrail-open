// Node preload for tests/ip-https.mjs only. No real Serve commands.
import child from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
import { promisify } from 'node:util'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const directory = process.env.DATA_DIR
const cli = join(directory, 'test-only-tailscale.exe')
assert.equal(process.env.TAILSCALE_EXE, cli)
const http = Number(process.env.NITRO_PORT)
const forward = (http + 1).toString()
const flag = join(directory, 'private-tcp')
const original = child.execFile
const fallback = promisify(original)
function substitute(...args) {
  assert.notEqual(args[0], cli)
  return original(...args)
}
substitute[promisify.custom] = async (file, args, ...rest) => {
  if (file !== cli) return fallback(file, args, ...rest)
  const options = args.join(' ')
  if (options === 'status --json --peers=false') return {
    stdout: JSON.stringify({ BackendState: 'Running', Self: { TailscaleIPs: ['100.64.33.7'] } })
  }
  if (options === 'serve status --json') return {
    stdout: JSON.stringify({ TCP: {
      [http]: { TCPForward: '127.0.0.1:' + http },
      [forward]: existsSync(flag) ? { TCPForward: '127.0.0.1:' + forward } : undefined
    } })
  }
  assert.equal(options, 'serve --bg --tcp=' + forward + ' tcp://127.0.0.1:' + forward)
  writeFileSync(flag, 'private', { flag: 'wx' })
  return { stdout: '' }
}
child.execFile = substitute
syncBuiltinESMExports()
