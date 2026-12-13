import { z } from 'zod'
import { baiduSettings } from '~/server/services/baidu-sync'

export default defineEventHandler(async event => {
  const { paused, cdn } = z.object({ paused: z.boolean().optional(), cdn: z.boolean().optional() }).parse(await readBody(event))
  return baiduSettings(paused, cdn)
})
