import { agentAccess } from '../../utils/agent-access'
import { dictionaryMode } from '../../services/dictionary/store'
import { defaultTarget } from '../../services/dictionary/language'

export default defineEventHandler(event => {
  agentAccess(event)
  return { mode: dictionaryMode(), targetLanguage:defaultTarget() }
})
