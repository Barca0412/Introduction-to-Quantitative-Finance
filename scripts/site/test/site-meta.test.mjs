// The home page's library numbers (siteMeta.data.js) must match what the library page lists
// (library.data.js), including the PDFs kept outside Git. Run with `npm run test:site`.
import test from 'node:test'
import assert from 'node:assert/strict'
import siteMeta from '../../../docs/.vitepress/theme/siteMeta.data.js'
import { reportCatalog, paperCatalog } from '../../../docs/.vitepress/theme/library.data.js'

test('home page report and paper counts match the library page', () => {
  const meta = siteMeta.load()
  assert.equal(meta.reports.count, reportCatalog().items.length)
  assert.equal(meta.papers.count, paperCatalog().items.length)
})
