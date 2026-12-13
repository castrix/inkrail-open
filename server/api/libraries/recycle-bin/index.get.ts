import { recycledLibraries } from '~/server/services/library-lifecycle'

export default defineEventHandler(event => {
  setHeader(event, 'cache-control', 'no-store')
  return recycledLibraries()
})
