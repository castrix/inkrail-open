import { describe, expect, it } from 'vitest'
import { managedAppsSchema, mergeManagedApps } from '../server/services/managed-apps'

const first = { id: 'notes', name: 'Notes', port: 43210, start: { file: process.execPath, args: ['private-argument'] } }
const discovered = { name: 'Example', port: first.port, protocol: 'http', status: 200 }

describe('host-managed apps', () => {
  it('offers no controls without host configuration', () => {
    expect(mergeManagedApps([], [])).toEqual([])
    expect(mergeManagedApps([discovered], [])).toEqual([{ ...discovered, running: true }])
  })
  it('offers only actions the host configured, without sending commands to clients', () => {
    const apps = managedAppsSchema.parse([first, { ...first, id: 'books', port: 43211, restart: first.start }])
    const result = mergeManagedApps([discovered], apps)
    expect(result).toMatchObject([
      { managedId: 'notes', running: true, canRestart: false },
      { managedId: 'books', running: false, canRestart: true }
    ])
    expect(JSON.stringify(result)).not.toContain('private-argument')
    expect(result[0]).not.toHaveProperty('start')
  })
  it('rejects ambiguous and relative commands', () => {
    for (const bad of [[first, first], [first, { ...first, id: 'other' }], [{ ...first, start: { file: 'run' } }], [{ ...first, pid: 9 }]]) {
      expect(managedAppsSchema.safeParse(bad).success).toBe(false)
    }
  })
})
