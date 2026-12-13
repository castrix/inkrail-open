import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstat, mkdir, readFile, realpath, unlink, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import type { LibraryRecovery } from '@prisma/client'
import { createError } from 'h3'
import { dataRoot } from './storage'

const run = promisify(execFile)
const hash = (data: Buffer | string) => createHash('sha256').update(data).digest('hex')
export const recoveryDirectory = () => join(dataRoot(), 'library-recovery')
type Snapshot = Pick<LibraryRecovery, 'fileName' | 'sha256'>

function originalPath({ fileName }: Snapshot) {
  if (basename(fileName) !== fileName || !fileName.endsWith('.inkrail-library')) throw new Error('Invalid recovery file')
  return join(recoveryDirectory(), fileName)
}

async function shell(action: 'Recycle' | 'Restore', snapshot: Snapshot) {
  const home = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0')
  const { stdout } = await run(join(home, 'powershell.exe'), [
    '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-File', resolve('scripts/library-bin.ps1'),
    '-Action', action, '-Directory', await realpath(recoveryDirectory()),
    '-FileName', snapshot.fileName, '-Digest', snapshot.sha256
  ], {
    windowsHide: true, timeout: 15000, encoding: 'utf8',
    // A launcher running PowerShell 7 can otherwise shadow the Windows PowerShell modules.
    env: { ...process.env, PSModulePath: join(home, 'Modules') }
  })
  return stdout.trim()
}

function unavailable() {
  return createError({ statusCode: 503, statusMessage: 'Could not verify the host Recycle Bin. Your library has been kept.' })
}

export async function recycleSnapshot(id: string, name: string, data: string) {
  if (process.platform !== 'win32') throw unavailable()
  const label = Array.from(name.replace(/[^\p{Letter}\p{Number} ._-]/gu, ' ')).slice(0, 40).join('').trim() || 'Library'
  const snapshot = { fileName: 'Inkrail - ' + label + ' - ' + id + '.inkrail-library', sha256: hash(data) }
  const path = originalPath(snapshot)
  try {
    await mkdir(recoveryDirectory(), { recursive: true, mode: 0o700 })
    await writeFile(path, data, { flag: 'wx', mode: 0o600 })
    const recyclePath = await shell('Recycle', snapshot)
    if (!/^[a-z]:\\\$Recycle\.Bin\\S-[\d-]+\\\$R[^\\/]+\.inkrail-library$/i.test(recyclePath)) throw unavailable()
    return { ...snapshot, recyclePath }
  } catch {
    await discardRestoredSnapshot(snapshot).catch(() => {})
    throw unavailable()
  }
}

// The receipt is committed with the deletion. We never accept a path or recovery data from a client.
export async function readSnapshot(receipt: LibraryRecovery, restored = false) {
  const path = restored ? originalPath(receipt) : receipt.recyclePath
  try {
    if (!(await lstat(path)).isFile()) throw new Error('Invalid snapshot type')
    const data = await readFile(path)
    if (hash(data) !== receipt.sha256) throw new Error('Snapshot changed')
    return data.toString('utf8')
  } catch (error: any) {
    if (error.code === 'ENOENT') return null
    throw createError({ statusCode: 409, statusMessage: 'Could not verify this recovery file. It has been left untouched.' })
  }
}

export async function retrieveSnapshot(receipt: LibraryRecovery) {
  if (await readSnapshot(receipt, true) === null) {
    if (await readSnapshot(receipt) === null) throw createError({ statusCode: 410, statusMessage: 'This library is no longer in the host Recycle Bin.' })
    try { await shell('Restore', receipt) }
    catch { throw createError({ statusCode: 503, statusMessage: 'Windows could not restore this library. Try again.' }) }
  }
  const data = await readSnapshot(receipt, true)
  if (data === null) throw createError({ statusCode: 409, statusMessage: 'The restored library could not be found.' })
  return data
}

// Only remove our own verified staging file, after a restore or a cancelled deletion.
export async function discardRestoredSnapshot(snapshot: Snapshot) {
  const path = originalPath(snapshot)
  if ((await lstat(path)).isFile() && hash(await readFile(path)) === snapshot.sha256) await unlink(path)
}
