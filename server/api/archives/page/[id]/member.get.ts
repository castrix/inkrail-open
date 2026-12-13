import { cloudMember } from '~/server/services/cloud-archive'
export default defineEventHandler(async event => {
  setHeader(event, 'cache-control', 'private, no-store')
  return { member: await cloudMember(getRouterParam(event, 'id')!) }
})
