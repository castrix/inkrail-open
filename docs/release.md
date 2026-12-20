# Prepare an Inkrail Open release

The Windows build includes the source checkout, production runtime and tray launcher. The first-run wizard installs the locked dependencies and prepares a new owner configuration. Website adapters ship separately through [Inkrail sources](https://github.com/castrix/inkrail-sources).

## Check the release

Use a clean Windows x64 checkout with Node.js 24 or newer and Windows .NET Framework 4.x. Keep host credentials, configuration, signing keys, user data and local profiles outside the checkout.

```sh
npm ci
npx playwright install chromium webkit
npm run typecheck
npm test
npm run test:manga-sync
npm run test:libraries
npm run test:downloads
npm run test:epub
npm run test:workers
npm run test:cloud
npm run test:forum
npm run build
npm run test:workspace
npm run test:https
npm run test:verification
npm run test:ui:local
npm run check:public
```

The workspace, HTTPS, verification and browser checks need the production build. They use temporary servers and sample data. Browser storage and HTTPS offline reading need a separate device check. For new screenshots, run `npm run docs:capture`, review the files in `public/docs-media/`, update the relevant guides and rebuild. The desktop and mobile guides read the same Markdown files as GitHub.

## Package locally

Commit the reviewed source on the release branch. Verify that `package.json` and the lockfile agree on the version. Build from the same source with no private environment file present.

```powershell
npm run build
powershell -NoProfile -File scripts/launcher/build.ps1
npm run package:windows
```

The output is a ZIP and a SHA-256 file in `work/release/`. Verify the hash, extract to a fresh directory and test a new installation. Check the empty library, owner sign-in, guides, installed sources and tray startup. Confirm that the distributed files contain no machine paths, user configuration, local apps or databases.

## Publish separately

Add release notes under `docs/releases/<tag>.md`. A version tag matching the package version triggers the Windows release workflow, which publishes the Windows ZIP, source ZIP and checksums. Local builds and packaging leave GitHub unchanged. Review the release notes, licenses and signed source catalog before publishing. Preserve the previous release for upgrades and rollback.
