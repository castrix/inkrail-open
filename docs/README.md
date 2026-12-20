# Get started with Inkrail

Inkrail Open is a self-hosted, Tachiyomi-style media server. Read manga and web novels, browse forum threads and watch [Reels](browse.md#explore-reels) with compatible sources. Your computer stores the library and reading progress. Open it in a browser on your phone or desktop.

## Start Inkrail

1. Extract the Windows release into a writable folder. Keep all the files together.
2. Run **InkrailOpen.exe**. Choose a port and a password, then select **Install and start**. The first setup downloads dependencies.
3. Open the tray icon and sign in. The default local address is [127.0.0.1:4000](http://127.0.0.1:4000). Both Inkrail and compatible Tachiyomi extensions are ready to install.

See [Windows setup](launcher.md) for a source checkout, updates or access from a phone.

## Already have a backup?

Select **Restore from cloud** in the empty library. Connect the same storage account and review the backup. Choose **Read from CDN** to start with metadata, or **Download to this PC** for a local copy. See [Cloud backup and recovery](hosting.md#cloud-backups-and-cdn).

## Install a source

Inkrail starts with an empty library. Open **Browse → Extensions → +** and choose **Inkrail sources** or paste a [Tachiyomi repository link](browse.md#optional-repository-example). Check the publisher fingerprint before choosing **Trust and add**. The [Inkrail sources guide](https://github.com/castrix/inkrail-sources/blob/main/docs/importing.md) lists the native catalog fingerprint.

Return to **Extensions** and install a package. The Inkrail catalog includes **Example Novel** and **Example Manga** with sample content. To explore other catalogs, see [Browse and extensions](browse.md).

## Save your first title

1. Open **Browse → Sources** and choose the source you installed.
2. Open a title, choose **Add to library** and pick a shelf.
3. Open **Library**. Tap the title to read or use the download arrow to save chapters on the host.

<img src="../public/docs-media/browse.webp" width="238" alt="Browse with pinned sources"> <img src="../public/docs-media/library.webp" width="238" alt="Library in list view">

The screenshots throughout these guides use fictional titles, original covers and sample data.

## Find a guide

- [Organize your library](library.md) covers shelf views, privacy, filters and restoring a deleted library.
- [Read and download](reading.md) explains manga sync, translation, offline reading and EPUB.
- [Dictionary and character art](character-art.md) covers name lookup, chapter references and illustrations.
- [Workspace and Daily sync](workspace.md) covers background jobs, schedules and worker allocation.
- [Settings and Apps](hosting.md) explains source sessions, host apps and storage.
- [Import archives](archives.md) covers ZIP, CBZ, videos and other files.

## For developers

The [Source SDK](extensions.md) walks through a [working example](extensions.md#build-a-sample-novel) and explains which methods each type of extension can use.

- [Novels](extensions.md#novel-chapters) supply chapter directories and text.
- [Manga and galleries](extensions.md#manga-and-galleries) supply images and optional chapter lists.
- [Forums](extensions.md#forum-threads) supply watched threads, posts and media.
- [Reels](extensions.md#reels-player) supply feeds, posters and MP4 playback.

See [how sources run](architecture.md) for the host architecture, [publishing a repository](extensions.md#publish-a-repository) for signed source packages and [preparing a release](release.md) for Inkrail itself.
