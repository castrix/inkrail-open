# Get started with Inkrail

Inkrail Open keeps your manga, novels and reading progress on your own computer. The same library is available from the browser on your phone when it can reach that computer.

## Start Inkrail

1. Extract the Windows release into a writable folder. Keep all the files together.
2. Run **InkrailOpen.exe**. Choose a port and a password, then select **Install and start**. The first setup downloads dependencies.
3. Open the tray icon and sign in. The default local address is [127.0.0.1:4000](http://127.0.0.1:4000).

See [Windows setup](launcher.md) for a source checkout, updates or access from a phone.

## Already have a backup?

Select **Restore from cloud** in the empty library. Connect the same storage account and review the backup. Choose **Read from CDN** to start with metadata, or **Download to this PC** for a local copy. See [Cloud backup and recovery](hosting.md#cloud-backups-and-cdn).

## Install a source

Inkrail starts with an empty library. Open **Browse → Extensions → +** and select **Inkrail sources**. Check the fingerprint in the [publisher’s guide](https://github.com/castrix/inkrail-sources/blob/main/docs/importing.md) before choosing **Trust and add**.

Return to **Extensions**. For a first run, install **Example Novel** or **Example Manga**. These sources use sample content. To explore other catalogs, see [Browse and extensions](browse.md).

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

For development, see [Write a source](extensions.md), [How sources run](architecture.md) and [Prepare a release](release.md).
