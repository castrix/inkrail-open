# Inkrail Open

A self-hosted library for novels and manga. Organize books on your PC, browse sources from a phone and read in the browser. The host handles downloads, scheduled updates and optional translation.

[Download v2.0.0 for Windows x64](https://github.com/castrix/inkrail-open/releases/download/v2.0.0/InkrailOpen-v2.0.0-windows-x64.zip) · [Release notes](docs/releases/v2.0.0.md)

[Get started](docs/README.md) · [Windows setup](docs/launcher.md) · [Source catalog](https://github.com/castrix/inkrail-sources) · [Release guide](docs/release.md)

<img src="public/docs-media/shelves.webp" width="245" alt="Inkrail library grid"> <img src="public/docs-media/manga.webp" width="245" alt="Manga chapter list with instant and scheduled sync"> <img src="public/docs-media/reader.webp" width="245" alt="Novel reader">

The screenshots use fictional books and original demo artwork. A new installation starts with an empty library and no installed sources.

## New in v2.0.0

- Search a [novel’s dictionary](docs/character-art.md) for aliases, portraits and references up to the last chapter you finished.
- Choose translation languages and set the order of [AI providers](docs/workspace.md#ai-agent-settings) for text and character illustrations.
- Open [HTTPS by IP](docs/hosting.md#https-by-ip) on your tailnet and [verify a source](docs/hosting.md#browser-sessions) from a phone.
- Browse [Reels](docs/browse.md#explore-reels) and save forum media with compatible extensions. [Archive Collection](docs/archives.md) now imports supported social posts directly.

**Upgrading from v1?** Follow the [upgrade steps](docs/launcher.md#update-an-installation) before opening your library. Deleting downloads in Inkrail now schedules matching R2 copies for deletion after three days. Open [Cloud Bin](docs/hosting.md#cloud-bin) to keep a copy before its deadline.

## Back up your library

Save your books to a private Cloudflare R2 bucket or Baidu Netdisk. On a new host, choose **Restore from cloud** to read from the CDN or download a local copy. Both services are optional and start switched off. See the [setup and recovery guide](docs/hosting.md#cloud-backups-and-cdn) and the walkthroughs for [R2](public/docs-media/cloud-setup.mp4) and [Baidu](public/docs-media/baidu-setup.mp4).

## Run Inkrail

**Windows** · Extract the full release ZIP into a writable directory. Double-click **InkrailOpen.exe** and follow the setup wizard. The first run needs internet access to install dependencies. For a source checkout, run **Launch.cmd** once to compile the launcher.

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

<img src="public/docs-media/browse.webp" width="245" alt="Browse installed sources"> <img src="public/docs-media/extensions.webp" width="245" alt="Install and configure extensions"> <img src="public/docs-media/workers.webp" width="245" alt="Worker allocation on a phone">

## Add a source

Open **Browse → Extensions → +** and choose **Inkrail sources**. Check the publisher fingerprint in the [import guide](https://github.com/castrix/inkrail-sources/blob/main/docs/importing.md) before trusting it. Return to **Extensions** and install a package. Start with the example sources to try Inkrail without accessing a website.

Extensions execute code on the host. Install only packages from publishers you trust. [Create a source](docs/extensions.md) or read about the [runtime architecture](docs/architecture.md).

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
