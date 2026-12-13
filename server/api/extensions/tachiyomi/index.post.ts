import { z } from 'zod'
import prisma from '../../../lib/prisma'
import { getCatalog } from '../../../services/tachiyomi/catalog'
import { bridgeSources, manageTachi } from '../../../services/tachiyomi/registry'

const bodySchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('refresh') }).strict(),
  z.object({
    action: z.enum(['install', 'remove', 'configure', 'enable', 'disable']),
    repoId: z.string().regex(/^(?:kei|[a-f0-9]{16})$/).optional(),
    packageName: z.string().regex(/^eu\.kanade\.tachiyomi\.extension\.[A-Za-z0-9_.]+$/).max(200),
    version: z.string().max(40).optional(), selected: z.array(z.string().regex(/^[1-9]\d{0,18}$/)).max(500).optional()
  }).strict()
])
export default defineEventHandler(async event => {
  const body = bodySchema.safeParse(await readBody(event))
  if (!body.success) throw createError({ statusCode: 400, statusMessage: 'Invalid extension operation' })
  try {
    const input = body.data
    if (input.action === 'refresh') { await getCatalog(true); return { ok: true } }
    await manageTachi(input)
    if (['install', 'enable', 'configure'].includes(input.action)) {
      const ids = (await bridgeSources()).filter(source => source.repoId === (input.repoId || 'kei') && source.extensionId === input.packageName).map(s => s.id)
      if (ids.length) await prisma.scrapeJob.updateMany({
        where: { type: 'DOWNLOAD_MANGA', status: 'PAUSED', novel: { is: { sourceSite: { in: ids } } } },
        data: { status: 'PENDING', error: null }
      })
    }
    return { ok: true }
  } catch (error: any) {
    throw createError({ statusCode: 400, statusMessage: 'Extension operation failed', data: { message: error.message } })
  }
})
