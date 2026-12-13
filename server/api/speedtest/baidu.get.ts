import { baiduSpeedTestFile } from '~/server/services/baidu-cdn'

export default defineEventHandler(async event => {
  setHeader(event, 'cache-control', 'private, no-store')
  return baiduSpeedTestFile()
})
