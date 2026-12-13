import { archivePage } from '~/server/services/cloud-archive'
import { baiduSettings } from '~/server/services/baidu-sync'
import { redirectToBaidu, storedCdnUrl } from '~/server/services/baidu-cdn'
import { serveLocalFile } from '~/server/services/reader-media'
import { basename } from 'node:path'
export default defineEventHandler(async event => {
  const { path } = await archivePage(getRouterParam(event, 'id')!)
  if ((await baiduSettings()).cdn) return redirectToBaidu(event, await storedCdnUrl(path))
  setHeader(event, 'content-disposition', "attachment; filename*=UTF-8''" + encodeURIComponent(basename(path)))
  return serveLocalFile(event, path, 'application/octet-stream')
})
