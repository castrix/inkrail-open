import { relative, resolve, isAbsolute } from 'node:path'
import { realpath, stat } from 'node:fs/promises'
import { deliveryFor, deliveryUrl, redirectDownload } from '~/server/services/cloud-delivery'
import { downloadEntries } from '~/server/services/download-inventory'
import { storedCdnLinks } from '~/server/services/baidu-cdn'
import { serveLocalFile } from '~/server/services/reader-media'
import { dataRoot } from '~/server/services/storage'
import { archiveBackupExcluded } from '~/server/services/archive-backup-policy'

const roots = ['library', 'archives', 'torrents']
export default defineEventHandler(async event => {
  const query = getQuery(event)
  const path = String(query.path || '')
  const parts = path ? path.split('/') : []
  const missing = () => createError({statusCode:404, statusMessage:'Download not found'})
  const root = await realpath(dataRoot())
  let folder = '', directory = true
  for (const part of parts) {
    if (!part || /[\\:\x00-\x1f]/.test(part) || part === '.' || part === '..' || !directory) throw missing()
    if (!folder) {
      if (!roots.includes(part)) throw missing()
    } else {
      const entry = (await downloadEntries(root,folder)).find(item => item.name === part)
      if (!entry) throw missing()
      directory = entry.isDirectory()
    }
    folder = folder ? folder + '/' + part : part
  }
  setHeader(event, 'cache-control', 'private, no-store')
  if (!directory) {
    const local = await realpath(resolve(root,folder))
    const key = relative(root,local)
    if (key.startsWith('..') || isAbsolute(key) || key.split(/[\\/]/).join('/') !== folder) throw missing()
    const delivery = await deliveryFor(event)
    if (query.transfer === '1') {
      if (!delivery.cdn || delivery.provider !== 'baidu' || archiveBackupExcluded(folder)) return { file: null }
      const [links, info] = await Promise.all([storedCdnLinks(local), stat(local)])
      return { file: links.length ? { urls: links.slice(0, 2), size: info.size, name: parts.at(-1)! } : null }
    }
    const url = await deliveryUrl(delivery, local, { attachment: true })
    if (url) return redirectDownload(event, url)
    setHeader(event,'content-disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(parts.at(-1)!))
    return serveLocalFile(event,local,'application/octet-stream')
  }
  const entries = folder ? (await downloadEntries(root,folder)).map(item => ({ name:item.name, directory:item.isDirectory() })) : roots.map(name => ({name,directory:true}))
  entries.sort((a,b) => Number(b.directory)-Number(a.directory) || a.name.localeCompare(b.name,undefined,{numeric:true}))
  const page = Math.max(1,Math.min(Math.ceil(entries.length/100),Number.parseInt(String(query.page || '1'),10) || 1))
  return { ...await deliveryFor(event), entries:entries.slice((page-1)*100,page*100), page, pages:Math.ceil(entries.length/100) }
})
