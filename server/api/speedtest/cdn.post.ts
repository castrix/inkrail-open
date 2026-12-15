import { cdnSpeedTestFile } from '~/server/services/cdn-speed-test'

export default defineEventHandler(async event => {
  setHeader(event, 'cache-control', 'private, no-store')
  setHeader(event, 'referrer-policy', 'no-referrer')
  return cdnSpeedTestFile()
})
