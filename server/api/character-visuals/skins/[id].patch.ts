import prisma from '~/server/lib/prisma'
import { skinForReader } from '~/server/services/dictionary/skin-evidence'

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const body = await readBody<{ action?: string }>(event)
  if (!['dismiss', 'restore'].includes(body?.action || '')) throw createError({ statusCode: 400, statusMessage: 'Unknown skin action' })
  const skin = await skinForReader(id)
  if (['QUEUED', 'GENERATING'].includes(skin.status)) throw createError({ statusCode: 409, statusMessage: 'An active skin cannot be dismissed' })
  return prisma.characterSkin.update({ where: { id }, data: { status: body.action === 'dismiss' ? 'DISMISSED' : 'PROPOSED', error: null }, select:{id:true,status:true} })
})
