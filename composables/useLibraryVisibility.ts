import { libraryVisibilityCookies, showsAdultTitles } from '~/shared/utils/library-visibility'

const shelfCookie = { maxAge: 365 * 24 * 60 * 60, sameSite: 'lax' as const }

// This preference is shared by every shelf and all local search results.
export function useLibraryVisibility() {
  if (import.meta.server) useResponseHeader('Cache-Control').value = 'private, no-store'
  const adultTitles = useCookie<boolean>(libraryVisibilityCookies.adult, {
    ...shelfCookie, default: () => true, decode: showsAdultTitles
  })
  const visibility = computed(() => String(adultTitles.value))
  return { adultTitles, visibility }
}

// Import the old private switch once so devices that already turned it off
// do not briefly show those tabs on the first server-rendered page.
export function usePrivateLibraryTabs() {
  const legacy = useCookie<boolean>(libraryVisibilityCookies.legacyPrivate, { readonly: true, watch: false })
  return useCookie<boolean>(libraryVisibilityCookies.privateTabs, {
    ...shelfCookie, default: () => legacy.value !== false, decode: value => value !== 'false'
  })
}

// All is an opt-in view. Its choices have no effect on a named shelf or search.
export function useAllLibraryFilters() {
  const options = { ...shelfCookie, default: () => false, decode: (value: string) => value === 'true' }
  const allAdult = useCookie<boolean>(libraryVisibilityCookies.allAdult, options)
  const allPrivate = useCookie<boolean>(libraryVisibilityCookies.allPrivate, options)
  return { allAdult, allPrivate }
}
