// Recover origin labels on old installations from a signed local index. No package is installed or enabled.
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fingerprint, signedIndex } from '../../extensions/runtime.mjs'

const root = resolve(process.env.DATA_DIR || 'data')
const envelope = JSON.parse(await readFile(process.argv[2], 'utf8'))
const index = signedIndex(envelope, fingerprint(envelope.publicKey))
const registry = JSON.parse(await readFile(resolve(root, 'extensions/registry.json'), 'utf8'))
const matches = Object.values(registry.installed).filter(item => item.publisher === index.fingerprint &&
  index.packages.some(release => release.manifest.id === item.manifest.id))
if (!matches.length) throw new Error('This publisher does not match any installed extensions.')
const folder = resolve(root, 'settings/source-origins')
await mkdir(folder, { recursive: true })
await writeFile(resolve(folder, index.fingerprint + '.json'), JSON.stringify({ name: index.name }), { flag: 'wx' })
console.log('Identified', index.name, 'for', matches.length, 'installed sources.')
