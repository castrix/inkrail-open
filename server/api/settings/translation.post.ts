import { z } from 'zod'
import { agentAccess } from '../../utils/agent-access'
import { dictionaryMode, setDictionaryMode, setPreferredTarget } from '../../services/dictionary/store'
import { defaultTarget } from '../../services/dictionary/language'
import { targetLanguages } from '../../../shared/utils/translation-languages'

export default defineEventHandler(async event => {
  agentAccess(event)
  const body = await readValidatedBody(event, z.union([
    z.object({ mode:z.enum(['legacy','consistent']) }).strict(),
    z.object({ targetLanguage:z.enum(targetLanguages.map(l=>l.code)) }).strict()
  ]).parse)
  if ('mode' in body) setDictionaryMode(body.mode)
  else setPreferredTarget(body.targetLanguage)
  return { mode:dictionaryMode(), targetLanguage:defaultTarget() }
})
