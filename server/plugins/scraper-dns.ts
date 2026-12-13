import { scraperDnsStatus } from '~/server/services/scraper-dns'

export default defineNitroPlugin(() => {
  void scraperDnsStatus().catch(error => {
    console.error('[inkrail dns] failed to start the local DoH proxy', error)
  })
})
