import { z } from 'zod'
import { extensionManager } from '../../services/extensions'
import { addTachiRepository, refreshTachiRepository, removeTachiRepository, tachiRepositories } from '../../services/tachiyomi/catalog'
import { inspectIndex } from '../../services/tachiyomi/repository-index'
import { repositoryUrl } from '../../../shared/utils/repositories'

const url = z.string().trim().min(1).max(4096)
const kind = z.enum(['inkrail', 'tachiyomi'])
const inputSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('inspect'), url }).strict(),
  z.object({ action: z.literal('add'), url, kind, fingerprint: z.string().regex(/^[a-f0-9]{64}$/), trusted: z.literal(true) }).strict(),
  z.object({ action: z.enum(['refresh','remove']), kind, id: z.string().regex(/^(?:kei|[a-f0-9]{16}|[a-f0-9]{64})$/) }).strict()
])

// /api/extensions is owner-only, including on an open reading instance.
export default defineEventHandler(async event => {
  const parsed = inputSchema.safeParse(await readBody(event))
  if (!parsed.success) throw createError({ statusCode: 400, statusMessage: 'Invalid repository request' })
  const input = parsed.data
  const native = extensionManager()
  try {
    if (input.action === 'inspect') {
      const url = repositoryUrl(input.url)
      const [repos, current] = await Promise.all([tachiRepositories(), native.list()])
      if ([...repos, ...current.repositories].some(repo => repo.url === url)) throw new Error('This repository is already connected.')
      const { info } = await inspectIndex(url)
      if (repos.some(r => r.url === info.url)) throw new Error('This repository is already connected.')
      if (info.kind === 'inkrail' && current.repositories.some((repo: any) => repo.fingerprint === info.fingerprint)) {
        throw new Error('This Inkrail publisher is already connected.')
      }
      return info
    }
    if (input.action === 'add') {
      const url = repositoryUrl(input.url)
      if (input.kind === 'inkrail') await native.addRepository(url, input.fingerprint)
      else await addTachiRepository(url, input.fingerprint)
    } else if (input.kind === 'inkrail') {
      if (input.action === 'refresh') await native.refreshRepository(input.id)
      else await native.removeRepository(input.id)
    } else {
      if (input.action === 'refresh') await refreshTachiRepository(input.id)
      else await removeTachiRepository(input.id)
    }
    return { ok: true }
  } catch (err: any) {
    const message = err instanceof SyntaxError ? 'Invalid index. Paste the URL of a repository index file.' :
      err?.name === 'TimeoutError' ? 'Repository took too long to respond. Try again.' :
      err?.name === 'ZodError' ? 'Invalid repository format.' :
      err?.message === 'fetch failed' ? 'Could not reach the repository. Check the URL and try again.' :
      String(err?.message || 'Unable to update the repository.').slice(0, 260)
    throw createError({ statusCode: 400, statusMessage: 'Repository operation failed', data: { message } })
  }
})
