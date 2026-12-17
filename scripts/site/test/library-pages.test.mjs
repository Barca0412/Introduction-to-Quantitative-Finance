// When the library pages last changed (scripts/site/library_pages.mjs). Run with `npm run test:site`.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { libraryPageContents, librarySources } from '../library_pages.mjs'
import { pageDates } from '../page_dates.mjs'

const BEFORE = '2026-12-12T10:00:00.000Z'
const NOW = '2026-12-19T10:00:00.000Z'
const sources = (extra = {}) => ({
  reports: { groups: ['A'], items: [{ t: 'report' }] },
  papers: { files: { groups: [], items: [] }, journals: { sources: [], items: [] } },
  overseas: { categories: [], items: [], research: { sources: [], items: [{ t: 'old' }] } },
  conferences: { papers: null, dashboards: null },
  ...extra,
})

test('only the library pages whose own list changed get a new date, in every language', () => {
  const first = pageDates(libraryPageContents(['zh', 'en'], sources()), null, BEFORE)
  assert.deepEqual([...first.keys()].sort(), ['/en/library/', '/en/library/conferences', '/en/library/overseas', '/en/library/papers',
    '/library/', '/library/conferences', '/library/overseas', '/library/papers'])
  const more = sources({ overseas: { categories: [], items: [], research: { sources: [], items: [{ t: 'new' }, { t: 'old' }] } } })
  const next = pageDates(libraryPageContents(['zh', 'en'], more), Object.fromEntries(first), NOW)
  assert.deepEqual([...next].filter(([, v]) => v.d === NOW).map(([path]) => path).sort(), ['/en/library/overseas', '/library/overseas'])
})

test('a new collection time alone, or which build serves the PDFs, is not a change', () => {
  const dir = mkdtempSync(join(tmpdir(), 'library-pages-'))
  const write = (generated) => { for (const f of ['site.json', 'dashboard.json']) writeFileSync(join(dir, f), JSON.stringify({ generated, items: [1] })) }
  write(BEFORE)
  const before = librarySources(dir)
  write(NOW)
  const after = librarySources(dir)
  assert.deepEqual(after.conferences, before.conferences)
  assert.deepEqual(after.conferences.papers, { items: [1] })
  assert.ok(after.reports.items.length && after.reports.items.every((it) => it.p && !('u' in it) && !('h' in it)))
})
