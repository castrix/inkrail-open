import { z } from 'zod'
import { requireOwner } from '../../utils/auth'
import prisma from '../../lib/prisma'
import { currentMount } from '../../services/cloud-setup-state'
import { archiveBackupExcluded, setArchiveBackupExcluded } from '../../services/archive-backup-policy'
import { archiveBulkDeletePreview, listArchiveDownloads, removeAllArchiveDownloads, removeNonForumArchiveDownload, selectArchiveDownload } from '../../services/archive-download-controls'
import { deleteThreadFile } from '../../services/forum-removal'
import { threadOrigin } from '../../../shared/utils/thread-archive'

const id = z.string().min(1).max(128)
const selection = z.object({
  novelId: id, pageId: id, sourcePageId: z.string().min(1).max(500),
  expectedItems: z.number().int().positive(), expectedTotal: z.number().int().positive()
}).strict()
const allSelection = z.object({ novelId: id, revision: z.string().regex(/^[a-f0-9]{64}$/) }).strict()
export default defineEventHandler(async event => {
  setHeader(event, 'cache-control', 'private, no-store')
  requireOwner(event)
  const stream = currentMount()?.mode === 'stream'
  const storage = event.method === 'GET' && getQuery(event).storage === '1'
  if (stream && !storage) throw createError({ statusCode: 409, statusMessage: 'Only local downloads can be managed.' })
  if (event.method === 'GET') {
    const value = id.safeParse(getQuery(event).novelId)
    if (!value.success) throw createError({ statusCode: 400, statusMessage: 'Select an archive collection.' })
    if (getQuery(event).bulk === '1' && !stream) return archiveBulkDeletePreview(value.data)
    return listArchiveDownloads(value.data, storage, stream)
  }
  if (!['DELETE','PATCH'].includes(event.method)) throw createError({ statusCode: 405 })
  const origin = getHeader(event, 'origin')
  if (origin && (!URL.canParse(origin) || new URL(origin).host !== getHeader(event, 'host')))
    throw createError({ statusCode: 403, statusMessage: 'Cross-origin request rejected' })
  if (getHeader(event, 'content-type')?.split(';')[0]?.trim() !== 'application/json')
    throw createError({ statusCode: 415, statusMessage: 'Expected a file selection.' })
  const body = await readBody(event)
  if (event.method === 'PATCH') {
    const parsed = selection.extend({ offlineOnly: z.boolean() }).safeParse(body)
    if (!parsed.success) throw createError({ statusCode: 400, statusMessage: 'Select a download.' })
    const { key, scope } = await selectArchiveDownload(prisma, parsed.data)
    if (!scope.canKeepOffline && (parsed.data.offlineOnly || !archiveBackupExcluded(key))) throw createError({ statusCode: 400, statusMessage: 'Only standalone videos and archive packages can use Offline only.' })
    setArchiveBackupExcluded(key, parsed.data.offlineOnly)
    return { offlineOnly: parsed.data.offlineOnly }
  }
  const all = allSelection.safeParse(body)
  if (all.success) return removeAllArchiveDownloads(all.data.novelId, all.data.revision)
  const parsed = selection.safeParse(body)
  if (!parsed.success) throw createError({ statusCode: 400, statusMessage: 'Select a download.' })
  const { title } = await selectArchiveDownload(prisma, parsed.data)
  return threadOrigin(title.sourceNovelId) ? deleteThreadFile(parsed.data, true) : removeNonForumArchiveDownload(parsed.data)
})
