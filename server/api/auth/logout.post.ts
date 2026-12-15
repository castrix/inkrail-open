import { clearOwnerSession } from '~/server/utils/auth'
import { clearPlayback } from '~/server/services/forum-playback'

export default defineEventHandler((event) => {
  clearOwnerSession(event)
  clearPlayback()
  return { ok: true }
})
