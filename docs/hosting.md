# Settings and Apps

Open **More → Settings** on a phone. On desktop, use the sidebar. [Display preferences](library.md#find-a-missing-title) are saved in your browser. Download settings, browser profiles and worker limits live on the host.

## Browser sessions

A source that declares browser support appears here automatically. Its extension settings show the same controls. Each source keeps a separate host profile.

1. On the host PC, sign in using localhost. Install browser support in the tray settings if prompted. From a source checkout, use `npx playwright install chromium`.
2. Open **Settings → Browser sessions**, choose a source and select **Open browser**. Complete any required verification in that window.
3. Wait for **Ready** or select **Check status**. Close the window when finished. **On demand** means the saved profile is available for reuse.
4. Choose **Resume waiting** to retry that source’s waiting jobs. A site may ask you to verify again later.

Only the signed-in owner on localhost can control windows by default. To allow the signed-in owner to use a phone, change **Remote browser control** on the host. Setting `REMOTE_BROWSER_CONTROL` in the private configuration overrides that preference.

## Apps

Open **More → Apps** on a Windows host. **Saved** contains registered apps and any launchers already configured on the PC. **Discovered** lists other listening ports. Filter by **Web** or **Network**, or search by name or port. A network listener may still be behind a firewall. Links marked **PC only** open on the host.

1. Tap **+** next to a discovered port. To register a service before it starts, choose **Add** and enter its name and port.
2. Choose **HTTP** or **HTTPS** and a path such as `/web`. Choose **TCP only** to track a service without a browser link.
3. Optionally enter the absolute path to an existing Windows executable, batch file, PowerShell script or Node script on the PC. Confirm the owner password for a new or changed file.
4. Tap **Save app**. Use **Start** to run the file from its own folder when the port is free. Put any required arguments in your own startup script. **Refresh** checks the port again.

Use the settings icon on a registered app to edit or remove it. Removing an entry leaves the service and its files alone. Registering a port leaves the firewall, router and network bindings unchanged.

Only an authenticated owner can edit registrations or launch apps. Choose files you trust. Protect `settings/apps.json` inside the data directory and keep secrets out of file names and web paths.

### Optional host file

Inkrail ships with no configured launch actions. To supply presets from your own host configuration, define a JSON array in a private file outside the release directory. Set `INKRAIL_APPS_FILE` to its absolute path in `.env` and restart Inkrail. This example illustrates the format for a fictional app.

```json
[
  {
    "id": "notes",
    "name": "Notes",
    "port": 43210,
    "start": {
      "file": "C:/Tools/Notes/Notes.exe",
      "args": ["--port", "43210"]
    }
  }
]
```

Use a unique ID and port for each app. An optional `cwd` must be absolute. **Restart** appears only when you provide a separate `restart` command in the same format. The host executes that command directly. Inkrail never stops a discovered process by name or ID.

Keep the configuration writable only by the host owner. Anyone able to modify it can change what the host executes. Keep secrets out of command arguments and leave the configuration unset on installations with unauthenticated access.

## Downloads and translation

**Download settings** controls request intervals and storage integrations. A source’s novel workers share its pacing limit. Different sources can run in parallel.

Translation and character tools require a separately installed and authenticated Codex CLI. To enable translation jobs, set `INKRAIL_ENABLE_TRANSLATION=true` and choose the target language and model in `.env`. Restart the host. You can browse, download and read with translation disabled.

Before updating or moving the host, stop the app and back up the complete data directory and private configuration together. Custom storage paths need their own backups.

## DNS override

Cloudflare DNS-over-HTTPS is enabled by default for source requests. Set `SCRAPER_DNS_ENABLED=false` to use system DNS, or set `SCRAPER_DNS_SERVERS=1.1.1.1,1.0.0.1` to choose comma-separated resolver IPs. Custom resolvers must support HTTPS `/dns-query` with the Cloudflare-compatible JSON API and a valid certificate for their IP address. Ordinary UDP DNS servers are not supported by this setting.

Inkrail Open exposes these options under **Advanced settings** in first-run setup and the tray **Settings** window. Save and restart to apply changes. Source extensions inherit these settings. Core repository downloads also use the override. No Windows or router DNS settings are changed. HTTPS remains encrypted end to end. Resolver failures are reported without silently falling back to system DNS. The resolver currently requires IPv4 answers (A records).

## Cloud backups and CDN

Open **Settings → Cloud backups → Set up or restore**. If backups are running, the link says **Manage backups**. A new installation starts with uploads off. Choose a provider and check for an existing backup before starting a new one.

[Watch the Cloudflare R2 walkthrough](../public/docs-media/cloud-setup.mp4) or [watch the Baidu Netdisk walkthrough](../public/docs-media/baidu-setup.mp4). Both use a fictional book and sample accounts.

### Back up this PC

1. Connect [Cloudflare R2](#cloudflare-r2) or [Baidu Netdisk](#baidu-netdisk-sync). Pick a dedicated location that you control.
2. Select **Check for backups**. On an empty location select **Start backup**. This sends the current collection, including private shelves, and schedules future changes.
3. Wait for a dated library summary. Inkrail saves its index after the files have synced, then reads it back to verify the copy. Existing scheduled backups get their first index at the next successful sync. **Sync now** runs it sooner.

On the original PC, **Settings → CDN** and the header switch control how you read. Switching providers leaves both backup schedules intact.

### Restore a library on another PC

1. Start a fresh Inkrail installation. Choose **Restore from cloud** in the empty library or open **Settings → Cloud backups**.
2. Connect the same bucket or Netdisk account. For R2, allow the new Inkrail address in the bucket CORS rule. Choose **Check for backups** and review the date, shelf count and size.
3. Choose **Read from CDN** to keep only the library index and small metadata files on the host. Choose **Download to this PC** for a local copy of all backed-up files. Both options import library details first.
4. Select **Restore library** or **Restore and download**. Once **Open library** appears, start reading. The PC running Inkrail must stay online to serve the app and issue temporary links.

You can start the local download later using the **CDN** link in the header. Pause and resume it from the same page. Verified files are reused. The CDN stays on until the download passes verification, then reading switches to local files. Check free space on the host before downloading a large collection.

Restoring takes a snapshot. The new PC does not send changes back or merge with later backups. If Inkrail detects downloads without an index, update the original PC and run **Sync now** there first. If another library is already present, use a fresh installation with a separate database and data directory.

### What the index contains

The private `backup/library-v1.json.gz` index includes shelves, their privacy flags, saved titles, descriptions, tags, authors, chapter lists, page locations, translations and file checksums. It sits under `inkrail/` on R2 or `/inkrail-open/` on Netdisk. Keep the bucket or account private. Anyone with read access can see this information.

The index omits reading history, bookmarks, logins, keys, source extensions, jobs and host settings. Keep a separate database and settings backup for full recovery. Reinstall sources to fetch new chapters. Cloud reading needs a network connection. If the browser cannot read a chapter or image directly, Inkrail can relay the file from that backup without saving it to disk. Some archive formats require the local download.

### Test CDN read speed

Open **More → Speed test** or **Settings → CDN → Test read speed**. **Compare** starts automatically and reads from the selected CDN, then from the Inkrail server. Both results show megabytes per second (MB/s) and megabits per second (Mbps). Choose **CDN** or **Inkrail server** to measure just one connection.

The CDN test works even when the header switch is off. Run it on the device and network you use for reading. When the other connection is at least 5% faster, Inkrail offers **Enable CDN** or **Disable CDN**. The switch applies to all devices on this server and only changes when you choose to switch. A cloud-only library needs CDN delivery until you finish downloading it to the host. If a test fails or you stop it, choose **Test again** to get a fresh comparison.

Each connection uses one to four parallel reads for up to 16 seconds or 128 MiB, whichever comes first. A full comparison can transfer 256 MiB of test data plus the small ping requests. Fast connections add parallel reads as soon as the first MiB arrives. When the data limit is reached, Inkrail averages the entire timed transfer. The test can stop early when the speed settles.

**Ping** is the median time for a small HTTP request to the actual destination after one warm-up request. Inkrail tries five requests before the timed read. The CDN uses one-byte ranges from the same signed sample. The server returns an empty response. This includes browser and server processing, so it can differ from a network ping.

**Show details** includes idle ping, ping while downloading, jitter (the average change between successive idle pings), time to first byte and data received. A dash means there was no usable measurement. The last five completed comparisons stay in this browser. The switch suggestion uses read speed. For small chapters, a lower ping may make opening each chapter feel quicker even when the read speeds are close.

### Check actual reading speed

Use the phone and address you normally read with. If Inkrail is reachable only over Tailscale, leave it that way. Open a downloaded title, turn several pages, and return to the chapter list. Check the delivery label in the reader. **Local** means the Inkrail host supplied the page, even when you reach that host through Tailscale.

An 800 kB page takes about 20 ms at 40 MB/s and 16 ms at 50 MB/s once the data starts flowing. Time spent waiting for the first byte, opening a chapter, or decoding a tall image on the phone can be much larger. A cached page can open without any network request.

For a repeatable comparison, use the same title and reading mode on the same phone. Start each run in a fresh private tab group to avoid reusing pages from the previous run. Only compare cloud and local delivery if the same files are available in both places. Changing the CDN switch affects other readers using this host too.

No library files are used. The first run may prepare a private 16 MiB sample on the host and store it with the provider while backup is enabled. Future tests reuse it. Preparing a signed link is timed separately.

### Cloudflare R2

1. Use your existing private [R2 bucket](https://developers.cloudflare.com/r2/buckets/create-buckets/) or create one with Standard storage. Keep public access off. Create a [bucket-scoped token](https://developers.cloudflare.com/r2/api/tokens/) with **Object Read & Write** for the original PC or **Object Read only** for recovery.
2. On the Windows PC running Inkrail, open it with `localhost` or `127.0.0.1` and the configured port. In **Cloud backups**, choose **Cloudflare R2**. Enter the account ID or S3 endpoint, bucket name, access key ID and secret access key. Choose **Connect and check for backups**. The service stores an encrypted profile for its Windows account. The form is only available on the host. After connecting you can manage recovery from your phone.

   For service configuration, you can still use `powershell.exe -NoProfile -File scripts/r2-profile.ps1` and set `INKRAIL_R2_PROFILE` to the bucket name on Windows. Other hosts use `INKRAIL_R2_ENDPOINT`, `INKRAIL_R2_BUCKET`, `INKRAIL_R2_ACCESS_KEY_ID` and `INKRAIL_R2_SECRET_ACCESS_KEY`. Restart after changing environment variables. Keep credentials out of logs and source control.
3. For chapter text and ZIP ranges, add a [CORS rule](https://developers.cloudflare.com/r2/buckets/cors/) to the bucket. Replace the example with each exact Inkrail origin, including scheme and port. Use the S3 endpoint for signing and your Inkrail address for `AllowedOrigins`.

```json
[
  {
    "AllowedOrigins": ["http://localhost:4000"],
    "AllowedMethods": ["GET", "HEAD"],
    "AllowedHeaders": ["Range"],
    "ExposeHeaders": ["Content-Range", "Content-Length", "Accept-Ranges", "ETag"],
    "MaxAgeSeconds": 3600
  }
]
```

4. On an empty bucket, select **Start backup** to upload the current collection. This can incur [storage and request charges](https://developers.cloudflare.com/r2/pricing/). The server checks for new or changed files every ten minutes while running. **Sync now** starts an earlier check. Pause to finish active transfers and stop new uploads.
5. On the original PC, select **Cloudflare R2** in **CDN**, then turn on **Read from the cloud**. The server issues [signed links](https://developers.cloudflare.com/r2/api/s3/presigned-urls/) valid for 30 minutes. Anyone with a link can read that object until expiry. Use HTTPS when possible. Files travel directly from private R2 storage to the browser. This does not enable public edge caching. Missing or changed copies and unsupported archive members use the host.

Inkrail copies the `library`, `archives` and completed `torrents` downloads under `inkrail/`. It checks each upload against its checksum and keeps a receipt locally. The worker skips temporary files and retains cloud copies after local removal. Replacing a file at the same path updates its copy. Keep separate backups of the database and settings for full recovery. Files of 4 GiB or more use [multipart uploads](https://developers.cloudflare.com/r2/objects/upload-objects/) with individually verified 64 MiB parts.

Run `npm run r2:sync -- --status` to check progress. Use `npm run r2:verify` for a read-only comparison against R2, or `npm run r2:verify -- --full` to hash every local file as well. Extra remote files can be retained copies of removed downloads. Signed access continues during a pause.

### Baidu Netdisk sync

Install [BaiduPCS-Go](https://github.com/qjfoidnh/BaiduPCS-Go/releases) v4.0.2 or newer on the Inkrail host. Set `BAIDUPCS_GO` in `.env` to the executable path if it is outside PATH, then restart Inkrail. The desktop Netdisk app has a separate sign-in.

If BaiduPCS-Go is already signed in under the OS account running Inkrail, choose **Baidu Netdisk → Check for backups**. For a new connection, follow these steps.

1. Install the QR helper from [BaiduPCS-Go-HTTP v1.3.2](https://github.com/aki66938/BaiduPCS-Go-HTTP/releases/tag/v1.3.2) separately from the main client. On 64-bit Windows, save the Windows AMD64 helper as `%LOCALAPPDATA%\Programs\BaiduPCS-Go\baidupcs-qr-v1.3.2.exe`. Inkrail checks this copy against its release checksum. For a different location, set `BAIDUPCS_QR` to the absolute path of your trusted helper and restart Inkrail.
2. Open Inkrail via `localhost` on the host. Choose **Settings → Cloud backups → Set up or restore → Baidu Netdisk → Show QR code**. Open the Netdisk app on your phone, scan the displayed code and confirm the sign-in. Codes expire after five minutes. Keep the code private.
3. Inkrail checks the connected drive for an existing backup. Choose **Read from CDN** and **Restore library** to bring back your shelves first, or **Download to this PC** to save a verified copy. Keep the host online.

You can also run `BaiduPCS-Go login` under the same OS account as Inkrail and then select **Check connection**. Only the host can display a login code. Once signed in, you can check for backups and read from a phone.

For the native Inkrail transfer adapter, install Go 1.23 or newer and run `npm run build:baidu` from Inkrail's project directory. Restart the server. The adapter uses the existing BaiduPCS-Go account and [signing SDK](https://github.com/qjfoidnh/BaiduPCS-Go/tree/v4.0.2/baidupcs). It runs on private pipes, reuses HTTPS connections, and sends up to eight files or parts at a time. Large files use 4 MiB parts. Keep the account profile private. A changed account stops pending transfers for the previous drive.

The server detects the compiled helper in `work/baidu-transfer`. To use another build, set `INKRAIL_BAIDU_ADAPTER` to the executable path. Set it to `off` to use the CLI. Installations without the helper continue to use the CLI.

While Inkrail is running, its background worker starts once during the 2 AM hour in the server’s local timezone. The first upload creates `/inkrail-open`. It preserves the directory layout of downloaded library files, archives, and torrents. Each successful upload is checkpointed locally. Subsequent runs upload new or changed content, retry failed files, and keep remote copies when local files are removed.

Open **Settings → Cloud backups → Baidu Netdisk** to see the last result or pause and resume sync. Pausing lets in-flight transfers finish.

Open **Settings → Cloud backups → Set up or restore** and choose **Baidu Netdisk**. Select **Check for backups**. On an empty account, **Start backup** queues the first upload. If an Inkrail library is found, review the backup before deciding how to restore it. Closing the page leaves the job running. An unfinished first upload resumes after a restart.

On the original PC, select **Baidu Netdisk** in **Settings → CDN** and turn on **Read from the cloud** to let the browser retrieve covers, pages, chapter text, and audio/video directly over HTTPS. Inkrail still handles authentication, metadata, and issuing temporary file links. A first request can publish a missing file, archive entry, poster, or source preview to Netdisk. Pausing sync permits delivery of existing copies and defers new uploads. A restored PC uses verified cloud copies and keeps uploads off.

See [Test CDN read speed](#test-cdn-read-speed) to check the selected connection.

Open a downloaded title in **Library** as usual. The manga reader can read individual images from stored and deflated ZIP or CBZ files over HTTP and HTTPS. It requests the relevant archive ranges and decompresses them on the device. Some large Baidu archives require the native adapter. When a direct link is unavailable, the signed-in host can fetch just the range needed to display a page or play a video. Unsupported formats can require a local copy.

**Tools → Downloaded files** streams supported downloads through the browser's service worker on HTTPS or localhost. On plain HTTP, Inkrail can assemble downloads up to 32 MiB in memory. Larger files use a direct browser download to limit memory use on a phone.
