# Author an Inkrail source

Use the separate `inkrail-sources` repository as the starting point. Each `packages/<id>/` folder contains `manifest.json` and `index.ts`. The example packages have synthetic content and require no external site. Source IDs match `[a-z][a-z0-9.-]{0,79}`. Choose a unique ID and keep it stable. A repository publisher's signing key pins ownership of that ID.

The manifest declares `protocol: 1`, `entry: "index.mjs"`, a three-part numeric version, display name, base URL, language, media type (`NOVEL` or `MANGA`), content rating (`SAFE` or `ADULT`), and capabilities. Filters and settings are declarative text, secret, or select fields. A filter marked `browseOnly: true` is available with an empty search and omitted from keyword requests. Inkrail restores its value when the search is cleared. Settings are passed as `context.config`. Secret values are never returned by the management API; submit a replacement or an empty value to clear one.

Export a default object with `metadata` and every declared capability method. Refer to `extensions/sdk.ts` in core for parameter and result types. Dates cross RPC as ISO strings or null. IDs are opaque strings; they need not be numeric. `metadata` must return the requested item ID. `chapters` must return a complete directory with unique chapter IDs. Manga metadata includes pages or the source implements `pages`; page IDs and positions must be unique. A gallery is represented as one book with its page list; multi-chapter manga can flatten stable chapter/page IDs into an ordered page manifest in v1.

`asset` returns `{ base64 }` using the source's own cookies, headers, and transport. Sources needing browser sessions can use the shared source-repository transport helpers. `chapter` returns title, paragraphs, and nullable publication date. `resolve` converts a URL into an ID. `health` is optional; rejected promises prevent activation. Honor `context.signal` during requests. Only `console.error` logging is appropriate; stdout belongs to RPC.

## Optional manga chapters


Source metadata may include `mangaChapters` as an ordered array of `{ sourceChapterId, titleOriginal, position, sourcePageIds }`. Chapter page IDs reference the existing `pages` list, with no duplicates or missing pages. Sources without this field keep the page-based reader. MangaDex exposes this directory on its source book page for chapter reading, previous/next navigation, and individual chapter downloads. Existing library readers and saved page IDs remain supported without a database migration.

For a manga edition without hosted pages, return its normal title metadata, empty `pages` and `mangaChapters` arrays, and an optional `mangaAvailability` object. Use `editions` for other readable versions (`{ language, sourceNovelId }`) and `externalChapters` for publisher releases (`{ titleOriginal, url }` in reading order). Both arrays can be empty. Publisher links must use HTTPS and contain no credentials. Inkrail opens these links in a browser and keeps them out of the download queue. A failed chapter request should still report an error so readers can retry.

## Torrent fallback

A gallery source can declare `torrentFallback` alongside `torrent` and `asset`. This opts the source into handling unavailable torrent workers, unreachable clients and stalled downloads. When the client is ready, Inkrail calls `torrent` with `allowImageFallback` and any saved `previousSeeds`. The source may return a torrent or request pages with `{ fallback: 'pages', reason: 'zero-seeds' | 'no-torrent' }`. Keep access errors distinct so the user can resume after verification.

The manga worker calls `torrentFallback({ id, reason, wordCountLabel }, context)` for the complete page list. Validate the gallery and return stable page IDs. Inkrail saves those IDs on the same job and skips completed pages when resuming. The source receives `purpose: 'download'` on asset requests for saved pages and chooses the appropriate quality. Preview and reader requests omit this hint. Torrent-only sources retain their existing behavior.

## Browser sessions

Declare the `browser` capability only for a source with an interactive browser. Inkrail uses the installed manifest to list the source in **Settings → Browser sessions** and show the same controls in the source’s own settings. No app-side registration is required. The extension runs with a private `DATA_DIR` under `extensions/state/<source-id>`. Keep its persistent browser profile there. Use the same profile for the manual window and subsequent downloads.

Implement `browser({ action, verificationUrl }, context)` as described in `extensions/sdk.ts`. The `status` action must check the current session without opening a window. The `open` action should open the source on the host computer or bring the existing window forward. Keep the destination under the extension's control. Return an object with `status` set to `CLOSED`, `OPENING`, `READY`, `VERIFICATION_REQUIRED` or `ERROR`. If the source supports closing its manual window safely, return `canClose: true` and implement `close`. Inkrail only offers Close when the source reports that capability.

To support **Verify here**, include `"verificationView": true` in the signed manifest alongside the `browser` capability. Implement `verificationTab()` as a synchronous hook returning the exact Playwright page opened for manual verification, or `undefined` if closed or off the source’s HTTPS origin. Never substitute a worker page or select whichever tab has focus. The runner keeps the page handle in-process, temporarily fits its viewport to the dialog and accepts only owner-initiated taps and scrolling. The host sends the page image only during an active view. Extensions without the hook keep the existing PC controls.

For a companion website, declare an entry in `browserTargets` with a unique `id`, display name, HTTPS `baseUrl` and optional `icon`. The host displays a separate row and supplies the companion ID to `browser({ action, target }, context)` and `verificationTab(target)`. Keep the two profiles separate. A forum companion marked `media: true` can receive an opaque `mediaToken` on open. Resolve it against the source's live media registry and validate the exact destination origin and path. Reject expired references and unknown targets. The client cannot send a browser URL.

When a chapter download is waiting, `open` may receive an optional `verificationUrl` for a stored chapter on the source’s HTTPS origin. Validate the host and allowed path inside the extension before using that hint. Check the affected page for access before returning `READY`. A working homepage does not establish chapter access. Workers should reuse the profile without closing an active verification window. Inkrail displays `CLOSED` as **On demand** and records the last `READY` timestamp.

When a download requires user verification, throw an error with code `WAITING_FOR_ACCESS`. Inkrail preserves completed files and holds queued downloads from the same source. **Resume waiting** on either settings page retries only this source’s waiting downloads. **Resume all** in Workspace applies to the selected queue. Keep cookies, page content and raw session URLs out of browser status responses and logs.

If the publisher explicitly states that a chapter is unavailable to web readers, throw an error with code `CHAPTER_UNAVAILABLE` from `chapter`. Inkrail skips that chapter and continues the book. A single-chapter recheck can request it later. Reserve this code for an explicit restriction. For network, login, verification and parsing errors, report the actual failure so the reader can recover.

## Publish a repository

1. Build/test the source code on your own computer or CI. Keep the signing key outside Git.
2. Generate a persistent Ed25519 private key (Node's `generateKeyPairSync('ed25519')` or OpenSSL).
3. Set `INKRAIL_SIGNING_KEY` to the private PEM file path and `INKRAIL_RELEASE_BASE_URL` to the HTTPS directory where package artifacts will be uploaded.
4. Run `npm ci`, `npm test`, and `npm run build` in the source repository. It produces `dist/public/index.json` and versioned `.inkrail.json` packages selected by `public-packages.json`, and prints the publisher fingerprint.
5. Publish all artifacts without modifying them. Publish the fingerprint separately where users can verify your identity. Users add the index URL and fingerprint to Inkrail.
6. Increment a source's version, rebuild/sign, and replace the index to issue updates. Users refresh the repository with **Update** and then update the package in **Browse → Extensions**. Reuse your signing key. Do not silently overwrite released versions.

For local development use `http://127.0.0.1:4101/` as the release base and `npm run serve`. Development keys belong in ignored `work/`. The core smoke script expects `TEST_REPOSITORY_URL` and `TEST_REPOSITORY_FINGERPRINT`; run `node scripts/smoke-extensions.mjs` after building core. Tests install all listed packages but download only the synthetic examples.
