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

## Update or disconnect

Select **Update** beside a repository to refresh its catalog. Apply package updates in **Browse → Extensions**. **Delete** disconnects the catalog. Installed sources, settings, downloads and progress stay on the PC. Reconnect the same URL and publisher for future updates.

Use **Browse → Migrate** to review and copy a bookmark to a different source of the same format. The original bookmark, downloads and reading position stay in place.

## Tachiyomi compatibility

Inkrail runs compatible extensions through its own Java adapter. The host needs a JDK with `java` and `javac` 17 or later. Run `npm run setup:tachiyomi` in the app directory. Review the publisher and package before installation.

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
