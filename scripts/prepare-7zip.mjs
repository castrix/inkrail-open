import { chmodSync, lstatSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import sevenZip from '7zip-bin'

// npm can unpack the bundled 7za as 0644 on Unix. System 7za is a bare command.
const binary = sevenZip.path7za
if (process.platform !== 'win32' && isAbsolute(binary) && !process.env.INKRAIL_7ZIP_PATH) {
  const entry = lstatSync(binary, { throwIfNoEntry: false })
  if (entry?.isFile() && !(entry.mode & 0o111)) {
    // Allow execution only for users who already have read permission.
    const mode = entry.mode & 0o777
    chmodSync(binary, mode | ((mode & 0o444) >> 2))
  }
}
