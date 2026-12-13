// A preference change can change the catalog, chapter ordering and image URLs.
// New reads must never join an older, still-running request for this source.
const revisions = new Map<string, number>()

export function invalidateSource(id: string) {
  revisions.set(id, (revisions.get(id) || 0) + 1)
}

export function sourceRevision(id: string) {
  return revisions.get(id) || 0
}
