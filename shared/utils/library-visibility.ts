export const libraryVisibilityCookies = {
  adult: 'inkrail-adult-library',
  privateTabs: 'inkrail-private-tabs',
  legacyPrivate: 'inkrail-adult-private-library',
  allAdult: 'inkrail-all-adult',
  allPrivate: 'inkrail-all-private'
} as const

export function showsAdultTitles(value?: string) {
  return value === undefined || value === 'true'
}
