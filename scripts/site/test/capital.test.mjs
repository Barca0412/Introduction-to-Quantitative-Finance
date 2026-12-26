// 资本：AI × 金融的融资与交易（/capital/）：数据校验、美元换算、季度走势、方向分布、活跃投资方、数字带、筛选和数据文件。
// Run with `npm run test:site`.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { capital, usd, sum, quarters, quarterOf, byTask, investors, lastYear, filterDeals, tasks } from '../../../docs/.vitepress/theme/components/capital/capital.mjs'
import { loadCapital, loadFx, CAPITAL_FILE, FX_FILE } from '../capital.mjs'

const today = '2026-12-21'
const company = (over = {}) => ({ id: 'acme', name: ['甲公司', 'Acme'], region: 'US', task: 'research', summary: ['说明', 'Summary'], ...over })
const deal = (over = {}) => ({
  id: 'acme-a', company: 'acme', type: 'equity', round: 'Series A', date: '2026-06-01', stage: 'closed',
  amount: 10000000, valuation: null, currency: 'USD', investors: ['Fund One', 'Fund Two'], lead: ['Fund One'],
  source: 'https://example.org/a', level: 'official', checked: today, ...over,
})
const fixture = (deals = [deal()], companies = [company()]) => ({ checked: today, since: '2024-01-01', companies, deals })
const fx = { '2026-06': { EUR: 1.1, CNY: 0.14 }, '2025-03': { GBP: 1.25 } }

test('bad data fails the build', () => {
  const bad = (over, pattern) => assert.throws(() => capital(fixture([deal(over)])), pattern)
  bad({ id: 'A b' }, /Invalid deal id/)
  bad({ company: 'nope' }, /unknown company/)
  bad({ type: 'loan' }, /unknown type/)
  bad({ stage: 'rumoured' }, /unknown stage/)
  bad({ level: 'blog' }, /unknown level/)
  bad({ date: '2026-02-30' }, /invalid date/)
  bad({ date: '2023-12-31' }, /date outside/)
  bad({ date: '2026-12-22' }, /date outside/)
  bad({ amount: 1.5 }, /positive whole number/)
  bad({ amount: -1 }, /positive whole number/)
  bad({ currency: 'XYZ' }, /known currency/)
  bad({ amount: null, currency: 'USD' }, /currency without an amount/)
  bad({ valuation: 5000000 }, /valuation below/)
  bad({ type: 'acquisition', acquirer: 'Big Bank', investors: [], lead: [], valuation: 50000000 }, /valuation only/)
  bad({ investors: ['A', 'A'], lead: [] }, /listed twice/)
  bad({ lead: ['Fund Three'] }, /lead investors must also be in investors/)
  bad({ type: 'acquisition', acquirer: null, investors: [], lead: [] }, /needs the acquirer/)
  bad({ acquirer: 'Big Bank' }, /acquirer only/)
  bad({ type: 'ipo' }, /investors only/)
  bad({ source: 'http://example.org' }, /https/)
  bad({ checked: '2026-12-22' }, /check date/)
  bad({ news: { key: 'k', week: '2026-51', day: today } }, /news needs/)
  bad({ note: ['只有中文'] }, /both languages/)
  assert.throws(() => capital(fixture([deal()], [company({ task: 'crypto' })])), /unknown task/)
  assert.throws(() => capital(fixture([deal()], [company({ region: 'XX' })])), /unknown region/)
  assert.throws(() => capital(fixture([deal()], [company({ summary: ['只有中文'] })])), /both languages/)
  assert.throws(() => capital(fixture([deal()], [company(), company()])), /Duplicate company/)
  assert.throws(() => capital(fixture([deal(), deal()])), /Duplicate deal id/)
  assert.throws(() => capital({ ...fixture(), since: null }), /since date/)
})

test('one event reported twice is caught', () => {
  // 同一来源、同一类型
  assert.throws(() => capital(fixture([deal(), deal({ id: 'acme-b', date: '2026-09-01' })])), /same company, source and type/)
  // 30 天内同类型、不同来源：多半是同一件事
  assert.throws(() => capital(fixture([deal(), deal({ id: 'acme-b', date: '2026-06-20', source: 'https://example.org/b' })])), /likely the same event/)
  // 写明是两笔就放行；隔得久、类型不同也放行
  assert.doesNotThrow(() => capital(fixture([deal(), deal({ id: 'acme-b', date: '2026-06-20', source: 'https://example.org/b', note: ['A 轮的追加部分', 'Extension of the Series A'] })])))
  assert.doesNotThrow(() => capital(fixture([deal(), deal({ id: 'acme-b', date: '2026-08-01', source: 'https://example.org/b' })])))
  assert.doesNotThrow(() => capital(fixture([deal(), deal({ id: 'acme-d', type: 'debt', date: '2026-06-10', source: 'https://example.org/d', investors: [], lead: [] })])))
})

test('deals come newest first, with their company', () => {
  const { deals } = capital(fixture([deal(), deal({ id: 'acme-b', date: '2025-01-05', source: 'https://example.org/b' })]))
  assert.deepEqual(deals.map((d) => d.id), ['acme-a', 'acme-b'])
  assert.equal(deals[0].companyRow.name[1], 'Acme')
  assert.deepEqual(deals[0].lead, ['Fund One'])
})

test('amounts in US dollars; debt is not counted; unknown amounts are counted apart', () => {
  assert.equal(usd(100, 'USD', '2026-06-01', fx), 100)
  assert.equal(usd(100, 'EUR', '2026-06-15', fx), 110)
  assert.equal(usd(100, 'EUR', '2026-07-01', fx), null) // 缺这个月的汇率
  assert.equal(usd(null, 'USD', '2026-06-01', fx), null)
  const rows = capital(fixture([
    deal(),
    deal({ id: 'acme-b', date: '2026-06-20', source: 'https://example.org/b', amount: 100000000, currency: 'CNY', note: ['人民币部分', 'RMB tranche'] }),
    deal({ id: 'acme-c', date: '2026-03-01', source: 'https://example.org/c', amount: null, currency: null }),
    deal({ id: 'acme-d', type: 'debt', date: '2026-06-02', source: 'https://example.org/d', amount: 50000000, investors: [], lead: [] }),
  ])).deals
  assert.deepEqual(sum(rows, fx), { total: 10000000 + 14000000, known: 2, count: 3 })
})

test('quarters run from the first to the last quarter, empty ones included', () => {
  assert.equal(quarterOf('2026-03-31'), '2026-Q1')
  assert.equal(quarterOf('2026-04-01'), '2026-Q2')
  const rows = capital(fixture([deal(), deal({ id: 'acme-b', date: '2025-03-10', source: 'https://example.org/b', amount: 8000000, currency: 'GBP' })])).deals
  const q = quarters(rows, fx, '2024-11-01', '2026-12-21')
  assert.equal(q[0].id, '2024-Q4')
  assert.equal(q.at(-1).id, '2026-Q4')
  assert.equal(q.length, 9)
  const q1 = q.find((x) => x.id === '2025-Q1')
  assert.equal(q1.count, 1)
  assert.equal(q1.byType.equity, 1)
  assert.equal(q1.total, 10000000)
  assert.equal(q.find((x) => x.id === '2025-Q2').count, 0)
})

test('task split, active investors, last twelve months and filters', () => {
  const companies = [company(), company({ id: 'payco', name: ['乙公司', 'PayCo'], task: 'payment', region: 'SG' })]
  const rows = capital(fixture([
    deal(),
    deal({ id: 'pay-a', company: 'payco', date: '2026-01-10', source: 'https://example.org/p', amount: 30000000, investors: ['Fund Two', 'Fund One'], lead: ['Fund Two'] }),
    deal({ id: 'pay-b', company: 'payco', type: 'acquisition', acquirer: 'Big Bank', date: '2024-05-01', source: 'https://example.org/q', amount: null, currency: null, investors: [], lead: [] }),
  ], companies)).deals
  const split = byTask(rows, fx)
  assert.deepEqual(split.map((x) => x.task), Object.keys(tasks))
  assert.equal(split.find((x) => x.task === 'payment').count, 2)
  assert.equal(split.find((x) => x.task === 'payment').total, 30000000)
  const top = investors(rows)
  assert.deepEqual(top.map((x) => [x.name, x.count, x.lead]), [['Fund One', 2, 1], ['Fund Two', 2, 1]])
  assert.deepEqual(top[0].companies, ['acme', 'payco'])
  const year = lastYear(rows, fx, today)
  assert.equal(year.count, 2)
  assert.equal(year.total, 40000000)
  assert.equal(year.top.deal.id, 'pay-a')
  assert.deepEqual(filterDeals(rows, { task: 'payment' }).map((d) => d.id), ['pay-a', 'pay-b'])
  assert.deepEqual(filterDeals(rows, { type: 'acquisition' }).map((d) => d.id), ['pay-b'])
  assert.deepEqual(filterDeals(rows, { region: 'US' }).map((d) => d.id), ['acme-a'])
  assert.deepEqual(filterDeals(rows, { year: '2024' }).map((d) => d.id), ['pay-b'])
  assert.equal(filterDeals(rows, {}).length, 3)
  assert.deepEqual(filterDeals(rows, { region: 'other' }, new Set(['US'])).map((d) => d.id).includes('acme-a'), false)
  assert.equal(filterDeals(rows, { region: 'other' }, new Set(['US'])).length, 2)
})

test('the data file loads, needs rates for foreign amounts and links only to news that exists', () => {
  const dir = mkdtempSync(join(tmpdir(), 'capital-'))
  const file = join(dir, 'capital.json')
  const fxFile = join(dir, 'fx.json')
  const newsFile = join(dir, 'site.json')
  writeFileSync(fxFile, JSON.stringify({ source: 'https://example.org/fx', rates: fx }))
  writeFileSync(newsFile, JSON.stringify({ weeks: [{ id: '2026-w23' }], events: [{ key: 'acme-raises', week: '2026-w23', day: '2026-06-01', zh: '甲公司融资', en: '', links: [{ name: '甲', url: 'https://example.org/n' }] }] }))
  writeFileSync(file, JSON.stringify(fixture([deal({ news: { key: 'acme-raises', week: '2026-w23', day: '2026-06-01' } })])))
  const out = loadCapital(file, newsFile, fxFile)
  assert.deepEqual(out.newsLinks.zh['acme-a'], { week: '2026-w23', day: '2026-06-01', key: 'acme-raises', id: '2026-06-01-acme-raises' })
  assert.equal(out.newsLinks.en['acme-a'], undefined) // 英文没有正文
  writeFileSync(file, JSON.stringify(fixture([deal({ currency: 'EUR', date: '2026-08-01' })])))
  assert.throws(() => loadCapital(file, newsFile, fxFile), /no EUR rate for 2026-08/)
  writeFileSync(fxFile, JSON.stringify({ source: 'https://example.org/fx', rates: { '2026-13': { EUR: 1 } } }))
  assert.throws(() => loadFx(fxFile), /bad month/)
  writeFileSync(fxFile, JSON.stringify({ source: 'https://example.org/fx', rates: { '2026-01': { USD: 1 } } }))
  assert.throws(() => loadFx(fxFile), /unknown currency USD/)
})

test('the real data file is valid', () => {
  const out = loadCapital(CAPITAL_FILE, join(tmpdir(), 'no-such-news.json'), FX_FILE)
  assert.ok(out.deals.length >= 2)
  assert.ok(capital(out).deals.every((d) => d.checked <= out.checked))
})
