import { spawnSync, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, mkdtemp, rename, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { jdkVersion, javaTool } from './java.mjs'

// Eclipse Temurin release jdk-17.0.21.1+2. Verify the archive before extraction.
const checksums = {
  windows_x64: 'eafba0944f777abdc74d5aad16049c9b5a1275b6ce99e2939ba9f7f3e6f08c87',
  linux_x64: '0b0ac5eab6db6abaec68c9913bcddb31321e5da411c45073d520d9c125e6f7b4',
  linux_aarch64: '1d808f4b558e9de63d8ba3ead21ffc8b9de204894eff3c19d52c1480aa17cc58',
  'alpine-linux_x64': '4ac50955ad93051e45280c4edabae97c7c9ca4e1d2842c4e430e5b7d9960a570',
  mac_x64: '63a1469b52a8063a9f70e539f815093f3a33ef71e6f901b5f43545dbe4e72858',
  mac_aarch64: '2a88ccb044a8fb00957be93245da6357c11b55717511509d147cbcc5d93b2109'
}

export function hasJdk(root, provider) {
  if (provider === 'home' && !process.env.JAVA_HOME) return false
  return ['java', 'javac'].every(name => {
    const version = spawnSync(javaTool(root, provider, name), ['-version'], { encoding:'utf8', windowsHide:true, timeout:15000 })
    return version.status === 0 && Number(/(?:version\s+"|javac\s+)(\d+)/.exec(version.stdout + version.stderr)?.[1]) >= 17
  })
}

export async function prepareJava(root) {
  for (const provider of ['local', 'home', 'path']) {
    if (hasJdk(root, provider)) return provider
  }
  const arch = process.arch === 'arm64' ? 'aarch64' : process.arch
  const os = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'mac' :
    process.platform === 'linux' && !process.report.getReport().header.glibcVersionRuntime ? 'alpine-linux' : process.platform
  const expected = checksums[os + '_' + arch]
  if (!expected) throw Error('This platform needs a JDK 17 or newer on PATH or in JAVA_HOME. Then retry Inkrail setup.')
  const file = 'OpenJDK17U-jdk_' + arch + '_' + os + '_hotspot_' + jdkVersion + (os === 'windows' ? '.zip' : '.tar.gz')
  const url = 'https://github.com/adoptium/temurin17-binaries/releases/download/jdk-' + jdkVersion.replace('_', '%2B') + '/' + file
  await mkdir(root, { recursive:true })
  const temp = await mkdtemp(resolve(root, 'jdk-install-'))
  try {
    console.log('Downloading Eclipse Temurin JDK 17 for Tachiyomi (about 190 MB, Inkrail only)...')
    const response = await fetch(url, { signal:AbortSignal.timeout(600000) })
    if (!response.ok || !response.body) throw Error('Java download failed (HTTP ' + response.status + '). Check your connection and retry setup.')
    const archive = resolve(temp, file)
    const hash = createHash('sha256')
    await pipeline(response.body, async function* (chunks) {
      for await (const bytes of chunks) { hash.update(bytes); yield bytes }
    }, createWriteStream(archive, { flags:'wx' }))
    if (hash.digest('hex') !== expected) throw Error('Java download checksum mismatch. Retry Inkrail setup.')
    const dir = resolve(temp, 'jdk-' + jdkVersion)
    await mkdir(dir)
    console.log('Preparing the verified Java runtime...')
    const tar = os === 'windows' ? resolve(process.env.SystemRoot, 'System32/tar.exe') : 'tar'
    execFileSync(tar, ['-xf', archive, '-C', dir, '--strip-components=1'], { windowsHide:true })
    if (!hasJdk(temp, 'local')) throw Error('The downloaded JDK could not start. Check the platform and retry setup.')
    const dest = resolve(root, 'jdk-' + jdkVersion)
    // Keep an incomplete local installation out of the way during a repair.
    try { await rename(dest, resolve(temp, 'previous')) } catch (e) { if (e.code !== 'ENOENT') throw e }
    await rename(dir, dest)
    return 'local'
  } finally {
    await rm(temp, { recursive:true, force:true, maxRetries:3 })
  }
}
