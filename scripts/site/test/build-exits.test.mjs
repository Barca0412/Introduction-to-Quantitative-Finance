// The site build renders every page in Node. Anything a theme module leaves open there (a
// BroadcastChannel, for one) keeps the build process alive after "build complete", and the
// deployment then waits until its time limit (2026-12-29, twice).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const theme = new URL('../../../docs/.vitepress/theme/', import.meta.url).pathname
function* sources(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = join(dir, entry.name)
    if (entry.isDirectory()) yield* sources(file)
    else if (/\.(js|mjs|ts|vue)$/.test(entry.name)) yield file
  }
}

test('a BroadcastChannel is opened in the browser only', () => {
  let found = 0
  for (const file of sources(theme)) {
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      if (!line.includes('new BroadcastChannel(')) continue
      found += 1
      assert.match(line, /typeof window !== 'undefined'/, `${file}: ${line.trim()}`)
    }
  }
  assert.ok(found > 0, 'the check looks for nothing any more; update it')
})
