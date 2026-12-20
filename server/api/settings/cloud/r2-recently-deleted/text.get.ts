import { createError, defineEventHandler, getQuery, setHeader } from 'h3'
import { z } from 'zod'
import { requireOwner } from '../../../../utils/auth'
import { r2Client } from '../../../../services/r2-client'
import { r2ObjectKey } from '../../../../services/r2-key'
import { pendingR2BinPath } from '../../../../services/r2-delete-queue'
import { forgetBinCopy, noBinCopy } from '../../../../services/r2-bin-availability'
import { markdownParagraphs } from '../../../../../shared/utils/chapter-markdown'

// A bucket can disallow browser fetches. Read only bounded chapter text here,
// without storing a local copy or returning a signed URL in an error.
const maxBytes = 4 * 1024 * 1024

export default defineEventHandler(async event => {
  requireOwner(event)
  setHeader(event, 'cache-control', 'private, no-store')
  const id = z.string().regex(/^[\w-]{1,1500}$/).safeParse(getQuery(event).id)
  if (!id.success) throw createError({ statusCode: 400, statusMessage: 'Invalid file selection' })
  const r2 = await r2Client()
  const path = await pendingR2BinPath(r2.identity, id.data)
  if (!path) throw createError({ statusCode: 404, statusMessage: 'This file is no longer in Cloud Bin' })
  if (!/\.(md|txt)$/i.test(path)) throw createError({ statusCode: 415, statusMessage: 'Expected a text file' })
  const url = await r2.sign(r2ObjectKey(path), 60)
  const unavailable = () => createError({ statusCode: 502, statusMessage: 'Could not read the R2 copy' })
  const response = await fetch(url, {
    redirect: 'error', signal: AbortSignal.timeout(20000), headers: { Range: 'bytes=0-' + maxBytes }
  }).catch(() => { throw unavailable() })
  if (!response.ok || !response.body) {
    await response.body?.cancel()
    if (response.status === 404) {
      forgetBinCopy(r2, path)
      throw noBinCopy()
    }
    throw unavailable()
  }
  const chunks: Uint8Array[] = []
  let size = 0
  const reader = response.body.getReader()
  for (;;) {
    const { done, value } = await reader.read().catch(() => { throw unavailable() })
    if (done) break
    size += value.length
    if (size > maxBytes) {
      await reader.cancel()
      throw createError({ statusCode: 413, statusMessage: 'This file is too large for a text preview' })
    }
    chunks.push(value)
  }
  const text = Buffer.concat(chunks).toString('utf8').trim()
  if (/^#\s/.test(text)) return markdownParagraphs(text)
  return { title: '', paragraphs: text.replace(/\r/g, '').split(/\n{2,}/).filter(Boolean) }
})
