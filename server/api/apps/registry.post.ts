import { editApp } from '../../services/app-registry'
import { installedPresets } from '../../services/managed-apps'
import { requireOwner } from '../../utils/auth'

export default defineEventHandler(async event=>{
  requireOwner(event)
  const reserved=installedPresets().map(app=>app.port)
  const port=event.node.req.socket.localPort
  if (port) reserved.push(port)
  return editApp(await readBody(event),reserved)
})
