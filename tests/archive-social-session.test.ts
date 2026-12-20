import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { archiveImportedSession, archiveSessionRevision, clearArchiveImportedSession, providerCookieFile, saveArchiveImportedSession, withArchiveImportedSession } from '../server/services/archive-social-session'
import { nativeSocialArgs } from '../server/services/archive-social-download'

const fixture = '# Netscape HTTP Cookie File\n#HttpOnly_.x.com\tTRUE\t/\tTRUE\t4102444800\tfixture\tfake-value-not-real\n'
describe('Archive provider session import', () => {
  it('accepts a standard export or paste for each site and strips comments and unusable rows', () => {
    for (const [site, host] of [['instagram','instagram.com'],['x','twitter.com'],['facebook','www.facebook.com']] as const) {
      const cookies = fixture.replace('.x.com','.' + host)
      const text = '\ufeff' + cookies.replace('# Netscape HTTP Cookie File', '# HTTP Cookie File\n# exported') +
        cookies.split('\n')[1]!.replace('\t4102444800\t', '\t1\t') + '\n'
      expect(providerCookieFile(site, text.replaceAll('\n','\r\n'))).toBe(cookies)
    }
    expect(() => providerCookieFile('x', 'invalid sample')).toThrow(/Netscape/)
    expect(() => providerCookieFile('x', fixture + 'a'.repeat(512 * 1024))).toThrow(/512 KB/)
    expect(() => providerCookieFile('x', fixture + (fixture.split('\n')[1] + '\n').repeat(1024))).toThrow(/1,024/)
  })
  it('accepts only provider-scoped secure usable Netscape rows with well-formed paths', () => {
    expect(providerCookieFile('x',fixture)).toBe(fixture)
    expect(() => providerCookieFile('instagram',fixture)).toThrow(/selected provider/)
    expect(() => providerCookieFile('x',fixture.replace('.x.com','.x.com.bad.invalid'))).toThrow(/selected provider/)
    expect(() => providerCookieFile('x',fixture.replace('\t/\t','\tunsafe\t'))).toThrow(/selected provider/)
    expect(() => providerCookieFile('x',fixture.replace('\t4102444800\t','\t1\t'))).toThrow(/No usable/)
    expect(() => providerCookieFile('x',fixture.replace('\t/\tTRUE\t','\t/\tFALSE\t'))).toThrow(/No usable/)
    expect(() => providerCookieFile('x',fixture + fixture.split('\n')[1]?.replace('.x.com','.facebook.com'))).toThrow(/selected provider/)
  })
  it.skipIf(process.platform !== 'win32')('round-trips only a synthetic provider record under DPAPI and cleans the job cookie file on failure', async () => {
    const prefix = join(tmpdir(),'archive-social-auth-fixture-'), root = await mkdtemp(prefix)
    const backup = process.env.DATA_DIR
    process.env.DATA_DIR = root
    try {
      expect(await withArchiveImportedSession('x',async file => file)).toBeUndefined()
      await saveArchiveImportedSession('x',Buffer.from(fixture))
      expect(await archiveImportedSession('x')).toBe(true)
      expect(await archiveImportedSession('instagram')).toBe(false)
      const encrypted = await readFile(join(root,'settings','archive-social','x.dpapi'))
      expect(encrypted.toString().includes('fake-value-not-real')).toBe(false)
      const revision = await archiveSessionRevision('x')
      expect(revision).toBeTruthy()
      await expect(saveArchiveImportedSession('x',Buffer.from(fixture.replace('.x.com','.facebook.com')))).rejects.toThrow(/selected provider/)
      expect(await archiveSessionRevision('x')).toBe(revision)
      expect(await readFile(join(root,'settings','archive-social','x.dpapi'))).toEqual(encrypted)
      await withArchiveImportedSession('x',async file => {
        expect(await readFile(file!,'utf8')).toBe(fixture)
        const acl = execFileSync(join(process.env.SystemRoot!,'System32/WindowsPowerShell/v1.0/powershell.exe'), [
          '-NoProfile','-NonInteractive','-Command',
          "$a=[System.IO.Directory]::GetAccessControl($env:TEST_PRIVATE_PATH);$rules=@($a.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]));if(!$a.AreAccessRulesProtected -or $rules.Count -ne 1 -or $rules[0].IdentityReference.Value -ne [Security.Principal.WindowsIdentity]::GetCurrent().User.Value){exit 1};[Console]::Out.Write('private')"
        ], { env:{ ...process.env, TEST_PRIVATE_PATH: dirname(file!) }, encoding:'utf8', windowsHide:true, timeout:30_000 })
        expect(acl).toBe('private')
        for(const kind of ['images','video'] as const){
          const args = nativeSocialArgs('https://x.com/user/status/1',root,kind,process.execPath,file)
          expect(args[args.indexOf('--cookies')+1]).toBe(file)
        }
        throw new Error('simulated failure after verifying synthetic cookie')
      }).then(() => { throw new Error('Unexpected success') }, e => { expect(e.message).toContain('simulated failure') })
      expect(await readdir(join(root,'settings','archive-social','jobs'))).toEqual([])
      await clearArchiveImportedSession('x')
      expect(await archiveImportedSession('x')).toBe(false)
      expect(await archiveSessionRevision('x')).toBeNull()
    } finally {
      if (backup === undefined) delete process.env.DATA_DIR
      else process.env.DATA_DIR = backup
      if (root.startsWith(prefix)) await rm(root,{recursive:true,force:true})
    }
  }, 150_000)
})
