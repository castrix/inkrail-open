# Inkrail Open

A self-hosted library for novels and manga. Organize books on your PC, browse sources from a phone and read in the browser. The host handles downloads, scheduled updates and optional translation.

[Get started](docs/README.md) · [Windows setup](docs/launcher.md) · [Source catalog](https://github.com/castrix/inkrail-sources) · [Release guide](docs/release.md)

<img src="public/docs-media/shelves.webp" width="245" alt="Inkrail library grid"> <img src="public/docs-media/manga.webp" width="245" alt="Manga chapter list with instant and scheduled sync"> <img src="public/docs-media/reader.webp" width="245" alt="Novel reader">

The screenshots use fictional books and original demo artwork. A new installation starts with an empty library and no installed sources.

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
- [Workspace](docs/workspace.md) explains active workers, queue recovery and separate daily schedules for novels and manga.
- [Settings](docs/hosting.md) covers browser sessions, Apps, translation and optional storage services.
- [Archives](docs/archives.md) covers ZIP and CBZ previews, downloads and playback.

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
