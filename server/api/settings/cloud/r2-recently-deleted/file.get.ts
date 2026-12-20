import { createError, defineEventHandler, getQuery, sendRedirect, setHeader } from 'h3'
import { z } from 'zod'
import { requireOwner } from '../../../../utils/auth'
import { R2Error, r2Client } from '../../../../services/r2-client'
import { r2ObjectKey } from '../../../../services/r2-key'
import { pendingR2BinPath } from '../../../../services/r2-delete-queue'
import { forgetBinCopy, noBinCopy } from '../../../../services/r2-bin-availability'
import { readerMedia } from '../../../../../shared/utils/reader-media'
export default defineEventHandler(async event => {
  requireOwner(event)
  setHeader(event,'cache-control','private, no-store')
  setHeader(event,'referrer-policy','no-referrer')
  const id=z.string().regex(/^[\w-]{1,1500}$/).safeParse(getQuery(event).id)
  if(!id.success) throw createError({statusCode:400,statusMessage:'Invalid file selection'})
  const r2=await r2Client()
  const path=await pendingR2BinPath(r2.identity,id.data)
  if(!path) throw createError({statusCode:404,statusMessage:'This file is no longer in Cloud Bin'})
  const key=r2ObjectKey(path)
  try { await r2.head(key) } catch (error) {
    if (error instanceof R2Error && error.status === 404) {
      forgetBinCopy(r2, path)
      throw noBinCopy()
    }
    throw createError({statusCode:502,statusMessage:'Could not reach Cloudflare R2'})
  }
  const attachment=readerMedia(path) || /\.(?:png|jpe?g|webp|avif|gif|pdf|txt|md)$/i.test(path) ? undefined : path.split('/').at(-1)
  return sendRedirect(event,await r2.sign(key,180,attachment),307)
})
