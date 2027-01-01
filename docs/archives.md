# Archive Collection

Open **Browse → Sources → Archive Collection** and sign in as the owner to import a link. Paste an HTTPS URL and choose **Download**. The job runs on the Inkrail host, so you can close this page. Partial downloads resume when the file server supports HTTP ranges and supplies a validator. Otherwise the worker restarts the download.

The import field accepts Filester links (`filester.me`, `filester.gg`, `filester.si`), direct archive, image, video and audio links, X/Twitter posts, Instagram posts and reels, and supported Facebook media links, including `fb.watch`. One media item is saved as a file. Multiple items from a social post are saved together in one archive. Select **Offline only** before starting a download to skip cloud backup for its entire file.

**Downloads** shows your latest 100 jobs. Filter by status or search titles, sources and post numbers. The progress bar appears when the total size is known. Use **Retry** for a failed download or **Resume** for a paused one. Open a saved item in the reader or its library page. A forum download links back to the original post as well as the saved thread.

## Session cookies

Public posts often work without signing in. For posts that require access to your own account, open Inkrail over HTTPS or on localhost on the Windows host. Choose **Cookies** in Archive Collection or **Session cookies** in its source details.

1. Select **X**, **Instagram** or **Facebook**. If the link field contains a supported social post, the Cookies button selects that platform automatically.
2. Choose a Netscape **cookies.txt** file or select **Paste text** and paste the full file, including its header. Use a file for that platform only, up to 512 KB. Only unexpired secure cookies are kept.
3. Choose **Import cookies**. To change a saved session, choose **Replace cookies**, select the new file or text and confirm the replacement. **Remove** also requires confirmation and affects only the selected platform in Inkrail.

**Saved** means the Windows host has an encrypted copy. Inkrail does not show the stored values or check that a platform still accepts them. Existing saved sessions carry over without another import. Canceling, switching platforms or providing an invalid file leaves the saved session intact.

**Sign in** opens the platform’s own page on this device or in a separate profile on the host PC. Opening the host browser remotely requires **Remote browser control**. Browser sign-in alone does not connect downloads. Inkrail uses only the cookies you explicitly import. Other applications and their sessions stay unchanged.

To enable native social downloads on the host, create an Inkrail-owned Python virtual environment and install the CLI packages:

```powershell
py -3 -m venv .venv-social
& .\.venv-social\Scripts\python.exe -m pip install "gallery-dl==1.32.15" "yt-dlp==2026.8.19"
```

Set `INKRAIL_SOCIAL_PYTHON` to the **absolute** path to that environment's Python executable in the Inkrail worker's environment. On Unix, use `python3 -m venv .venv-social` and `.venv-social/bin/python`. Inkrail uses its bundled FFmpeg unless `INKRAIL_FFMPEG_PATH` is configured. Web platform changes may require updating the CLI versions.

Completed archives automatically appear in **ZIP Library**. This is the archive source's default collection. It does not change the application's default library. Images are naturally sorted by their full paths, including nested folders, and served individually from the saved archive through the existing manga reader. The first image supplies the library cover. The original archive stays under `DATA_DIR/archives`.

ZIP Library starts **private**. Open it from **Library → Switch library**. If it is missing from the row of tabs, check **Settings → Display → Library tabs**. To include it in **All**, turn on the private library filter in **All**. Search has its own private-library option. See [library visibility](library.md#find-a-missing-title).

## Preview an archive

The ZIP index displays up to 21 files in seven rows on a phone. Open a thumbnail to read from that file. For a longer ZIP, choose **Show all** to reveal the remaining files or **Show fewer files** to collapse the index. The original download and the total file count stay unchanged.

<img src="../public/docs-media/archive.webp" width="238" alt="ZIP index with a control to show all files">

## Supported formats

ZIP/CBZ, 7z/CB7, and TAR work with the bundled archive binary. RAR/CBR requires full 7-Zip. Windows automatically uses `Program Files/7-Zip/7z.exe` when installed. Other installations can set `INKRAIL_7ZIP_PATH` to the full executable path. Password-protected archives are unsupported. Each archive download can contain up to 10 GiB and 20,000 media files. Inkrail accepts images up to 96 MiB each inside an archive. No archive contents are extracted to arbitrary filesystem paths.

The archive page shows transfer size, status, reader links, and **Retry** for failed downloads. Jobs also appear in the manga download queue. Archive job progress/total values use KB (1024 bytes) to fit the existing database integer columns.

The manga reader plays video and audio in both Manga and Webtoon modes using native controls. Supported containers include MP4/M4V, WebM, MOV, OGV, MP3, M4A, AAC, OGG/OGA/Opus, WAV, and FLAC. Codec support depends on the browser. Only one player plays at a time, and players pause when they leave the screen. No autoplay is enabled. Video/audio from an archive is extracted individually to `DATA_DIR/archives/media-cache` on first access for HTTP byte-range seeking. Later playback reuses that file. Each video or audio file can be up to 5 GiB. Existing archives are reindexed during this update so previously skipped media appears without another download. Unsupported codecs show a retry and download option.

Video thumbnails are generated on first view using bundled FFmpeg, then cached in `DATA_DIR/archives/thumbnail-cache`. They appear in the page grid and as player posters. Collections without an image cover use their first video preview. Set `INKRAIL_FFMPEG_PATH` to use a custom FFmpeg executable.
