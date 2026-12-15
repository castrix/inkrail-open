import { z } from 'zod'
import { guardCloudChange } from '~/server/services/cloud-settings'
import { baiduSettings } from '~/server/services/baidu-sync'

export default defineEventHandler(async event => {
  const { paused, cdn } = z.object({ paused: z.boolean().optional(), cdn: z.boolean().optional() }).parse(await readBody(event))
  await guardCloudChange({ paused, cdn })
  return baiduSettings(paused, cdn)
})
