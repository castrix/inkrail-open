import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { delimiter, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const project = fileURLToPath(new URL('../', import.meta.url))
const src = resolve(project, 'scripts/tachiyomi')
const target = resolve(project, '.runtime/inkrail-extensions')
const manifest = JSON.parse(await readFile(resolve(src, 'dependencies.json'), 'utf8'))
const options = { cwd: project, windowsHide: true, stdio: 'inherit' }
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const execute = (cmd,args) => execFileSync(cmd, args, options)
try {
  execFileSync('javac', ['-version'], { windowsHide:true, stdio:'pipe' })
} catch { throw new Error('Install a JDK (17 or newer) and make java and javac available on PATH.') }

async function dependency({ artifact, scope, sha256 }) {
  const [group,name,version] = artifact.split(':')
  const filename = name + '-' + version + '.jar'
  const root = resolve(target,scope)
  const dest = resolve(root,filename)
  await mkdir(root,{ recursive:true })
  if (await readFile(dest).then(b => digest(b) === sha256, () => false)) return dest
  const origin = group === 'com.android.tools.build' ? 'https://dl.google.com/dl/android/maven2/' : 'https://repo.maven.apache.org/maven2/'
  const url = origin + [group.replaceAll('.','/'),name,version,filename].join('/')
  const response = await fetch(url,{ signal:AbortSignal.timeout(300000) })
  if (!response.ok) throw Error('Unable to fetch ' + artifact + ' (HTTP ' + response.status + ')')
  const bytes = Buffer.from(await response.arrayBuffer())
  if (digest(bytes) !== sha256) throw Error('Checksum mismatch for ' + artifact)
  const temp = dest + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temp, bytes, { flag:'wx' })
    await rename(temp, dest)
  } finally { await rm(temp, { force:true }) }
  return dest
}

console.log('Preparing the Inkrail extension adapter…')
const queue = [...manifest]
const files = new Map()
async function worker() {
  while (queue.length) {
    const entry = queue.shift()
    files.set(entry.artifact, await dependency(entry))
  }
}
await Promise.all([worker(), worker(), worker(), worker()])
const classpath = (...scopes) => manifest.filter(x => scopes.includes(x.scope)).map(x => files.get(x.artifact)).join(delimiter)
const kotlin = (await readdir(resolve(src,'src'))).filter(name => name.endsWith('.kt')).map(name => resolve(src,'src',name))
execute('javac', ['--release','17','-proc:none','-encoding','UTF-8','-cp',classpath('tools'),'-d',resolve(target,'verifier'),
  resolve(src,'PackageTool.java'),resolve(src,'DexTypes.java')])
execute('java',['-Xmx650m','-XX:ActiveProcessorCount=3','-Dfile.encoding=UTF-8','-cp',classpath('lib','compiler'),
  'org.jetbrains.kotlin.cli.jvm.K2JVMCompiler','-no-stdlib','-no-reflect','-jvm-target','17',
  '-cp',classpath('lib'),'-d',resolve(target,'classes'),...kotlin])
await writeFile(resolve(target,'ready.json'), JSON.stringify({ version:1, dependencies:digest(JSON.stringify(manifest)) }))
console.log('Inkrail extension adapter ready. Manage repositories and install sources from Browse.')
