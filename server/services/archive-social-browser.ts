import { spawn } from 'node:child_process'
import { lstat, mkdir, realpath, stat } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import { archiveSocialSignIns, type ArchiveSocialSignIn } from '../../shared/utils/archive-social-sign-in'
import { dataRoot } from './storage'

export function socialBrowserLaunch(profileRoot: string, site: ArchiveSocialSignIn) {
  const path = resolve(profileRoot, 'archive-social-' + site)
  return { path, args: ['--user-data-dir=' + path, '--no-first-run', '--no-default-browser-check', '--new-window', archiveSocialSignIns[site].url] }
}
async function installedBrowser() {
  const candidates = [
    process.env.INKRAIL_SOCIAL_BROWSER_PATH,
    ...(process.platform === 'win32' ? [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]
      .flatMap(parent => parent ? [resolve(parent, 'Google/Chrome/Application/chrome.exe')] : []) : [])
  ]
  for (const p of candidates) {
    if (p && isAbsolute(p) && await stat(p).then(s => s.isFile(), () => false)) return p
  }
}

export async function openSocialSignIn(site: ArchiveSocialSignIn) {
  const executable = await installedBrowser()
  if (!executable) return false
  const root = await realpath(dataRoot())
  const profileRoot = resolve(root, 'browser-profiles')
  await mkdir(profileRoot, { recursive: true })
  if (relative(root, await realpath(profileRoot)) !== 'browser-profiles') throw new Error('Unmanaged browser profile root')
  const { path, args } = socialBrowserLaunch(profileRoot, site)
  await mkdir(path, { recursive: true })
  if (!(await lstat(path)).isDirectory() || relative(profileRoot, await realpath(path)) !== 'archive-social-' + site) throw new Error('Unmanaged browser profile')
  await new Promise<void>((ok, fail) => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      /^(path|systemroot|windir|temp|tmp|tmpdir|userprofile|localappdata|appdata|home|display|wayland_display|xdg_runtime_dir|dbus_session_bus_address|lang|lc_all)$/i.test(key)))
    const browser = spawn(executable, args, { detached: true, stdio: 'ignore', env })
    browser.once('error', fail)
    browser.once('spawn', () => { browser.unref(); ok() })
  })
  return true
}
