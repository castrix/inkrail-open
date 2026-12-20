# Inkrail Source SDK

Inkrail Open 2.0 uses **source protocol 1**. A native extension is a JavaScript module that runs on the host. Write it in TypeScript, describe it in a manifest and publish it through a signed repository. Inkrail supplies the catalog UI, readers, player, library and download queue.

## Choose a source type

Pick one `mediaType` per package. Each name in `capabilities` enables a method of the same name on the default export.

- **[NOVEL](#novel-chapters)** — Use `browse` and `search` to find books, `chapters` to list the directory and `chapter` to read text.
- **[MANGA](#manga-and-galleries)** — Use `browse`, `search` and `asset` for comics, webtoons and galleries. Supply pages in `metadata`, through `pages` or on demand through `chapterPages`.
- **[FORUM](#forum-threads)** — Use `threads` for owner-only sign-in, watched threads, search, posts and attached media.
- **[REELS](#reels-player)** — Use `reels` for the Explore grid, discovery, vertical playback and clip downloads. Add `search` for global search.

All four types export `metadata`. Add [URL lookup](#catalog-and-assets), [torrents](#torrent-fallback) or [browser sessions](#browser-sessions) where needed. The [TypeScript interface](../extensions/sdk.ts) defines the calls and the [manifest schema](../extensions/runtime.mjs) defines the allowed fields.

[Archive Collection](archives.md) handles archives and direct file imports inside Inkrail. Normal setup prepares the [Tachiyomi adapter](browse.md#tachiyomi-compatibility) automatically. Add a compatible repository directly in Browse. Native sources run on Node.js.

## Build a sample novel

Use Node.js 24 or later. Clone [inkrail-sources](https://github.com/castrix/inkrail-sources) and run `npm ci` there. Create `packages/paper-moon/` and add `"paper-moon"` to `public-packages.json`. The following two files give you a searchable book with one readable chapter and no network requests.

**`manifest.json`**

```json
{
  "id": "paper-moon",
  "name": "Paper Moon",
  "version": "1.0.0",
  "protocol": 1,
  "entry": "index.mjs",
  "mediaType": "NOVEL",
  "contentRating": "SAFE",
  "language": "en",
  "sourceLanguage": "en",
  "baseUrl": "https://example.invalid",
  "capabilities": ["browse", "search", "chapters", "chapter"]
}
```

**`index.ts`**

```ts
const book = {
  sourceNovelId: 'moon',
  titleOriginal: 'Paper Moon',
  sourceUrl: 'https://example.invalid/moon',
  indexUrl: 'https://example.invalid/moon/chapters'
}
const first = {
  sourceChapterId: 'dawn',
  sourceUrl: book.sourceUrl + '/dawn',
  titleOriginal: 'Dawn',
  position: 1,
  kind: 'MAIN' as const
}

async function browse({ query, page }: { query: string, page: number }) {
  const match = book.titleOriginal.toLowerCase().includes(query.toLowerCase())
  return { results: page === 1 && match ? [book] : [], hasNext: false }
}

export default {
  browse,
  search: browse,
  async metadata({ id }: { id: string }) {
    if (id !== book.sourceNovelId) throw new Error('Unknown book')
    return book
  },
  async chapters({ id }: { id: string }) {
    if (id !== book.sourceNovelId) throw new Error('Unknown book')
    return { chapters: [first], complete: true, expectedCount: 1 }
  },
  async chapter({ bookId, id }: { bookId: string, id: string }) {
    if (bookId !== book.sourceNovelId || id !== first.sourceChapterId) {
      throw new Error('Unknown chapter')
    }
    return {
      titleOriginal: first.titleOriginal,
      paragraphs: ['By dawn the paper moon had unfolded into a map.'],
      publishedAt: null
    }
  }
}
```

[Build and install the example locally](#test-on-your-host), then search for **Paper Moon** and open **Dawn**. For more examples, see [Example Novel](https://github.com/castrix/inkrail-sources/tree/main/packages/example-novel) and [Example Manga](https://github.com/castrix/inkrail-sources/tree/main/packages/example-manga).

## Manifest and runtime

Choose a permanent `id`. The host accepts `[a-z][a-z0-9.-]{0,79}`. The example repository’s build script accepts lowercase letters, digits and hyphens, so start with a letter and omit dots there. Match the folder name to the ID. Use a three-part numeric `version`, a display `name`, a `baseUrl`, a `language` and either `SAFE` or `ADULT` for `contentRating`. Set `sourceLanguage` for the content language and optionally supply a short `icon`.

Every capability takes `(params, context)` and returns a promise. The runner passes a [SourceContext](../extensions/sdk.ts) with three fields.

- `config` holds saved settings as strings. Apply a default when a value is absent.
- `signal` is an `AbortSignal`. Pass it to requests and check it during long operations.
- `dataDir` points to this source’s persistent directory under `extensions/state/<id>`. Keep profiles and session state there.

Declare `settings` and `filters` as arrays of fields with `key`, `label` and `type`. Choose `text`, `secret` or `select`. A select field can include `options` and `default`. Saved secrets stay out of management responses. Submit an empty value to clear one. Filters arrive as named request parameters. Use `browseOnly: true` for a filter that should disappear during a keyword search.

Three methods sit outside the capability list.

- `metadata({ id, forceRefresh? }, context)` is required for activation. For a book, return a `SourceItem` with the requested `sourceNovelId`, `titleOriginal`, `sourceUrl` and `indexUrl`. Optional fields include `author`, `description`, `coverUrl` and `sourceUpdatedAt`. Use ISO strings or `null` for book dates. Forum and Reels sources can reject book lookups with a clear message.
- `health()` is optional. A rejected promise or a missing declared method prevents activation. Keep this check quick.
- `verificationTab(target?)` is a synchronous hook for [manual verification](#browser-sessions). It stays inside the runner.

Reserve stdout for the runner’s JSON messages. Use `console.error` for diagnostics and omit private URLs, credentials and cookies. See [how sources run](architecture.md) for process limits and publisher trust.

## Catalog and assets

- `browse({ query, page, ...filters })` returns `{ results: SourceItem[], hasNext }`. Pages start at 1. Handle both an empty string and a keyword when this method is present.
- `search({ query, page, ...filters })` returns the same shape for global search. A source can reuse `browse` as in the sample. A book source with only `search` can handle keyword lookups but needs `browse` to load its initial catalog.
- `resolve({ url })` maps a pasted book URL on the source host to `{ id }`. Check the path and return the same ID used by your catalog.
- `asset({ url, referer?, purpose? })` returns `{ base64 }` for a cover, thumbnail or page. Validate the destination and use the source’s own headers and cookies. Saved pages can carry `purpose: 'download'`. A preview omits the hint.

### Helpers in the source repository

The example build bundles helpers you import from [inkrail-sources/src](https://github.com/castrix/inkrail-sources/tree/main/src). From `packages/<id>/index.ts`, import only the functions you use.

- [`../../src/transport`](https://github.com/castrix/inkrail-sources/blob/main/src/transport.ts) exports `fetchHtml`, `fetchSourceJson`, `fetchSourceText`, `fetchBinary` and `fetchBinaryRange`.
- [`../../src/asset`](https://github.com/castrix/inkrail-sources/blob/main/src/asset.ts) exports an `asset` implementation with a 24 MiB limit.
- [`../../src/source-browser`](https://github.com/castrix/inkrail-sources/blob/main/src/source-browser.ts) exports `createSourceBrowser` for a persistent Playwright session.

## Novel chapters

- `chapters({ id })` takes a **book ID**. Return `{ chapters, complete: true, expectedCount }` with the full ordered directory. Use `null` if the expected count is unknown. Each entry needs a unique `sourceChapterId`, a `sourceUrl`, a positive integer `position`, a `titleOriginal` and a `kind` of `MAIN`, `EXTRA`, `ANNOUNCEMENT` or `UNKNOWN`.
- `chapter({ bookId, id, url })` takes a **chapter ID** in `id`. Return `{ titleOriginal, paragraphs, publishedAt }` with an array of text paragraphs and an ISO date or `null`.

Throw an error with `code: 'CHAPTER_UNAVAILABLE'` only when the publisher explicitly blocks that chapter for web readers. Inkrail skips it and continues the book. Report network, sign-in and parsing failures separately so readers can retry.

## Manga and galleries

A [Page](../extensions/sdk.ts) has a stable `sourcePageId`, a positive integer `position`, a `sourceUrl` and a `thumbnailUrl`. Supply `thumbnailCrop` with `left`, `top`, `width` and `height` for a thumbnail inside a sprite. Page IDs and positions must be unique within the list. Use `asset` for the image bytes.

### Optional manga chapters

Choose one way to deliver the directory.

1. **Single gallery** — Return `pages` directly from `metadata`, or omit the field and implement `pages({ id })` to return a `Page[]`. An empty array counts as a supplied list.
2. **Book with all pages known** — Add `mangaChapters` to metadata. Each entry has `sourceChapterId`, `titleOriginal`, `position` and `sourcePageIds`. Reference every page exactly once across the directory.
3. **Load one chapter at a time** — Declare `chapterPages` and return `deferredChapters: true`, `pages: []` and `mangaChapters` with empty `sourcePageIds`. Use positive decimal chapter IDs of up to 19 digits without leading zeros. Implement `chapterPages({ id, chapter, forceRefresh? })` to return the requested chapter’s nonempty `Page[]`.

For deferred chapters, start positions at 1 with no gaps. Use `<chapter>:<page>` IDs. The numeric suffix must increase, may skip a missing page and has at most nine digits. For example, the first two available pages of chapter `42` can have IDs `42:1` and `42:3` at positions 1 and 2. See the [directory](../shared/utils/manga-chapters.ts) and [page validators](../server/services/native-chapter-pages.ts).

For an edition without hosted pages, use the non-deferred form with empty `pages` and `mangaChapters`. The host also accepts [`mangaAvailability`](../server/services/manga-pages.ts) with `editions` containing `{ language, sourceNovelId }` and `externalChapters` containing `{ titleOriginal, url }` in reading order. Both arrays can be empty. Publisher links must use HTTPS without credentials or custom ports. They open in the browser and stay out of the download queue. Report a failed fetch as an error so readers can retry.

## Forum threads

Set `mediaType` to `FORUM` and declare `threads`. The owner-only view calls `threads(request, context)`. Each response has a `status` such as `ok`, `signed_out`, `verification` or `rate_limited`. Match the [ForumRequest and ForumResponse types](../shared/utils/forum.ts) and [thread validator](../server/utils/forum-page.ts).

- `connect` receives `username` and `password`. Establish the session and keep credentials out of responses and logs. `disconnect` ends it.
- `watched` and `search` return `{ status: 'ok', rows, next? }`. Accept an optional UUID `cursor` for pagination. Search also takes `query` and `titlesOnly`. Use numeric strings for thread and post IDs.
- `thread` takes `id`, `page` and an optional `post`. The page may be a number, `'unread'` or `'latest'`. Return `{ status: 'ok', thread }` with the matching ID, path, title, page counts and posts. For thread `42` a valid path is `/threads/42/`. Represent post content as typed `parts` such as text, links, formatting and attachments. Raw HTML is unsupported.
- `preview` resolves a UUID `token` to `{ status: 'ok', preview }` with a list of media entries. `media` resolves a token and optional byte range to `{ status: 'ok', media }`. Keep a mapping of tokens to authorized resources in the runner. Include `kind` and `base64`, plus `type`, `start` and `total` for streamed audio and video.

## Reels player

Set `mediaType` to `REELS` and declare `reels`. Any source implementing this contract can use the built-in grid and swipe player. No particular provider or player registration is required. The [demo source](../tests/fixtures/reel-source.mjs) and [test server](../tests/fixtures/reel-server.mjs) show a complete feed backed by generated clips.

Implement `reels(request, context)` and dispatch on `request.action`. The [request and clip types](../shared/utils/reels.ts) list every field. The [host validator](../server/services/reel-source.ts) checks the result for each action.

- `feed` receives `mode`, `q`, `order` and `page`. Return `{ clips, page, hasNext, related }` with the requested page, up to 100 clips and up to 40 related tags. Handle `explore`, `search`, `tags`, `creator`, `niche` and `clip` modes. Creator and single-clip results must match the request.
- `discover` takes `kind` (`tags`, `creators` or `niches`), `q` and `page`. Return `{ items, hasNext }` with a `key`, `label`, `count` and optional `verified` flag per item.
- `clip` takes `id` and returns one `ReelClip` directly. Use stable IDs matching `^[a-z0-9_-]{1,128}$`. Keep `url` and `creatorUrl` on the manifest’s HTTPS origin. Supply dimensions, duration in seconds, tags, creator details, counts and audio, HD and poster flags. Inkrail adds local bookmark and download state.
- `poster` takes `id` and an optional `thumbnail` flag. Return `{ kind: 'image', base64 }`.
- `media` takes `id`, `quality` (`sd` or `hd`), `start` and `end`. Return MP4 bytes for the **inclusive** range with the original file size in `total`. Keep playback URLs and credentials inside the runner.

For example, a request for bytes 0 through 1023 needs 1,024 bytes if the file is long enough. Given a Node.js `Buffer` named `video`, the `media` branch can return the following object.

```ts
return {
  kind: 'video',
  type: 'video/mp4',
  start: request.start,
  total: video.length,
  base64: video.subarray(request.start, request.end + 1).toString('base64')
}
```

For a remote file, fetch just the requested range. Keep `total` consistent across requests. To include clips in global search, declare `search` separately and add `reel: true` to each result with the clip ID in `sourceNovelId` and `hasPoster` set when available.

## Torrent fallback

For a gallery with torrent downloads, implement `torrent({ id, allowImageFallback?, previousSeeds? })`. Return `{ base64, name, seeds, sourceUrl }` with the torrent file encoded as base64. To support image fallback, also declare `torrentFallback` and `asset`. When `allowImageFallback` is true, a source can request direct pages with `{ fallback: 'pages', reason: 'zero-seeds' }` or use the reason `no-torrent`.

The worker calls `torrentFallback({ id, reason, wordCountLabel }, context)` for a complete ordered `Page[]`. Other reasons are `no-torrent-worker`, `torrent-client-unavailable` and `torrent-stalled`. Keep page IDs stable so resumed jobs skip finished pages. Report access errors separately so a reader can complete verification.

## Browser sessions

Declare `browser` to show the source in **Settings → Browser sessions** and in its own settings. Implement `browser({ action, verificationUrl?, target?, mediaToken? }, context)`. Return a `status` of `CLOSED`, `OPENING`, `READY`, `VERIFICATION_REQUIRED` or `ERROR`. Inkrail displays `CLOSED` as **On demand** and records the last `READY` timestamp.

- `status` checks the current session without opening a window.
- `open` opens or focuses the manual window on the host. If Inkrail supplies a stored chapter’s `verificationUrl`, check its HTTPS origin and allowed path. Confirm the affected page is accessible before reporting `READY`. Keep the browser profile under `context.dataDir` and reuse it for downloads.
- `close` closes the manual window. Return `canClose: true` when closing is safe. Workers should leave an active manual window open.

For **Verify here**, add `"verificationView": true` to the signed manifest and implement `verificationTab(target?)`. Return the exact Playwright page opened for manual verification, or `undefined` when closed or outside the allowed HTTPS origin. Never select a worker tab or whichever tab has focus. The runner keeps the handle in-process, temporarily fits the viewport and accepts owner-initiated taps and scrolling during an active view.

For a companion website, add a `browserTargets` entry with a unique `id`, `name`, HTTPS `baseUrl` and optional `icon`. The host displays a separate row and passes the ID as `target` to both hooks. Keep the profiles separate. A forum companion with `media: true` may receive an opaque `mediaToken` on open. Resolve it in the live media registry and validate the exact origin and path. Reject expired references and unknown targets.

When verification blocks a download, throw an error with `code: 'WAITING_FOR_ACCESS'`. Inkrail preserves completed files and holds queued downloads from that source. **Resume waiting** retries this source after verification. **Resume all** in Workspace applies to the selected queue. Keep cookies, private page content and session URLs out of status responses and logs.

## Test on your host

Run these commands in your development copy of **inkrail-sources** after adding the sample. For a test catalog containing only Paper Moon, set `public-packages.json` to `["paper-moon"]` in that copy. Use a fresh Inkrail test installation so the development key owns only test IDs.

Generate a local Ed25519 key once. This Node.js script uses the repository’s ignored `work/` directory and refuses to overwrite an existing key. Save it as `dev-key.mjs` locally and run `node dev-key.mjs`.

```js
import { generateKeyPairSync } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'

mkdirSync('work', { recursive: true })
const { privateKey } = generateKeyPairSync('ed25519')
writeFileSync('work/dev.pem', privateKey.export({
  type: 'pkcs8', format: 'pem'
}), { flag: 'wx', mode: 0o600 })
```

In PowerShell, build and serve the local catalog.

```powershell
$env:INKRAIL_SIGNING_KEY = (Resolve-Path ./work/dev.pem).Path
$env:INKRAIL_RELEASE_BASE_URL = 'http://127.0.0.1:4101/'
npm test
npm run build
npm run serve
```

On the same host, open **Browse → Extensions → +** in Inkrail. Add `http://127.0.0.1:4101/index.json`, compare the fingerprint with the build output and install **Paper Moon**. Check the initial listing, a matching search, an empty result and the chapter text. Stop the catalog server with Ctrl+C when finished.

From **inkrail-open**, run `npm run test:extensions` to check the runner. For the [Reels integration test](../tests/reels.browser.mjs), run `npm run build`, `npx playwright install chromium` and `node tests/reels.browser.mjs .output --chromium-only`. It uses a temporary library and generated media.

## Publish a repository

1. Keep a persistent Ed25519 publisher key outside Git. Set `INKRAIL_SIGNING_KEY` to the private PEM file path and `INKRAIL_RELEASE_BASE_URL` to your public HTTPS artifact directory.
2. Review `public-packages.json` in **inkrail-sources** and include only the IDs you intend to distribute. Run `npm ci`, `npm test` and `npm run build`. The build produces `dist/public/index.json` and versioned `.inkrail.json` packages.
3. Upload the packages unchanged, then publish the signed index. Share its URL and the SHA-256 publisher fingerprint through a channel readers can verify. See [adding a repository](browse.md#add-a-repository).
4. Increment the source version for every update, rebuild with the same key and publish the new files. Readers refresh the repository and apply the update in **Browse → Extensions**. Source ownership stays pinned after uninstall.

To run the optional [core smoke test](../scripts/smoke-extensions.mjs), include `example-novel` and `example-manga` in your test catalog and rebuild it. With the catalog server running, set `TEST_REPOSITORY_URL` to the full index URL and `TEST_REPOSITORY_FINGERPRINT` to the verified fingerprint. Run `node scripts/smoke-extensions.mjs` in a built **inkrail-open** checkout. It installs every listed package in a temporary library and downloads only the two synthetic examples.
