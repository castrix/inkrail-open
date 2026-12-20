# Browse and extensions

A **repository** lists packages. An **extension** supplies one or more **sources**. Open a source to browse its catalog or search for a title.

<img src="../public/docs-media/browse.webp" width="238" alt="Pinned and recently used sources"> <img src="../public/docs-media/extensions.webp" width="238" alt="Installed and available extensions">

## Add a repository

1. Open **Browse → Extensions → +**. Choose a suggestion or paste a repository URL.
2. Review the repository type, URL and publisher. Check the fingerprint against the publisher’s own instructions.
3. Choose **Trust and add**, return to **Extensions** and install the packages you want.

The [Inkrail sources repository](https://github.com/castrix/inkrail-sources) publishes the native index at the address below.

```text
https://raw.githubusercontent.com/castrix/inkrail-sources/main/repository/index.json
```

The expected SHA-256 publisher fingerprint is

```text
cfc683ef1fc8e8504bbdb899ba839116eb6deb120b7aa07e18ca91bf1f624436
```

> Only install trusted extensions. They execute code on the host PC. A signature identifies the publisher and protects package integrity. Review the publisher and package before granting trust.

<img src="../public/docs-media/repositories.webp" width="238" alt="Repository management and update controls">

## Choose a source

Use the pin to keep a source near the top. The repository badge and language distinguish similar names from different publishers. Search and the language selector narrow the list. If a source is missing, check its installed state and language filters. The Chinese option covers both Simplified and Traditional Chinese.

Open a source and use its supported filters, list or grid view. Some sources accept a book URL in the search field. **Search** in the main navigation looks across eligible sources and the local library. An author or tag on a library title starts a global search. In a source it uses that source’s supported search options.

## Explore reels

The Reels player is built into Inkrail. Install a compatible source to supply the feed. Extension authors can use the [Reels SDK guide](extensions.md#reels-player) to connect their own catalog.

Open a **Reels** source to browse the thumbnail grid. Pick a clip to start watching or tap **Reels** to resume the last position in that grid. Tap the grid icon to return. Swipe up or down to switch clips. Tap the video to hide or show the controls. Use the play button to pause and drag the timeline to seek.

Tap **AUTO** in the side controls or press **R** to toggle **Auto Flip**. It starts off and this browser remembers your choice. With Auto Flip on, wide videos turn 90° when the screen is upright, both in and out of fullscreen. Vertical and square videos, captions and controls stay upright. Swipe up as usual for the next clip.

Search for a phrase, a tag or an @username. Use **+** on several tags to find clips matching all of them. **Creators** and **Niches** open their own feeds. Filters let you change the order and narrow results by audio, duration, orientation and verified creators. Sources with a **Blocked tags** setting apply that list to discovery and search.

### Block a user

Tap the person with a crossed circle on the video, check the @username and choose **Block user**. Inkrail hides that creator’s clips and search suggestions for this source on all connected devices. Your bookmarks, downloads and account on the original site stay unchanged.

Tap the same icon at the top of **Explore** to open **Blocked users**. Enter a username to block it, or tap **Unblock** beside an existing entry.

Press and hold a tag in Explore, search, filters or the player to open its actions. On desktop you can also right-click. **Add to search** combines it with the current search or adds it to the open draft. **Search** starts a search for that tag alone and keeps your filters and sort order. **Blacklist** hides the tag and its clips for this source across Inkrail devices. Open **Blocked users → Tags** to undo it. The source's default exclusions stay in place.

Swipe the tag rows sideways to see more. Tap a tag in Explore to add or remove it. Sorting and filters keep the current search. **Back** restores the previous combination. If a creator or niche has different sort choices, Inkrail uses a supported order.

In both the source feed and saved Reels, the player preloads up to two previous and two upcoming videos after playback starts. Auto Flip prepares each video's orientation before you swipe. Data Saver limits loading to the current video.

### Manage saved Reels

Open a creator in **Library** to see the saved grid. Tap a thumbnail to play it or **Reels** to resume. The grid button in the player returns to the same collection. **Downloaded** shows only clips stored in Inkrail.

The grid with a play symbol at the top filters the collection to downloaded clips. Tap the download arrow on a tile or beside the video to store a clip in Inkrail. Its icon becomes a highlighted bin with a down arrow. Tap it to delete the download and keep the bookmark, description and tags. Playback and the grid preview use the local file while it is stored. The **MP4** link saves a separate copy to your device.

Tap the bookmark to save a clip. A filled bookmark means the clip is saved. Tap it again to remove that clip and its files after confirmation. Tap the library name beside the creator to open their saved grid. For multiple clips, tap **Manage**, select the clips and choose **Download**, **Delete downloads** or **Remove**. The creator stays in your library.

## Update or disconnect

Select **Update** beside a repository to refresh its catalog. Apply package updates in **Browse → Extensions**. **Delete** disconnects the catalog. Installed sources, settings, downloads and progress stay on the PC. Reconnect the same URL and publisher for future updates.

Use **Browse → Migrate** to review and copy a bookmark to a different source of the same format. The original bookmark, downloads and reading position stay in place.

## Tachiyomi compatibility

**Tachiyomi support is ready after normal setup.** Open **Browse → Extensions → +**, paste a repository link and check its publisher. After you choose **Trust and add**, return to **Extensions** to install a package. Browser support in the Windows wizard is a separate option.

Both the wizard and `npm run setup` reuse a JDK 17 or newer when available. If needed, setup downloads a verified local JDK on Windows x64, Linux x64 or ARM64, and macOS Intel or Apple silicon. Other platforms need a compatible JDK on `PATH` or in `JAVA_HOME`. To repair an interrupted installation, retry the wizard or repeat normal setup.

### Optional repository example

A new Inkrail Open installation starts with no Tachiyomi repositories. To try [Keiyoushi](https://github.com/keiyoushi/extensions), follow these steps.

1. Open **Browse → Extensions → +**.
2. Paste the following address into **Repository URL**, then select **Add**.

   ```text
   https://github.com/keiyoushi/extensions/raw/repo/index.pb
   ```

3. Check the repository name and publisher fingerprint. Select **Trust and add** only if you trust the publisher.
4. Return to **Extensions** and choose which packages and language variants to install. Adding a repository only lists available packages.

The same field also accepts a JSON or protobuf index, a GitHub repository link or a Tachiyomi add-repo link. Each selected source appears separately in Browse.

The adapter checks the signing certificate, package name and version. You can manage the package’s language variants and supported preferences in extension settings. Keep the whole data directory, including `tachiyomi/`, in your backups. Some extensions need Android-specific features or site access that the adapter cannot provide. Check the package status and source settings if a title fails to open. Native Inkrail sources work independently of the Java adapter.
