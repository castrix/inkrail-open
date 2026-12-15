import { discoverWebApps } from '../services/apps'
import { isOwner } from '../utils/auth'

export default defineEventHandler(event=>{
  setHeader(event,'cache-control','private, no-store')
  const query=getQuery(event)
  return discoverWebApps(isOwner(event),query.quick==='1',query.refresh==='true')
})
