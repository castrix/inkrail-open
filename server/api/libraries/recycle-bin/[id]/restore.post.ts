import { restoreLibrary } from '~/server/services/library-lifecycle'

export default defineEventHandler(event => restoreLibrary(getRouterParam(event, 'id')!))
