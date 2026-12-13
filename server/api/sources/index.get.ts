import { sourceList } from '~/server/services/extensions'
import { archiveSource } from '../../services/source-origin'
export default defineEventHandler(async () => [...await sourceList(), archiveSource])
