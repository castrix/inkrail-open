// Assemble one portable archive from the committed source, the compiled tray and the Nuxt runtime.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, realpath, stat, writeFile } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import { ZipWriter, ZipReader, Uint8ArrayReader, Uint8ArrayWriter } from '@zip.js/zip.js'

if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Build the Windows x64 bundle on Windows x64.')
const version = 'v' + JSON.parse(await readFile('package.json','utf8')).version
if (!/^v\d+\.\d+\.\d+$/.test(version)) throw new Error('Use a numeric release version.')
if (process.env.GITHUB_REF_TYPE === 'tag' && process.env.GITHUB_REF_NAME !== version) throw new Error('Tag and package versions differ.')
const name = 'InkrailOpen-' + version + '-windows-x64'
const git = (...args) => execFileSync('git', args, { windowsHide:true, maxBuffer:128 * 1024 * 1024 })
if (git('status','--porcelain','--untracked-files=all').length) throw new Error('Use a clean checkout for release packaging.')
await import('./check-public.mjs')

const bytes = new Uint8ArrayWriter()
const zip = new ZipWriter(bytes, { useWebWorkers:false, extendedTimestamp:false, dataDescriptor:false })
const seen = new Set()
const digest = data => createHash('sha256').update(data).digest('hex')
const configs = ['OWNER_PASSWORD','OWNER_SESSION_SECRET','MANGADEX_CLIENT_SECRET','MANGADEX_PASSWORD']
const privateValues = configs.map(k => process.env[k]).filter(v=>v && v.length >= 12)
const root = resolve('.')
const builtPaths = [root.replaceAll('\\','/'), root, JSON.stringify(root).slice(1,-1)]

async function add(relative, data) {
  if (relative.startsWith('/') || relative.includes('\\') || relative.split('/').includes('..') || seen.has(relative)) {
    throw new Error('Invalid archive path ' + relative)
  }
  if (relative.startsWith('.output/') && !relative.startsWith('.output/server/') && !relative.startsWith('.output/public/')) return
  if (relative.endsWith('/.prisma/client/index.js')) {
    // Prisma records the checkout location in two generator fields. Neither is runtime configuration.
    let body = data.toString('utf8')
    for (const prefix of builtPaths) {
      body = body.replaceAll(prefix, '.')
    }
    data = Buffer.from(body)
  }
  if (/\.(m?js|cjs|ts|json|vue|html|css|prisma|ps1|py|cmd|cs|md|yaml|yml|example)$/i.test(relative)) {
    const body = data.toString('utf8')
    if (builtPaths.some(p=>body.includes(p)) || /[a-z]:[\\/]+Users[\\/]+(?!Public\b|<)[^\\/\s]+/i.test(body) ||
        /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(body) || privateValues.some(value=>body.includes(value))) {
      throw new Error('Review private build metadata in ' + relative)
    }
  }
  seen.add(relative)
  await zip.add(name+'/'+relative, new Uint8ArrayReader(data), { level: /\.(webp|png|ico)$/.test(relative) ? 0 : 6 })
}

const archive = new ZipReader(new Uint8ArrayReader(git('archive','--format=zip','HEAD')), { useWebWorkers:false })
try {
  for (const entry of await archive.getEntries()) {
    if (!entry.directory) await add(entry.filename,Buffer.from(await entry.getData(new Uint8ArrayWriter(),{checkSignature:true})))
  }
} finally { await archive.close() }

// Nitro links multiple versions of the same dependency to its own .nitro store.
// Windows Explorer cannot reliably recreate directory junctions when unzipping.
const store = resolve('.output/server/node_modules/.nitro') + sep
async function runtime(dir, ancestors = new Set()) {
  const real = await realpath(dir)
  if (ancestors.has(real)) throw new Error('Circular runtime link ' + dir)
  const next = new Set(ancestors).add(real)
  for (const item of await readdir(dir,{withFileTypes:true})) {
    const path = dir + '/' + item.name
    if (item.isSymbolicLink()) {
      if (!path.startsWith('.output/server/node_modules/') ||
          !(await realpath(path)).startsWith(store) || !(await stat(path)).isDirectory()) {
        throw new Error('Unexpected runtime link ' + path)
      }
      await runtime(path, next)
    } else if (item.isDirectory()) await runtime(path, next)
    else if (item.isFile() && !path.endsWith('.map')) await add(path, await readFile(path))
    else if (!item.isFile()) throw new Error('Unexpected runtime entry ' + path)
  }
}
await runtime('.output/server')
await runtime('.output/public')
await add('InkrailOpen.exe',await readFile('InkrailOpen.exe'))

for (const path of ['.env.example','package-lock.json','scripts/setup.mjs','scripts/start.mjs','.output/server/index.mjs',
  'scripts/setup-tachiyomi.mjs','scripts/tachiyomi/prepare-java.mjs','scripts/tachiyomi/java.mjs','scripts/tachiyomi/dependencies.json',
  '.output/server/node_modules/.prisma/client/index.js','public/icon.svg','docs/README.md','InkrailOpen.exe']) {
  if (!seen.has(path)) throw new Error('Missing ' + path)
}
for (const file of await readdir('public/docs-media')) {
  const path = 'public/docs-media/' + file
  if (!seen.has(path) || !seen.has('.output/'+path) || digest(await readFile(path)) !== digest(await readFile('.output/'+path))) {
    throw new Error('Rebuild after changing documentation images.')
  }
}
const data = await zip.close()
const file = name + '.zip'
await mkdir('work/release',{recursive:true})
await writeFile('work/release/'+file,data)
await writeFile('work/release/'+file+'.sha256',digest(data)+'  '+file+'\n')
console.log('Packaged '+seen.size+' files as work/release/'+file)
