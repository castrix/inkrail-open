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

On Windows, **More → Apps** lists web apps it detects on the host PC. Refresh after starting a service. A service bound to localhost can only be opened on the host.

Inkrail ships with no configured launch actions. To enable **Start**, define a JSON array in a private file outside the release directory. Set `INKRAIL_APPS_FILE` to its absolute path in `.env` and restart Inkrail. This example illustrates the format for a fictional app.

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

## Baidu Netdisk sync

Install BaiduPCS-Go v4.0.2 or newer and run `BaiduPCS-Go login` under the same OS account that starts Inkrail. Set `BAIDUPCS_GO` in `.env` to the executable path if it is outside PATH, then restart Inkrail.

While Inkrail is running, its background worker starts once during the 2 AM hour in the server’s local timezone. The first upload creates `/inkrail-open`. It preserves the directory layout of downloaded library files, archives, and torrents. Each successful upload is checkpointed locally. Subsequent runs upload new or changed content, retry failed files, and keep remote copies when local files are removed.

Open **Download settings → Baidu Netdisk** to see the last result or pause and resume sync. Pausing lets in-flight transfers finish.

To start the first backup immediately, run `node --env-file=.env --import tsx scripts/baidu-initial-sync.ts` in the project directory. The initial backup uses the scheduled worker’s pause setting, lock, and upload history. Inkrail resumes an unfinished initial backup outside the nightly window after a restart. Download settings shows the number of confirmed files.

**Use Baidu as CDN** is off by default. Enable it in the same Baidu Netdisk settings to let the browser retrieve covers, pages, chapter text, and audio/video directly over HTTPS. Inkrail still handles authentication, metadata, and issuing temporary file links. A first request can publish a missing file, archive entry, poster, or source preview to Netdisk. Pausing sync permits delivery of existing copies and defers new uploads. A Baidu failure is shown to the reader without relaying the file through Inkrail.

Open **Speed test → Baidu Netdisk** for an automatic browser-to-Baidu download test. Four connections repeatedly read a 16 MiB file until throughput stabilizes or 45 seconds elapse. The final value averages the last 12 seconds after warm-up. Select **Inkrail server** to measure download and upload in sequence using the same stability check. Expand **Show details** for latency, jitter, and recent Inkrail results.


With **Use Baidu as CDN** enabled, open a downloaded title from Library as usual. On HTTPS or localhost the manga reader can read stored and deflated ZIP/CBZ entries directly from the original synced archive. The browser fetches only the necessary archive ranges and decompresses the entry on the device. On plain HTTP, or for other archive formats, Inkrail uses its existing individual-file delivery path. The title page also offers the original archive. Open **Tools → Downloaded files** for individual files in the library, archives, and completed torrents.
