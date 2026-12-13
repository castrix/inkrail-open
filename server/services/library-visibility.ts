import type { Prisma } from '@prisma/client'
import { getCookie, setHeader, type H3Event } from 'h3'
import { libraryVisibilityCookies, showsAdultTitles } from '../../shared/utils/library-visibility'

export function libraryVisibility(event: H3Event) {
  setHeader(event, 'Cache-Control', 'private, no-store')
  return { adult: showsAdultTitles(getCookie(event, libraryVisibilityCookies.adult)) }
}

type Visibility = ReturnType<typeof libraryVisibility>
type Target = { libraryId?: string, includePrivate?: boolean }

// Private tab visibility is a presentation preference. Only an explicit
// shelf or opt-in search can include titles with a private membership.
export function listingScope(visibility: Visibility, { libraryId, includePrivate }: Target = {}): Prisma.NovelWhereInput {
  return {
    libraryEntries: {
      some: libraryId ? { libraryId } : {},
      ...(!libraryId && !includePrivate && { none: { library: { isPrivate: true } } })
    },
    ...(!visibility.adult && { contentRating: { not: 'ADULT' } })
  }
}

export function allListingScope(event: H3Event, visibility: Visibility) {
  const adult = visibility.adult && getCookie(event, libraryVisibilityCookies.allAdult) === 'true'
  const includePrivate = getCookie(event, libraryVisibilityCookies.allPrivate) === 'true'
  return listingScope({ adult }, { includePrivate })
}
