import { realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/** True when `url` (import.meta.url) is the file node was started with, also when it
 *  was started through a symlink, as a server's `current` directory is. */
export function isEntry(url) {
  try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(url)) } catch { return false }
}
