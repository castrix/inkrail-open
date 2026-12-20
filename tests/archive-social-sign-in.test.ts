import { describe, expect, it } from 'vitest'
import { basename, resolve } from 'node:path'
import { socialBrowserLaunch } from '../server/services/archive-social-browser'
import { archiveSocialSignIns, type ArchiveSocialSignIn } from '../shared/utils/archive-social-sign-in'

describe('Archive Collection social sign-in', () => {
  it('uses separate stable profile directories and only fixed official HTTPS login destinations', () => {
    const root = resolve('data/browser-profiles')
    const domains = ['x.com', 'www.instagram.com', 'www.facebook.com']
    const launches = (Object.keys(archiveSocialSignIns) as ArchiveSocialSignIn[]).map((site, i) => {
      const launch = socialBrowserLaunch(root, site)
      expect(launch).toEqual(socialBrowserLaunch(root, site))
      expect(basename(launch.path)).toBe('archive-social-' + site)
      expect(launch.args[0]).toBe('--user-data-dir=' + launch.path)
      const url = new URL(launch.args.at(-1)!)
      expect(url.protocol).toBe('https:')
      expect(url.hostname).toBe(domains[i])
      expect(url.username || url.password || url.search || url.hash).toBe('')
      expect(launch.args.some(arg => /remote-debugging|cookies-from-browser|password-store/i.test(arg))).toBe(false)
      return launch.path
    })
    expect(new Set(launches).size).toBe(3)
  })
})
