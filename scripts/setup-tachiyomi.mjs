import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { access, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { prepareJava } from './tachiyomi/prepare-java.mjs'
import { javaTool } from './tachiyomi/java.mjs'
import { delimiter, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const project = fileURLToPath(new URL('../', import.meta.url))
const src = resolve(project, 'scripts/tachiyomi')
const target = resolve(project, '.runtime/inkrail-extensions')
const manifest = JSON.parse(await readFile(resolve(src, 'dependencies.json'), 'utf8'))
const options = { cwd: project, windowsHide: true, stdio: 'inherit' }
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
console.log('Setting up Tachiyomi extension support...')
const provider = await prepareJava(target)
const execute = (cmd,args) => execFileSync(javaTool(target, provider, cmd), args, options)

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

console.log('Checking Tachiyomi dependencies...')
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
const kotlin = (await readdir(resolve(src,'src'))).filter(name => name.endsWith('.kt')).sort().map(name => resolve(src,'src',name))
const sources = [resolve(src,'PackageTool.java'), resolve(src,'DexTypes.java'), ...kotlin]
const build = digest(JSON.stringify(await Promise.all(sources.map(async file => digest(await readFile(file))))))
const dependencies = digest(JSON.stringify(manifest))
const receipt = resolve(target,'ready.json')
const last = await readFile(receipt,'utf8').then(JSON.parse).catch(() => null)
const compiled = () => Promise.all(['verifier/PackageTool.class','verifier/DexTypes.class','classes/inkrail/InkrailKt.class']
  .map(file => access(resolve(target,file)))).then(() => true, () => false)
if (last?.version !== 1 || last.dependencies !== dependencies || last.build !== build || !await compiled()) {
  await rm(receipt, { force:true })
  console.log('Compiling the Tachiyomi adapter...')
  execute('javac', ['--release','17','-proc:none','-encoding','UTF-8','-cp',classpath('tools'),'-d',resolve(target,'verifier'),
    resolve(src,'PackageTool.java'),resolve(src,'DexTypes.java')])
  execute('java',['-Xmx650m','-XX:ActiveProcessorCount=3','-Dfile.encoding=UTF-8','-cp',classpath('lib','compiler'),
    'org.jetbrains.kotlin.cli.jvm.K2JVMCompiler','-no-stdlib','-no-reflect','-jvm-target','17',
    '-cp',classpath('lib'),'-d',resolve(target,'classes'),...kotlin])
  if (!await compiled()) throw Error('Tachiyomi adapter compilation did not finish. Retry setup.')
}
await writeFile(receipt, JSON.stringify({ version:1, dependencies, build, provider }))
console.log('Tachiyomi support is ready. Add a trusted repository in Browse > Extensions.')
