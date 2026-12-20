# Read and download

Opening a saved book shows its directory and what is on the host. Downloads are available to every signed-in browser that can reach that host. A phone needs an offline copy or an exported book to read away from it.

<img src="../public/docs-media/manga.webp" width="238" alt="Manga chapters with Sync now and Daily sync"> <img src="../public/docs-media/novel.webp" width="238" alt="Novel details and chapter list">

## Download chapters

On a source or library entry, use the download arrow to queue the title. For a smaller selection, use the chapter or page actions. **Workspace** shows progress. When downloads are present, the removal action asks for confirmation. Your bookmark stays in the library. Deleting backed-up downloads also schedules their R2 copies for deletion after three days. [Cloud Bin](hosting.md#cloud-bin) lets you keep those copies.

In a page-based manga or ZIP archive, Inkrail shows the first **21 thumbnails**. Use **Show all** to expand a longer index and **Show fewer** to return to the preview. The reader always has access to every page.

## Check a manga for updates

For a saved manga with a chapter list, choose **Sync now** from Library or its source page in Browse. Inkrail checks the source immediately, compares chapter IDs with the saved directory and queues downloads for new chapters. If a check fails, the previous directory remains available for another attempt.

**Daily sync** controls the recurring schedule separately. A one-time check leaves that schedule alone. Single galleries and local archives without a chapter list have no chapter sync action.

## Read a novel in Indonesian

When translation workers are enabled, saving a novel in another language queues its title, description and metadata. Use **ID** on a title to request a missing translation. During the first translation, tinted original text remains visible. Later updates keep the last Indonesian version visible. A changed word count or publication status in a recognized format updates without translating the whole listing again. Choose the original language to switch back.

Chapter translation is separate. Open a chapter to switch languages or queue the missing text where translation is available. See [Workspace](workspace.md) for progress.

<img src="../public/docs-media/reader.webp" width="238" alt="Indonesian reader with original language controls">

## Dictionary and character art

Choose **Dictionary** beside **Chapters** to search a novel’s entries. The [dictionary guide](character-art.md) explains how completed chapters determine which names, descriptions and illustrations you see.

## Offline library and EPUB

1. Download the novel chapters you want to keep on the host.
2. Use **Save offline** from the novel. On a secure connection with browser storage support, this can save chapters on that device. Keep the tab open until saving finishes.
3. Open **More → Offline library** or the bookmark in the header. Use the same browser and address that saved the book.

On plain HTTP, **Save offline** starts building an EPUB on the host. You can leave the page while it builds. Open **Offline library** with the bookmark icon to see the chapter count and progress. If any chapters are missing, use **Chapters** to finish downloading them. Inkrail reuses the finished file and rebuilds it when chapters or translations change.

Once **Download** appears, tap it and keep the page open while the file transfers. If the browser doesn’t prompt you, tap **Save file**. On iPhone, open the EPUB in Downloads and choose **Share → Books**. The EPUB is available offline once you save it to your device.

Clearing site data can remove browser copies and export references. It leaves downloaded EPUB files and the host library intact.
