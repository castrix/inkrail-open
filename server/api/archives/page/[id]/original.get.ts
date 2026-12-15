import { archivePage } from '~/server/services/cloud-archive'
import { deliveryFor, deliveryUrl, redirectDownload } from '~/server/services/cloud-delivery'
import { serveLocalFile, serveRange, readMemberRange } from '~/server/services/reader-media'
import { currentMount } from '~/server/services/cloud-setup-state'
import { storedCdnLinks } from '~/server/services/baidu-cdn'
import { openNetdisk } from '~/server/services/baidu-session-read'
import { dataRoot } from '~/server/services/storage'
import { Readable } from 'node:stream'
import { relative, sep } from 'node:path'
import { basename } from 'node:path'
export default defineEventHandler(async event => {
  const { path } = await archivePage(getRouterParam(event, 'id')!)
  const mount = currentMount()
  if (mount?.mode === 'stream' && mount.provider === 'baidu') {
    await storedCdnLinks(path)
    const reader = await openNetdisk('/inkrail-open/' + relative(dataRoot(),path).split(sep).join('/'),mount.target)
    const file = { start:0, size:reader.size, compressedSize:reader.size, method:0 }
    setHeader(event, 'content-disposition', "attachment; filename*=UTF-8''" + encodeURIComponent(basename(path)))
    return serveRange(event,reader.size,'application/octet-stream',(start,end) => Readable.from(readMemberRange(reader,file,start,end)))
  }
  const url = await deliveryUrl(await deliveryFor(event), path, { attachment: true })
  if (url) return redirectDownload(event, url)
  setHeader(event, 'content-disposition', "attachment; filename*=UTF-8''" + encodeURIComponent(basename(path)))
  return serveLocalFile(event, path, 'application/octet-stream')
})
