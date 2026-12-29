import { test } from 'node:test'
import assert from 'node:assert/strict'
import { universeMatches, poolKey } from '../core.mjs'
import { query } from '../queries.mjs'
import { fixture } from './fixture.mjs'

test('a stock pool matches however it is written', () => {
  const u = [{ market: { zh: '中国 A 股', en: 'China A-shares' }, assets: { zh: '中证 1000 指数成分股', en: 'CSI 1000 index constituents' } }]
  for (const w of ['CSI1000', 'csi 1000', '中证1000', '中证 1000', 'S&P 500, CSI 1000']) assert.ok(universeMatches(u, w), w)
  assert.ok(!universeMatches(u, 'CSI 300'))
  assert.ok(!universeMatches(u, 'S&P 500'))
  assert.ok(!universeMatches([], 'CSI 1000'), 'a paper without a reading of its data never matches')
  assert.ok(universeMatches(undefined, undefined))
  assert.equal(poolKey('沪深300'), poolKey('CSI 300'))
  assert.equal(poolKey('标普 500'), poolKey('S&P500'))
})

test('search_meetings lists every session of its matches and filters by session', async () => {
  const { get } = fixture()
  const all = await query(get, 'search_meetings', {})
  assert.deepEqual(all.sessions, [{ session: 'AI', talks: 1 }])
  assert.equal((await query(get, 'search_meetings', { session: 'ai' })).total, 1)
  assert.equal((await query(get, 'search_meetings', { session: 'banking' })).total, 0)
})

test('search_meetings group_by session returns the whole program at once', async () => {
  const { get } = fixture()
  const r = await query(get, 'search_meetings', { group_by: 'session' })
  assert.equal(r.total, 1)
  assert.equal(r.sessions[0].session, 'AI')
  assert.equal(r.sessions[0].talks[0].title, 'Do LLMs price options?')
})

test('a pool number is matched whole: CSI 100 is not CSI 1000', async () => {

  const u = [{ assets: { en: 'CSI 1000 constituents' }, market: { zh: '中国 A 股' } }]
  assert.equal(universeMatches(u, '中证100'), false)
  assert.equal(universeMatches(u, 'CSI1000'), true)
  assert.equal(universeMatches(u, '沪深300, 中证 1000'), true)
  assert.equal(universeMatches([{ assets: { zh: 'S&P 500 成分股' } }], '标普500'), true)
})
