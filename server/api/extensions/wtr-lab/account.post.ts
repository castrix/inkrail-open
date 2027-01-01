import { wtrMagicToken } from '../../../../shared/utils/wtr-magic'
import { z } from 'zod'
import { browserPermissions, recordForumSession } from '../../../services/browser'
import { extensionManager } from '../../../services/extensions'
import { requireOwner } from '../../../utils/auth'
import { accountSteps } from '../../../../shared/utils/browser-sessions'

const input = z.discriminatedUnion('action', [
  z.object({action:z.literal('magicLink'),link:z.string().max(2048).refine(link=>!!wtrMagicToken(link))}).strict(),
  z.object({action:z.literal('check')}).strict(),
  z.object({action:z.literal('disconnect')}).strict(),
  z.object({action:z.literal('email'),email:z.string().trim().email().max(254)}).strict(),
  z.object({action:z.literal('password'),password:z.string().min(1).max(512)}).strict()
])

// The account is controlled through its own source-only profile. Never put
// credentials in extension settings, query parameters, logs or the response.
export default defineEventHandler(async event => {
  requireOwner(event)
  setHeader(event,'cache-control','private, no-store')
  if (!(await browserPermissions(event)).canControl) throw createError({statusCode:403,statusMessage:'Browser control is disabled.'})
  if (getHeader(event,'content-type')?.split(';')[0]?.trim().toLowerCase()!=='application/json' ||
      getHeader(event,'x-inkrail-view')!=='1') throw createError({statusCode:400,statusMessage:'Invalid account request.'})
  const body=input.safeParse(await readBody(event))
  if (!body.success) throw createError({statusCode:400,statusMessage:'Invalid sign-in details.'})
  const manager=extensionManager()
  const source=(await manager.list()).installed.find(item=>item.manifest.id==='wtr-lab')
  if (!source?.enabled || source.manifest.baseUrl!=='https://wtr-lab.com' || source.settings.browserEngine!=='Windows WebView2' ||
      !source.manifest.verificationView || !source.manifest.capabilities.includes('browser'))
    throw createError({statusCode:409,statusMessage:'Enable WTR-LAB with Windows WebView2 first.'})
  try {
    const request=body.data.action==='magicLink' ? {action:'magicLink',token:wtrMagicToken(body.data.link)} : body.data
    const response=await manager.invoke('wtr-lab','browser',{action:'account',request})
    const step=accountSteps.find(s=>s===response?.step) || 'unavailable'
    if (step==='signed_in' || step==='signed_out') await recordForumSession('wtr-lab',step==='signed_in')
    return {step}
  } catch { return {step:'unavailable'} }
})
