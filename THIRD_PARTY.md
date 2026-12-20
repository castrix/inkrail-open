# Third-party notices

Original Inkrail code is MIT licensed. Dependencies and generated release bundles retain their upstream license terms. `package-lock.json` pins the dependency graph; installed dependency `package.json`, LICENSE, and NOTICE files are authoritative for each version.

Principal dependencies: Nuxt (MIT), Vue (MIT), Prisma (Apache-2.0), Playwright (Apache-2.0), Sharp (Apache-2.0), Zod (MIT), Cheerio (MIT), bcryptjs (BSD-3-Clause), and impit (Apache-2.0). Development dependencies also carry their own terms. Source packages bundle parser dependencies; retain esbuild's legal comments and provide the source repository and its lockfile with releases.

Archive Collection uses the MIT-licensed `7zip-bin` wrapper and its bundled 7-Zip executable. The executable retains [7-Zip's upstream license terms](https://www.7-zip.org/license.txt), including GNU LGPL; retain the corresponding license notices and source availability when distributing binaries. Full 7-Zip installations with RAR support also include the upstream unRAR restriction. [7-Zip source and downloads](https://www.7-zip.org/download.html) are available upstream.

The reader optionally requests Inter, Literata, and Noto Serif TC through Google Fonts. Fonts are not embedded in this code archive. Consult upstream font license files when self-hosting those fonts. No downloaded novels, manga, browser profiles, or personal generated library artwork are distributed here.

Video previews use the GPL-3.0-or-later ffmpeg-static package and its bundled FFmpeg executable. Preserve the installed package's LICENSE, ffmpeg.exe.LICENSE, and ffmpeg.exe.README files when distributing the binary; the README identifies its upstream build and source. A separately installed FFmpeg can be selected through INKRAIL_FFMPEG_PATH.

Inkrail uses [zip.js](https://github.com/gildas-lormeau/zip.js) under the BSD-3-Clause license to index stored archives for direct reading from Baidu.

## Reader and host libraries

- [Shaka Player](https://github.com/shaka-project/shaka-player) handles supported streams in the forum reader. See [Apache 2.0 and bundled notices](docs/licenses/shaka-player.txt).
- [pinyin-pro](https://github.com/zh-lx/pinyin-pro) supports name lookup in the dictionary. See the [MIT license](docs/licenses/pinyin-pro.txt).
- [Forge](https://github.com/digitalbazaar/forge) supports the optional HTTPS setup. See the [Forge license](docs/licenses/node-forge.txt).

## Tachiyomi extension adapter

When a compatible JDK is unavailable, setup downloads [Eclipse Temurin 17](https://github.com/adoptium/temurin17-binaries/releases/tag/jdk-17.0.21.1%2B2) into the local runtime directory. The archive retains its upstream licenses and notices. Inkrail checks its SHA-256 digest before extraction.

The adapter is built from Inkrail's [Kotlin and Java sources](scripts/tachiyomi/). Setup downloads build tools and libraries separately. The [dependency manifest](scripts/tachiyomi/dependencies.json) records exact versions and SHA-256 digests. Each library retains its upstream license and notices.

- [Kotlin, coroutines and serialization](https://github.com/JetBrains/kotlin), [OkHttp](https://github.com/square/okhttp), [Okio](https://github.com/square/okio), [Gson](https://github.com/google/gson) and [RxJava](https://github.com/ReactiveX/RxJava) provide the JVM extension interfaces with networking and serialization.
- [Android apksig](https://android.googlesource.com/platform/tools/apksig/), [apk-parser](https://github.com/hsiafan/apk-parser), [dex2jar](https://github.com/femtopedia/dex2jar) and [ASM](https://asm.ow2.io/) process APKs.
- [jsoup](https://jsoup.org/), [RE2/J](https://github.com/google/re2j), [Brotli](https://github.com/google/brotli) and [Zstandard for Kotlin](https://github.com/square/zstd-kmp) support document parsing and content decoding.
- [Protobuf-ES](https://github.com/bufbuild/protobuf-es) reads binary catalogs. [Keiyoushi packages](https://github.com/keiyoushi/extensions-source) and other third-party extensions are installed separately and retain their original licenses.
