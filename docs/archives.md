# Archive Collection

Open **Browse → Sources → Archive Collection**, paste a Filester download page or a direct HTTPS archive URL, and click **Download**. No browser session is needed after the download is queued. Keep the Inkrail server running. Interrupted workers recover persisted jobs when the server starts again. Partial downloads resume when the file server supplies a validator and supports HTTP ranges, otherwise they restart safely.

Both `filester.me` and `filester.gg` download links are supported. Direct HTTPS video and audio links also use the same background download flow and default library.

Completed archives automatically appear in **ZIP Library**. This is the archive source's default collection. It does not change the application's default library. Images are naturally sorted by their full paths, including nested folders, and served individually from the saved archive through the existing manga reader. The first image supplies the library cover. The original archive stays under `DATA_DIR/archives`.

ZIP Library starts **private**. Open it from **Library → Switch library**. If it is missing from the row of tabs, check **Settings → Display → Library tabs**. To include it in **All**, turn on the private library filter in **All**. Search has its own private-library option. See [library visibility](library.md#find-a-missing-title).

## Preview an archive

The ZIP index displays up to 21 files in seven rows on a phone. Open a thumbnail to read from that file. For a longer ZIP, choose **Show all** to reveal the remaining files or **Show fewer files** to collapse the index. The original download and the total file count stay unchanged.

<img src="../public/docs-media/archive.webp" width="238" alt="ZIP index with a control to show all files">

## Supported formats

ZIP/CBZ, 7z/CB7, and TAR work with the bundled archive binary. RAR/CBR requires full 7-Zip. Windows automatically uses `Program Files/7-Zip/7z.exe` when installed. Other installations can set `INKRAIL_7ZIP_PATH` to the full executable path. Password-protected archives are unsupported. Limits: 10 GB per download, 20,000 images, 64 MB per image. No archive contents are extracted to arbitrary filesystem paths.

The archive page shows transfer size, status, reader links, and **Retry** for failed downloads. Jobs also appear in the manga download queue. Archive job progress/total values use KB (1024 bytes) to fit the existing database integer columns.

The manga reader plays video and audio in both Manga and Webtoon modes using native controls. Supported containers include MP4/M4V, WebM, MOV, OGV, MP3, M4A, AAC, OGG/OGA/Opus, WAV, and FLAC. Codec support depends on the browser. Only one player plays at a time, and players pause when they leave the screen. No autoplay is enabled. Video/audio from an archive is extracted individually to `DATA_DIR/archives/media-cache` on first access for HTTP byte-range seeking. Later playback reuses that file. Media files may be up to 5 GB each. Images retain the 64 MB limit. Existing archives are reindexed during this update so previously skipped media appears without another download. Unsupported codecs show a retry and download option.

Video thumbnails are generated on first view using bundled FFmpeg, then cached in `DATA_DIR/archives/thumbnail-cache`. They appear in the page grid and as player posters. Collections without an image cover use their first video preview. Set `INKRAIL_FFMPEG_PATH` to use a custom FFmpeg executable.
