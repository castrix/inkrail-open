import { languageCode, languageLabel, targetLanguages } from '../../../shared/utils/translation-languages'
import { preferredTarget } from './store'

export function defaultTarget() {
  const value=preferredTarget() || process.env.TRANSLATION_TARGET_LANGUAGE || 'Indonesian'
  const code=languageCode(value)
  return targetLanguages.some(item=>item.code===code) ? code : code==='zh' ? 'zh-Hans' : 'id'
}

// Preserve existing language keys, including libraries using "Indonesian" and "id".
export function targetFor(bookLanguage:string, preference=preferredTarget()) {
  return !preference || languageCode(bookLanguage)===preference ? bookLanguage : preference
}

export function requestTarget(bookLanguage:string, translations:{targetLanguage:string,status:string}[]) {
  return translations.find(t=>t.status==='TRANSLATING' || t.status==='QUEUED')?.targetLanguage || targetFor(bookLanguage)
}

export function languageContext(source:string, target:string) {
  return 'Source language: '+(languageCode(source)==='original' ? 'detect from the original text' : languageLabel(source))+
    '. Write translations and all descriptions in '+languageLabel(target)+'.'
}
