import { archiveWorkerReady } from '~/shared/utils/archive-worker'
export default defineNuxtPlugin(() => { void archiveWorkerReady() })
