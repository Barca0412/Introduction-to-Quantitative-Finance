// Reproduction links in the library (scripts/site/library_repro.mjs, data/library/repro.yaml).
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadRepro, reproByReport } from '../library_repro.mjs'
import { renderPage, TEXT } from '../gen_library.mjs'
import { ROOT } from '../lib.mjs'

const YAML = `items:
  - strategy: RSRS择时指标
    section: 择时
    code: 资料/研报复现代码/择时/RSRS择时指标
    reports: [资料/卖方金工研报/研报复现/择时/a.pdf, 资料/卖方金工研报/研报复现/择时/b.pdf]
  - strategy: 没有研报的策略
    section: 因子构建
    code: 资料/研报复现代码/因子构建/x
    source: https://example.com/x
    reports: []
`
const file = () => { const f = join(mkdtempSync(join(tmpdir(), 'repro-')), 'repro.yaml'); writeFileSync(f, YAML); return f }

test('every report of a reproduction links to its code page', () => {
  const map = reproByReport(file())
  assert.equal(map.size, 2)
  const [r] = map.get('资料/卖方金工研报/研报复现/择时/a.pdf')
  assert.equal(r.strategy, 'RSRS择时指标')
  assert.equal(r.code, '资料/研报复现代码/择时/RSRS择时指标')
  assert.match(r.codeUrl, /^https:\/\/quant\.hfthnu\.com\/library\/code\?d=%E8%B5%84%E6%96%99\/%E7%A0%94%E6%8A%A5%E5%A4%8D%E7%8E%B0%E4%BB%A3%E7%A0%81\//)
  assert.equal(loadRepro(file()).items.length, 2)
  assert.deepEqual(loadRepro(join(tmpdir(), 'no-such-repro.yaml')).items, [])
})

test('the reports page shows a "复现代码" link after a reproduced report only', () => {
  const pdfs = ['a.pdf', 'c.pdf'].map((n) => join(ROOT, '资料', '卖方金工研报', '研报复现', '择时', n))
  const page = renderPage(TEXT.zh, { title: 't', description: 'd', intro: 'i' }, pdfs, 2, reproByReport(file()))
  const lines = page.split('\n').filter((l) => l.startsWith('- ['))
  assert.match(lines.find((l) => l.includes('[a]')), / · \[复现代码\]\(https:\/\/quant\.hfthnu\.com\/library\/code\?d=/)
  assert.doesNotMatch(lines.find((l) => l.includes('[c]')), /复现代码/)
})
