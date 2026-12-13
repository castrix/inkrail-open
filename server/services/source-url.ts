import { createError } from 'h3'
import { z } from 'zod'
import { invokeSource, sourceList } from './extensions'

const input = z.object({ url: z.string().trim().max(4096).url() }).strict()
const result = z.object({ id: z.string().min(1).max(500).refine(id => id !== '.' && id !== '..') })
const host = (url: URL) => url.host.replace(/^www\./, '')

// Resolve the book ID through the installed source. Never fetch the pasted URL in core.
export async function resolveSourceUrl(body: unknown, selected?: string) {
  const parsed = input.safeParse(body)
  if (!parsed.success) throw createError({ statusCode: 400, statusMessage: 'Paste a valid book link.' })
  const url = new URL(parsed.data.url)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw createError({ statusCode: 400, statusMessage: 'Use a public HTTP or HTTPS book link.' })
  }
  const source = (await sourceList()).find(item =>
    (!selected || item.id === selected) && item.capabilities.includes('resolve') &&
    URL.canParse(item.baseUrl) && host(new URL(item.baseUrl)) === host(url))
  if (!source) throw createError({ statusCode: 400, statusMessage: selected
    ? 'Paste a book link from this source.' : 'Install a source that supports this link first.' })
  try {
    const { id } = result.parse(await invokeSource(source.id, 'resolve', { url: url.href }))
    return { source: source.id as string, id }
  } catch (error: any) {
    if (error.data?.code === 'WAITING_FOR_ACCESS') throw error
    throw createError({ statusCode: 422, statusMessage: 'This source could not recognize the book link.' })
  }
}
