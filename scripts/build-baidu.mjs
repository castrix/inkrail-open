import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const source = resolve(root, 'tools', 'baidu-transfer')
const target = resolve(root, 'work', 'baidu-transfer')
const binary = resolve(target, process.platform === 'win32' ? 'inkrail-baidu.exe' : 'inkrail-baidu')
mkdirSync(target, { recursive: true })
const run = args => execFileSync('go', args, { cwd: source, stdio: 'inherit', windowsHide: true })
run(['mod', 'verify'])
run(['test', '-mod=readonly', './...'])
run(['build', '-mod=readonly', '-trimpath', '-buildvcs=false', '-o', binary, '.'])
console.log('Inkrail Baidu adapter is ready. Restart Inkrail to use it.')
