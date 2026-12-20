# Windows setup

Extract the full release ZIP into a writable directory. Keep all of its files together. The launcher starts the server and uses the included production build.

## First launch

1. Double-click **InkrailOpen.exe**. Inkrail looks for Node.js 24 or newer with npm. Keep Node.js installed for future launches.
2. If needed, choose **Install Node.js LTS** in the wizard. The wizard uses Windows Package Manager. If it is unavailable, install Node.js and npm manually and reopen setup.
3. Choose a password and an available web port. The default is **4000**. Leave network access off to use only this PC.
4. Select **Install and start**. Setup prepares your configuration, library database and Tachiyomi support automatically. Select **Start Inkrail Open** when ready.

Open **Browse → Extensions → +** to [add a Tachiyomi repository](browse.md#optional-repository-example). The wizard reuses a compatible JDK or downloads a verified copy into Inkrail’s own folder (about 190 MB). It leaves system Java settings alone.

Browser support is optional. You can install it in the wizard or later from tray settings. The launcher uses Windows .NET Framework 4.x. Git, Python, Docker and the .NET SDK are optional.

## Daily use

Double-click the tray icon to open the library. If it is hidden, check the arrow beside the clock. Closing the browser leaves the server running. Choose **Quit** from the tray to stop the server and its workers.

Open **Settings → Preferences** in the tray to change the web port, network access or password. Save and restart to apply changes. Use **Open logs** to investigate startup errors. The private `.env` file holds advanced settings.

## Read on your phone

Connect the phone and host to the same trusted network. Enable network access in tray preferences and restart Inkrail. Open the host computer’s address and selected port in the phone browser. The address `127.0.0.1` always refers to the device you are using.

For private access through Tailscale, you can bind to a single host tailnet IPv4 address with `TAILSCALE_IP` in `.env`. Keep the owner password enabled and avoid exposing Inkrail directly to the public internet. Use a secure connection for browser-based [offline reading](reading.md#offline-library-and-epub).

## Update an installation

1. Quit Inkrail and back up `.env`, the database and the full data directory together.
2. Extract the new release into a clean folder. Copy the configuration and data from the stopped installation. Check custom paths before starting the new copy.
3. Run `InkrailOpen.exe --setup` to prepare updated dependencies. If setup reports unknown tables, stop and keep the original database untouched. Use a dedicated application database.
4. Confirm that your libraries, sources and reading progress are present before retiring the previous installation.

If you back up to R2, review the [three-day deletion window](hosting.md#cloud-bin) before removing any downloads in v2. For social post imports, configure the optional [local download tools](archives.md#session-cookies) on the host.

## Source checkouts

Run **Launch.cmd** once to compile the launcher. Alternatively, run `powershell -File scripts/launcher/build.ps1` from the checkout. Run `npm run build` after code changes. The launcher reuses an existing production build.

For a terminal setup use `npm ci`, `npm run setup`, `npm run build` and `npm start` in that order. Read the generated `OWNER_PASSWORD` in your private `.env` to sign in. See [Settings and Apps](hosting.md) for source sessions, DNS and optional services.
