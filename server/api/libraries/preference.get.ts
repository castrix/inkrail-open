import { z } from 'zod'
import { ensureDefaultLibrary, rememberedLibraryForSource } from '~/server/services/libraries'

export default defineEventHandler(async (event) => {
  const { sourceSite } = z.object({
    sourceSite: z.string().regex(/^[a-z][a-z0-9.-]{0,79}$/)
  }).parse(getQuery(event))
  const remembered = await rememberedLibraryForSource(sourceSite)
  const library = remembered || await ensureDefaultLibrary()
  return { libraryId: library.id, name: library.name, remembered: Boolean(remembered) }
})
