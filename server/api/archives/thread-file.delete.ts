import { z } from 'zod'
import { requireOwner } from '../../utils/auth'
import { deleteThreadFile } from '../../services/forum-removal'
import { currentMount } from '../../services/cloud-setup-state'

const id = z.string().min(1).max(128)
const schema = z.object({
  novelId: id, pageId: id, sourcePageId: z.string().min(1).max(500),
  expectedItems: z.number().int().positive(), expectedTotal: z.number().int().positive()
}).strict()

export default defineEventHandler(async event => {
  setHeader(event, 'cache-control', 'private, no-store')
  requireOwner(event)
  if (getHeader(event, 'content-type')?.split(';')[0]?.trim() !== 'application/json')
    throw createError({ statusCode: 415, statusMessage: 'Expected a file selection.' })
  const input = schema.safeParse(await readBody(event))
  if (!input.success) throw createError({ statusCode: 400, statusMessage: 'Select a saved thread file.' })
  if (currentMount()?.mode === 'stream')
    throw createError({ statusCode: 409, statusMessage: 'This library is streaming from a backup. Only local downloads can be deleted.' })
  return deleteThreadFile(input.data)
})
