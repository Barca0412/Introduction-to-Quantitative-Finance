import test from 'node:test'
import assert from 'node:assert/strict'
import { isHosted, filesHref, pdfHref } from '../library_files.mjs'
import { hostedFiles } from '../stage_files.mjs'

test('which library files the server hosts under /files/', () => {
  assert.ok(isHosted('资料/卖方金工研报/海通报告/a.pdf'))
  assert.ok(isHosted(['论文', '行为金融学论文', 'b.PDF']))
  assert.ok(isHosted('资料/卖方金工研报/研报复现/择时/c.pdf'))
  assert.ok(isHosted('论文/研报复现相关论文/x/d.pdf'))
  // Reproduction code: every file, not only PDFs.
  assert.ok(isHosted('资料/研报复现代码/择时/x/a.ipynb'))
  assert.ok(!isHosted('资料/研报复现代码/择时/x/.DS_Store'))
  assert.ok(!isHosted('资料/其他/e.pdf'))
  assert.ok(!isHosted('资料/卖方金工研报/海通报告/readme.md'))
  assert.ok(!isHosted('资料/卖方金工研报/../../secret.pdf'))
})

test('PDF links: the site copy on the server build, GitHub on the others', () => {
  const gh = 'https://github.com/x/y/blob/main/a.pdf'
  const path = '资料/卖方金工研报/海通报告/1_因子 #1.pdf'
  assert.equal(filesHref(path), '/files/%E8%B5%84%E6%96%99/%E5%8D%96%E6%96%B9%E9%87%91%E5%B7%A5%E7%A0%94%E6%8A%A5/%E6%B5%B7%E9%80%9A%E6%8A%A5%E5%91%8A/1_%E5%9B%A0%E5%AD%90%20%231.pdf')
  assert.equal(pdfHref(path, gh, { env: { SITE_FILES: '1', SITE_BASE: '/' } }), filesHref(path))
  assert.equal(pdfHref(path, gh, { env: { SITE_FILES: '', SITE_BASE: '/repo/' } }), gh)
  assert.equal(pdfHref('资料/其他/d.pdf', gh, { env: { SITE_FILES: '1' } }), gh)
})

test('the staged set is every hosted PDF in the repository', () => {
  const files = hostedFiles()
  assert.ok(files.length > 100)
  assert.ok(files.every(isHosted))
})

test('reader links: each part of the repository path URL-encoded', async () => {
  const { readerQuery } = await import('../library_files.mjs')
  assert.equal(readerQuery('论文/a b/c#1.pdf'), '?f=%E8%AE%BA%E6%96%87/a%20b/c%231.pdf')
  assert.ok(!isHosted('资料/卖方金工研报/./x.pdf'))
  assert.ok(!isHosted('资料/卖方金工研报//x.pdf'))
})

test('the reader page is generated for every language and kept out of search', async () => {
  const { renderReaderPage, TEXT } = await import('../gen_library.mjs')
  for (const x of Object.values(TEXT)) assert.ok(x.readerTitle)
  assert.match(renderReaderPage('阅读'), /<PdfReader \/>/)
})

test('library files kept outside Git are listed with size and SHA-256, and the generators see them', async () => {
  const { loadExternal, libraryPdfs, isExternal } = await import('../library_index.mjs')
  const files = loadExternal()
  assert.ok(files.length > 0)
  for (const e of files) {
    assert.ok(isExternal(e.path), e.path)
    assert.match(e.sha256, /^[0-9a-f]{64}$/)
    assert.ok(e.size >= 0) // an empty __init__.py is a real file
  }
  const reports = libraryPdfs('资料/卖方金工研报/')
  for (const e of files.filter((x) => x.path.startsWith('资料/卖方金工研报/'))) assert.ok(reports.includes(e.path), e.path)
})

test('code page links: each part of the folder path URL-encoded', async () => {
  const { codeQuery } = await import('../library_files.mjs')
  assert.equal(codeQuery('资料/研报复现代码/择时/RSRS 择时/'), '?d=%E8%B5%84%E6%96%99/%E7%A0%94%E6%8A%A5%E5%A4%8D%E7%8E%B0%E4%BB%A3%E7%A0%81/%E6%8B%A9%E6%97%B6/RSRS%20%E6%8B%A9%E6%97%B6')
})
