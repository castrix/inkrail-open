import { spawn } from 'node:child_process'
import { statSync, readFileSync } from 'node:fs'
import { dirname, isAbsolute } from 'node:path'
import { createError } from 'h3'
import { z } from 'zod'

const absolute = z.string().min(1).refine(path => isAbsolute(path) && !path.includes('\0'))
const command = z.object({
  file: absolute,
  args: z.array(z.string().max(4096)).max(64).optional(),
  cwd: absolute.optional()
}).strict()

// Optional host-managed presets. Discovered ports never imply control.
export const managedAppsSchema = z.array(z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,47}$/),
  name: z.string().trim().min(1).max(64),
  description: z.string().max(120).default('Local app'),
  port: z.number().int().min(1).max(65535),
  start: command,
  restart: command.optional()
}).strict()).max(100).refine(apps =>
  new Set(apps.map(a => a.id)).size === apps.length && new Set(apps.map(a => a.port)).size === apps.length
)

type Definition = z.infer<typeof managedAppsSchema>[number]
function registry(): Definition[] {
  const path = process.env.INKRAIL_APPS_FILE?.trim()
  if (!path) return []
  try {
    if (isAbsolute(path) && statSync(path).size <= 256 * 1024) {
      return managedAppsSchema.parse(JSON.parse(readFileSync(path, 'utf8')))
    }
  } catch { /* Do not expose the host file or arguments in errors. */ }
  throw createError({ statusCode: 503, statusMessage: 'Check the Apps configuration on the host PC.' })
}

function available(action?: Definition['start']) {
  try {
    return Boolean(action && statSync(action.file).isFile() && (!action.cwd || statSync(action.cwd).isDirectory()))
  } catch { return false }
}

export function installedPresets() {
  return registry().filter(app => available(app.start)).map(app => ({
    id: app.id, name: app.name, port: app.port, icon: app.name.slice(0, 1).toUpperCase(),
    canRestart: available(app.restart)
  }))
}

export function mergeManagedApps(discovered: any[], apps = registry()) {
  const claimed = new Set<number>()
  const managed = apps.filter(app => available(app.start)).map(app => {
    const found = discovered.find(endpoint => endpoint.port === app.port)
    claimed.add(app.port)
    return {
      ...(found || { protocol: 'http', status: 0, title: '', server: '', path: '/', elapsedMs: 0, addresses: ['127.0.0.1'], scope: 'local' }),
      name: app.name, description: app.description, port: app.port, icon: app.name.slice(0, 1).toUpperCase(),
      managedId: app.id, canRestart: available(app.restart), known: true, running: Boolean(found)
    }
  })
  return [...managed, ...discovered.filter(app => !claimed.has(app.port)).map(app => ({ ...app, running: true }))]
}

const launching = new Set<string>()
export async function controlManagedApp(id: string, action: 'start' | 'restart', current?: { running: boolean, port: number }) {
  const app = registry().find(candidate => candidate.id === id)
  if (!app || !current || app.port !== current.port) throw createError({ statusCode: 404, statusMessage: 'App unavailable.' })
  const run = app[action]
  if (launching.has(id) || !run || !available(run) || current.running !== (action === 'restart')) {
    throw createError({ statusCode: 409, statusMessage: 'Action unavailable. Refresh Apps and try again.' })
  }

  // Child apps should never inherit Inkrail configuration or credentials.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
    /^(path|pathext|systemroot|windir|home|userprofile|appdata|localappdata|temp|tmp|lang)$/i.test(name)))
  launching.add(id)
  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn(run.file, run.args || [], {
        cwd: run.cwd || dirname(run.file), env, stdio: 'ignore', shell: false, windowsHide: true, detached: true
      })
      child.once('error', reject)
      child.once('spawn', () => { child.unref(); resolve() })
    })
    setTimeout(() => launching.delete(id), 5000).unref()
    return { ok: true, id, action }
  } catch {
    launching.delete(id)
    throw createError({ statusCode: 500, statusMessage: 'Could not start the configured app.' })
  }
}
