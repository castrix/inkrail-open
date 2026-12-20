# Runtime source architecture

Inkrail Open 2.0 runs native [Source SDK](extensions.md) packages using protocol 1. The Nuxt server owns the extension registry, library database, authentication, scheduler and download queue. Background workers call a token-protected loopback API. They share the server’s source processes.

## From a source to the reader

- **Novels** supply a book, an ordered chapter directory and paragraphs. Inkrail stores downloaded chapters and manages translations, reading progress and EPUB exports.
- **Manga and galleries** supply a full page list or a directory that loads pages per chapter. The extension fetches images. The host validates page references and stores completed downloads.
- **Forums** supply structured thread pages and opaque media handles. The owner-only endpoints check the response before displaying posts or requesting attachments.
- **Reels** supply clip metadata, posters and MP4 byte ranges. The host adds local bookmark and download state. The grid and player work with any [compatible extension](extensions.md#reels-player).

The [Tachiyomi adapter](browse.md#tachiyomi-compatibility) runs compatible packages through Java. [Archive Collection](archives.md) imports files directly on the host. These paths are separate from the native package runner.

## Native runner

The [extension manager](../extensions/runtime.mjs) normally keeps one [runner process](../extensions/runner.mjs) per active native package. The runner loads a compiled ES module and exchanges newline-delimited JSON over stdin and stdout. Diagnostic output goes to stderr.

A normal request has a unique ID and a 60-second deadline. The activation check has 10 seconds. A timeout sends a cancellation signal and closes the runner. The next request can start a fresh process. A manual verification view has its own shorter timeout so a slow preview can fail without interrupting downloads.

Media crosses the process boundary as base64. The example image helper limits individual assets to 24 MiB. Video playback uses bounded ranges so the runner can return the first frames before the whole file arrives. Inkrail can serve downloaded books and pages locally after a source is removed.

## Package trust and updates

Repository indexes are signed with Ed25519 and pinned to a SHA-256 publisher fingerprint. Each signed entry includes a package hash and manifest. A native package contains UTF-8 files and an `index.mjs` entry. Before activation, Inkrail checks the signature, checksum, package identity, paths, file count, size, protocol and declared methods. Installation runs no npm lifecycle scripts.

On update, the host writes the new version to a separate directory and checks its health. It drains the old runner, saves the registry atomically and activates the candidate. A rejected candidate leaves the old installation active. Inkrail keeps one previous version for rollback. Uninstalling a package leaves its ID assigned to the original publisher.

## Storage and isolation

Use a separate data directory and database for each Inkrail server. The server serializes registry changes within one instance. Each source gets its own configuration and persistent state directory.

Extensions execute code with the host process’s permissions. Separate processes and storage directories do not sandbox untrusted code. Install packages only from publishers you trust.
