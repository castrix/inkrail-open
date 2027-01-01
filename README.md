<p align="center">
  <img src="public/icon.svg" width="144" height="144" alt="Inkrail’s anime girl mascot holding a fountain pen">
</p>

<h1 align="center">Inkrail Open</h1>

<p align="center">
  <strong>A self-hosted, Tachiyomi-style media server for manga, web novels, forums and Reels.</strong>
</p>

<p align="center">
  <a href="https://github.com/castrix/inkrail-open/releases/download/v2.1.0/InkrailOpen-v2.1.0-windows-x64.zip"><strong>Download v2.1.0 for Windows x64</strong></a><br>
  <a href="docs/README.md">Get started</a> ·
  <a href="https://github.com/castrix/inkrail-sources">Sources</a> ·
  <a href="docs/extensions.md">Source SDK</a>
</p>

Host your library on your computer and open it from a browser on your phone or desktop. **Support for native Inkrail and compatible [Tachiyomi extensions](docs/browse.md#tachiyomi-compatibility) is built in.** Search across installed sources, organize shelves and [download new chapters on a schedule](docs/workspace.md#schedule-a-title).

- **Manga, webtoons and galleries** — Read page by page or scroll continuously. Use [Sync now](docs/reading.md#check-a-manga-for-updates) to pick up new chapters.
- **Web novels** — Read [offline or as EPUB](docs/reading.md#offline-library-and-epub), turn on AI translation and look up [characters](docs/character-art.md) without spoilers beyond your last completed chapter.
- **Forums and Reels** — Save attachments from forum posts. Swipe through [short videos](docs/browse.md#explore-reels), bookmark clips by creator and download favorites.
- **Archives, images, video and audio** — Open ZIP and CBZ collections, play individual files and import supported social posts with [Archive Collection](docs/archives.md#supported-formats).

<p align="center">
  <img src="public/docs-media/shelves.webp" width="31%" alt="Library shelves with manga and novels">
  <img src="public/docs-media/manga.webp" width="31%" alt="Manga chapter list with instant and scheduled sync">
  <img src="public/docs-media/reader.webp" width="31%" alt="Novel reader with translation controls">
</p>

The screenshots use fictional books and original demo artwork. A new installation starts with an empty library. [Install a source](#add-a-source) for the catalogs you want. Forum and Reels views appear with compatible extensions.

## Version 2.1

[Version 2.1.0](docs/releases/v2.1.0.md) adds source-specific download delays, ZIP64 and cloud restore fixes, recovery for skipped translations and improved verification on phones. Install [Fanqie Novel](https://github.com/castrix/inkrail-sources/blob/v1.1.0/packages/fanqie/README.md) from the signed source catalog.

**Hosts with `AUTH_BYPASS=true`** now give full owner access to anyone who can reach the server. Sign-in stays enabled by default. Review [access settings](docs/hosting.md#owner-access) before upgrading.

[Version 2.0.1](docs/releases/v2.0.1.md) prepares Tachiyomi support automatically in the Windows wizard and terminal setup. Choose your repositories and extensions in **Browse**.

See the [release notes](docs/releases/v2.0.0.md) for changes to [AI providers](docs/workspace.md#ai-agent-settings), [HTTPS by IP](docs/hosting.md#https-by-ip), [source verification from a phone](docs/hosting.md#browser-sessions) and cloud storage.

**Upgrading from v1?** Follow the [upgrade steps](docs/launcher.md#update-an-installation) before opening your library. Deleting downloads in Inkrail now schedules matching R2 copies for deletion after three days. Open [Cloud Bin](docs/hosting.md#cloud-bin) to keep a copy before its deadline.

## Back up your library

Save your books to a private Cloudflare R2 bucket or Baidu Netdisk. On a new host, choose **Restore from cloud** to read from the CDN or download a local copy. Both services are optional and start switched off. See the [setup and recovery guide](docs/hosting.md#cloud-backups-and-cdn) and the walkthroughs for [R2](public/docs-media/cloud-setup.mp4) and [Baidu](public/docs-media/baidu-setup.mp4).

## Run Inkrail

**Windows** · Extract the full release ZIP into a writable directory. Double-click **InkrailOpen.exe** and follow the setup wizard. The first run needs internet access to install dependencies. For a source checkout, run **Launch.cmd** once to compile the launcher. See [Windows setup](docs/launcher.md).

**Terminal** · Use Node.js 24 or later with npm. From the project directory, run

```sh
npm ci
npm run setup
npm run build
npm start
```

Open [Inkrail on localhost](http://127.0.0.1:4000). Sign in with the generated `OWNER_PASSWORD` in the private `.env` file. Change `PORT` there if needed. Keep the project directory intact. The server uses the bundled build alongside `extensions/`, `scripts/`, `workers/` and installed dependencies.

## Explore the app

Open **Help & docs** from the sign-in screen, **More** or **Settings**. The same guides are in [docs](docs/README.md) on GitHub.

- [Library](docs/library.md) covers independent shelf layouts, visibility filters and restoring a deleted library.
- [Browse](docs/browse.md) explains signed Inkrail sources, compatible Tachiyomi extensions, repository management and migration.
- [Reading](docs/reading.md) covers saved downloads, manga **Sync now**, translations and EPUB exports.
- [Workspace](docs/workspace.md) explains worker allocation, time estimates, job logs, cancellation and daily schedules.
- [Settings](docs/hosting.md) covers browser sessions, Apps, translation and optional storage services.
- [Archives](docs/archives.md) covers social posts, ZIP and CBZ previews, downloads and playback.

<p align="center">
  <img src="public/docs-media/browse.webp" width="31%" alt="Browse installed sources">
  <img src="public/docs-media/extensions.webp" width="31%" alt="Install and configure extensions">
  <img src="public/docs-media/workers.webp" width="31%" alt="Worker allocation on a phone">
</p>

## Add a source

Open **Browse → Extensions → +** and choose **Inkrail sources**. Check the publisher fingerprint in the [import guide](https://github.com/castrix/inkrail-sources/blob/main/docs/importing.md) before trusting it. Return to **Extensions** and install a package. Start with the example sources to try Inkrail without accessing a website.

For **Tachiyomi**, open **Browse → Extensions → +** and paste a [repository link](docs/browse.md#optional-repository-example). Review the publisher, choose **Trust and add** and install the packages you want. Setup takes care of Java. Extensions execute code on the host, so install only packages from publishers you trust.

## Build a source

The [Source SDK](docs/extensions.md) covers the manifest, methods, return values and packaging steps for each native source type. Start with the [working example](docs/extensions.md#build-a-sample-novel) or jump to [manga](docs/extensions.md#manga-and-galleries), [forums](docs/extensions.md#forum-threads) or [Reels](docs/extensions.md#reels-player). Inkrail supplies the reader and player. Your extension supplies the catalog and media.

See [how sources run](docs/architecture.md) and the [release guide](docs/release.md) for host development.

## Development

After setup, use `npm run dev -- --port 4000` to start the development server. Run the automated checks from a clean checkout.

```sh
npm run typecheck
npm test
npm run test:manga-sync
npm run test:libraries
npm run test:downloads
npm run build
npx playwright install chromium webkit
npm run test:ui:local
npm run check:public
```

The local browser suite starts a temporary loopback server and uses synthetic data. Use `npm run docs:capture` to regenerate the demonstration screens with WebKit. Rebuild after changing the images to include them in the distributable.

## Data and licensing

Keep `.env`, `data/`, `work/`, browser profiles, backups and private keys out of Git and release packages. Back up your configuration and library before an upgrade. Use sources and files you have permission to access.

Original Inkrail code is licensed under [MIT](LICENSE). Third-party components retain their own licenses. See [third-party notices](THIRD_PARTY.md).
