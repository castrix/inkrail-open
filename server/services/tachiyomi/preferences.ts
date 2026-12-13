type Preference = {
  type?: string
  props?: {
    title?: string
    key?: string
    enabled?: boolean
    visible?: boolean
    entries?: unknown[]
    entryValues?: unknown[]
    currentValue?: unknown
    defaultValue?: unknown
  }
}

export function preferenceField(pref: Preference | undefined, position: number) {
  const props = pref?.props
  if (!props || props.visible === false || !props.title) return
  const type = pref!.type || ''
  const secret = /password|token|cookie|secret|api.?key/i.test(props.key + ' ' + props.title)
  const options = Array.isArray(props.entryValues) ? props.entryValues.map(String) : []
  const entries = options.map((value, i) => ({ value, label: String(props.entries?.[i] ?? value) }))
  const raw = props.currentValue ?? props.defaultValue
  let value: string | boolean | string[]
  if (type === 'SwitchPreferenceCompat' || type === 'CheckBoxPreference') value = raw === true || raw === 'true'
  else if (type === 'MultiSelectListPreference') value = Array.isArray(raw) ? raw.map(String) : []
  else if (type === 'EditTextPreference' || type === 'ListPreference') value = secret ? '' : String(raw ?? '')
  else return
  return { position, type, title: props.title, secret, disabled: props.enabled === false, entries, value }
}

// The runtime expects a string, including JSON for a set of choices.
export function validPreference(pref: Preference | undefined, position: number, value: string) {
  const field = preferenceField(pref, position)
  if (!field || field.disabled) return false
  const valid = (v: unknown) => field.entries.some(entry => entry.value === v)
  if (Array.isArray(field.value)) {
    try {
      const set: unknown = JSON.parse(value)
      return Array.isArray(set) && set.length <= field.entries.length && set.every(valid) && new Set(set).size === set.length
    } catch { return false }
  }
  if (typeof field.value === 'boolean') return value === 'true' || value === 'false'
  if (field.type === 'ListPreference') return valid(value)
  return !field.secret || !!value
}
