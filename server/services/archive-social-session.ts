import { spawn } from 'node:child_process'
import { lstat, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, resolve, sep } from 'node:path'
import { archiveCookieByteLimit as limit, type ArchiveSocialSignIn } from '../../shared/utils/archive-social-sign-in'
import { dataRoot, writeAtomic } from './storage'

const domains = { x: ['x.com','twitter.com'], instagram: ['instagram.com'], facebook: ['facebook.com'] }
const header = '# Netscape HTTP Cookie File'

// Only these fixed messages may be shown to the person importing the file.
export class ArchiveCookieError extends Error {}

export function providerCookieFile(site: ArchiveSocialSignIn, text: string) {
  if (Buffer.byteLength(text) > limit) throw new ArchiveCookieError('Choose a cookies.txt file up to 512 KB.')
  const [first, ...lines] = text.trimStart().split(/\r?\n/)
  if (![header, '# HTTP Cookie File'].includes(first)) throw new ArchiveCookieError('Use Netscape cookies.txt format, including the first line.')
  const rows: string[] = []
  for (const line of lines) {
    if (!line.trim() || (line.startsWith('#') && !line.startsWith('#HttpOnly_'))) continue
    const cols = line.replace(/^#HttpOnly_/, '').split('\t')
    const [host, subdomains, path, secure, expires, name, value] = cols
    const bare = host?.replace(/^\./, '').toLowerCase()
    const validHost = /^[a-z0-9]+(?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9]+(?:[a-z0-9-]*[a-z0-9])?)+$/i.test(bare || '') &&
      domains[site].some(domain => bare === domain || bare?.endsWith('.' + domain))
    if (cols.length !== 7 || !validHost || !['TRUE','FALSE'].includes(subdomains!) || !path?.startsWith('/') ||
        /[\x00-\x20\x7f]/.test(path) || !['TRUE','FALSE'].includes(secure!) || !/^\d{1,12}$/.test(expires!) ||
        !name || /[^\x21-\x7e]|[=;,]/.test(name) || /[^\x20-\x7e]/.test(value!))
      throw new ArchiveCookieError('Use a valid cookies.txt file for the selected provider only.')
    // Only cookie rows which cannot be sent in a cleartext request are copied.
    if (secure === 'TRUE' && (expires === '0' || Number(expires) > Date.now()/1000)) rows.push(line)
    if (rows.length > 1024) throw new ArchiveCookieError('Import up to 1,024 cookies at a time.')
  }
  if (!rows.length) throw new ArchiveCookieError('No usable cookies. Choose secure cookies that have not expired.')
  const output = header + '\n' + rows.join('\n') + '\n'
  if (Buffer.byteLength(output) > limit) throw new ArchiveCookieError('Choose a cookies.txt file up to 512 KB.')
  return output
}

const baseEnv = () => Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  /^(systemroot|windir|path|temp|tmp|userprofile|localappdata|appdata)$/i.test(key)))
function command(executable: string, args: string[], cwd: string, input?: Buffer, max = limit, env = baseEnv()) {
  return new Promise<Buffer>((done, fail) => {
    const child = spawn(executable, args, { cwd, env, windowsHide: true, stdio: ['pipe','pipe','ignore'] })
    let size = 0
    const chunks: Buffer[] = []
    const failSafe = () => fail(new Error('Could not complete the local session operation'))
    // Cold Windows hosts may spend several seconds loading the security
    // assemblies and the current user profile before DPAPI is ready.
    const timer = setTimeout(() => { child.kill(); failSafe() }, 45_000)
    child.once('error', () => { clearTimeout(timer); failSafe() })
    child.stdout.on('data', (chunk: Buffer) => { size += chunk.length; if(size > max) { child.kill(); failSafe() } else chunks.push(chunk) })
    child.stdin.on('error', failSafe)
    child.once('close', code => { clearTimeout(timer); code === 0 && size <= max ? done(Buffer.concat(chunks)) : failSafe() })
    child.stdin.end(input)
  })
}
function powershell(script: string, input?: Buffer, max?: number, extra: Record<string,string> = {}) {
  if (process.platform !== 'win32' || !process.env.SystemRoot) throw new Error('This session feature requires Windows')
  const home = resolve(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0')
  return command(resolve(home, 'powershell.exe'),
    ['-NoLogo','-NoProfile','-NonInteractive','-Command',"$ErrorActionPreference='Stop';"+script], process.cwd(), input, max, {...baseEnv(), PSModulePath: resolve(home, 'Modules'), ...extra})
}
async function seal(site: ArchiveSocialSignIn, action: 'Protect' | 'Unprotect', bytes: Buffer) {
  const script = "Add-Type -AssemblyName System.Security;" +
    '$data=[Convert]::FromBase64String([Console]::In.ReadToEnd());' +
    "$entropy=[Text.Encoding]::UTF8.GetBytes('Inkrail archive social " + site + "');" +
    '$value=[System.Security.Cryptography.ProtectedData]::' + action + '($data,$entropy,[System.Security.Cryptography.DataProtectionScope]::CurrentUser);' +
    '[Console]::Out.Write([Convert]::ToBase64String($value))'
  const result = await powershell(script, Buffer.from(bytes.toString('base64')), limit * 2)
  return Buffer.from(result.toString('ascii'), 'base64')
}
const config = (site: ArchiveSocialSignIn) => resolve(dataRoot(), 'settings', 'archive-social', site + '.dpapi')
// Status never needs to decrypt the session. The file identity changes on
// atomic replacement, so an old dialog cannot clear a newer saved session.
export async function archiveSessionRevision(site: ArchiveSocialSignIn) {
  const file = await lstat(config(site), { bigint: true }).catch(error => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  if (!file) return null
  if (!file.isFile()) throw new Error('Invalid saved session file')
  return file.ino + '-' + file.mtimeNs
}
export async function archiveImportedSession(site: ArchiveSocialSignIn) {
  return await archiveSessionRevision(site) !== null
}
export async function clearArchiveImportedSession(site: ArchiveSocialSignIn) {
  await rm(config(site), { force: true })
}
export async function saveArchiveImportedSession(site: ArchiveSocialSignIn, input: Buffer) {
  const valid = Buffer.from(providerCookieFile(site,input.toString('utf8')))
  try { await writeAtomic(config(site), await seal(site,'Protect',valid)) }
  finally { valid.fill(0) }
}

export async function withArchiveImportedSession<T>(site: ArchiveSocialSignIn, run: (file?: string) => Promise<T>) {
  if (!await archiveImportedSession(site)) return run()
  const file = config(site)
  const protectedFile = await readFile(file)
  // DPAPI adds metadata beyond the size of the original cookie file.
  if (protectedFile.length > limit + 4096) throw new Error('Invalid saved session')
  const clear = await seal(site,'Unprotect',protectedFile)
  const root = resolve(dirname(file), 'jobs')
  let stage = ''
  try {
    await mkdir(root,{ recursive:true })
    stage = await mkdtemp(resolve(root,'auth-'))
    const path = resolve(stage,'cookies.txt')
    // Windows mode 0600 does not restrict inherited ACLs; protect the
    // scratch directory and grant only the current account before writing.
    const script = '$p=$env:INKRAIL_PRIVATE_DIR;$acl=New-Object System.Security.AccessControl.DirectorySecurity;' +
      '$acl.SetAccessRuleProtection($true,$false);$id=[Security.Principal.WindowsIdentity]::GetCurrent().User;' +
      "$rule=New-Object System.Security.AccessControl.FileSystemAccessRule($id,'FullControl','ContainerInherit,ObjectInherit','None','Allow');" +
      '$acl.SetAccessRule($rule);Set-Acl -LiteralPath $p -AclObject $acl'
    await powershell(script, undefined, undefined,{ INKRAIL_PRIVATE_DIR:stage })
    await writeFile(path,providerCookieFile(site,clear.toString('utf8')),{ flag:'wx', mode:0o600 })
    return await run(path)
  } finally {
    clear.fill(0)
    if (stage.startsWith(root+sep+'auth-')) await rm(stage,{ recursive:true,force:true })
  }
}
