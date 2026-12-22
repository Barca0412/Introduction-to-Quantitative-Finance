// 产业专题（/industry/）的数据：data/industry/industry.json 要通过校验，坏数据要报错。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { checkIndustry } from '../../../docs/.vitepress/theme/components/industry/check.mjs'
import { VIEWS, pages, captions, route } from '../../../docs/.vitepress/theme/components/industry/industry.mjs'

const data = () => JSON.parse(readFileSync(new URL('../../../data/industry/industry.json', import.meta.url), 'utf8'))

test('industry data passes its checks and every record has a source', () => {
  const d = checkIndustry(data())
  assert.ok(d.companies.length && d.labs.length && d.applications.length && d.protocols.length)
})

test('industry data: unknown company, bad category or missing source is rejected', () => {
  const a = data(); a.applications[0].companies = ['no-such-company']
  assert.throws(() => checkIndustry(a), /application/)
  const b = data(); b.companies[0].task = 'nothing'
  assert.throws(() => checkIndustry(b), /company/)
  const c = data(); c.labs[0].source = 'ftp://x'
  assert.throws(() => checkIndustry(c), /lab/)
  const e = data(); e.companies.push({ ...e.companies[0] })
  assert.throws(() => checkIndustry(e), /id/)
})

test('industry pages: six views with names, captions and their own address', () => {
  for (const v of VIEWS) {
    assert.ok(pages[v]?.every(Boolean) && captions[v]?.every(Boolean), v)
    const file = new URL(`../../../docs${route(v)}index.md`, import.meta.url)
    assert.match(readFileSync(file, 'utf8'), new RegExp(`<IndustryPage view="${v}" />`))
    assert.match(readFileSync(new URL(`../../../docs/en${route(v)}index.md`, import.meta.url), 'utf8'), new RegExp(`view="${v}"`))
  }
})
