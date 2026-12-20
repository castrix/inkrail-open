import { z } from 'zod'
import { browserPermissions } from '../../services/browser'
import { openSocialSignIn } from '../../services/archive-social-browser'
import { archiveCookieByteLimit } from '../../../shared/utils/archive-social-sign-in'
import { ArchiveCookieError, archiveSessionRevision, clearArchiveImportedSession, saveArchiveImportedSession } from '../../services/archive-social-session'
import { requireOwner } from '../../utils/auth'
import { directCloudHost } from '../../utils/cloud-host'

const siteId = z.enum(['x','instagram','facebook'])
const revision = z.string().min(1).max(100)
const updating = new Set<string>()
const input = z.union([
  z.object({ site: siteId, action: z.enum(['open','status']).default('open') }).strict(),
  z.object({ site: siteId, action: z.literal('clear'), revision }).strict(),
  z.object({ site: siteId, action: z.literal('import'), cookies: z.string().min(1), revision: revision.nullable().default(null) }).strict()
])
export default defineEventHandler(async event => {
  setHeader(event, 'cache-control', 'private, no-store')
  requireOwner(event)
  const origin = getHeader(event, 'origin')
  if (!origin || !URL.canParse(origin) || new URL(origin).host !== getHeader(event, 'host') ||
    getHeader(event, 'content-type')?.split(';')[0]?.trim() !== 'application/json')
    throw createError({ statusCode: 403, statusMessage: 'Open sign-in from Inkrail Source settings.' })
  // Bound the JSON envelope too. Tabs, quotes and line breaks are escaped on the wire.
  const length = Number(getHeader(event, 'content-length'))
  if (!Number.isSafeInteger(length) || length > 2 * archiveCookieByteLimit + 1024)
    throw createError({ statusCode: 413, statusMessage: 'Choose a cookies.txt file up to 512 KB.' })
  const parsed = input.safeParse(await readBody(event, { strict: true }).catch(() => null))
  if (!parsed.success) throw createError({ statusCode: 400, statusMessage: 'Check the selected platform and cookie file.' })
  const { action, site } = parsed.data
  const status = async () => {
    const version = await archiveSessionRevision(site)
    return { imported: version !== null, revision: version, supported: process.platform === 'win32' }
  }
  if (action === 'status') return status()
  if (parsed.data.action === 'import' || parsed.data.action === 'clear') {
    if (action === 'import' && new URL(origin).protocol !== 'https:' && !directCloudHost(event))
      throw createError({ statusCode: 403, statusMessage: 'Open Inkrail over HTTPS or localhost to import cookies.' })
    if (process.platform !== 'win32') throw createError({ statusCode: 409, statusMessage: 'Saving cookies requires a Windows host.' })
    const conflict = () => createError({ statusCode: 409, statusMessage: 'Cookie settings changed. Check the current session and try again.' })
    if (updating.has(site)) throw conflict()
    updating.add(site)
    try {
      if (parsed.data.revision !== await archiveSessionRevision(site)) throw conflict()
      if (parsed.data.action === 'clear') {
        await clearArchiveImportedSession(site)
      } else {
        const bytes = Buffer.from(parsed.data.cookies)
        try { await saveArchiveImportedSession(site, bytes) }
        catch (error) {
          if (error instanceof ArchiveCookieError) throw createError({ statusCode: 400, statusMessage: error.message })
          throw createError({ statusCode: 500, statusMessage: 'Could not save cookies on the host PC. Try again.' })
        } finally { bytes.fill(0) }
      }
      return await status()
    } finally { updating.delete(site) }
  }
  const permissions = await browserPermissions(event)
  if (!permissions.canControl) throw createError({ statusCode: 403, statusMessage: 'Open the sign-in page on this device, or use Inkrail on the host PC.' })
  const opened = await openSocialSignIn(site).catch(() => false)
  if (!opened) throw createError({ statusCode: 503, statusMessage: 'Host browser unavailable. Use the sign-in link on this device instead.' })
  return { opened: true }
})
