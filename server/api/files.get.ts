import { relative, resolve, isAbsolute } from 'node:path'
import { realpath } from 'node:fs/promises'
import { baiduSettings, downloadEntries } from '~/server/services/baidu-sync'
import { storedCdnUrl, redirectToBaidu } from '~/server/services/baidu-cdn'
import { serveLocalFile } from '~/server/services/reader-media'
import { dataRoot } from '~/server/services/storage'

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
    if ((await baiduSettings()).cdn) return redirectToBaidu(event, await storedCdnUrl(local))
    setHeader(event,'content-disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(parts.at(-1)!))
    return serveLocalFile(event,local,'application/octet-stream')
  }
  const entries = folder ? (await downloadEntries(root,folder)).map(item => ({ name:item.name, directory:item.isDirectory() })) : roots.map(name => ({name,directory:true}))
  entries.sort((a,b) => Number(b.directory)-Number(a.directory) || a.name.localeCompare(b.name,undefined,{numeric:true}))
  const page = Math.max(1,Math.min(Math.ceil(entries.length/100),Number.parseInt(String(query.page || '1'),10) || 1))
  return { entries:entries.slice((page-1)*100,page*100), page, pages:Math.ceil(entries.length/100) }
})
