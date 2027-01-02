// The hosted endpoint answers with everything the data source carries, as the command line does:
// the breakdown of a paper, the paper index and the file applications are kept in.
// Run with `npm --prefix agent test`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { SignJWT, generateKeyPair, createLocalJWKSet, exportJWK } from 'jose'
import { createApp } from '../http.mjs'
import { createUsageLog } from '../usage.mjs'
import { createAuth, resourceOf } from '../auth.mjs'
import { createPoints } from '../points.mjs'
import { createCoverage } from '../coverage.mjs'
import { createApplications } from '../applications.mjs'
import { query } from '../queries.mjs'
import { P, fixture } from './fixture.mjs'

const ISSUER = 'https://auth.example.test/oidc'
const key = await generateKeyPair('ES384')
const keySet = createLocalJWKSet({ keys: [{ ...(await exportJWK(key.publicKey)), kid: 'k1', alg: 'ES384' }] })
const sign = sub => new SignJWT({ client_id: 'test-client' }).setProtectedHeader({ alg: 'ES384', kid: 'k1' })
  .setIssuer(ISSUER).setAudience(resourceOf('/mcp')).setSubject(sub).setIssuedAt().setExpirationTime('1h').sign(key.privateKey)

const study = { type: 'method', question_zh: '大模型能挖因子吗', question_en: 'Can LLMs mine alphas?',
  results: [{ table: 'Table 2', dataset: 'CSI 300', metric: 'IC', ours: '0.061', baseline: 'GP', baseline_value: '0.042', better: 'higher' }] }
const INDEX = { version: 1, counts: { papers: 2, screened: 1, listed: 1, studied: 0 }, scope: { conferences: { KDD: '2025-2026' }, outside: 'Anything else.' },
  papers: [{ t: 'LLM Alpha Mining Agents', s: 'arXiv radar', y: 2026, a: '2601.00001', st: 'listed', ds: 'papers', id: '2601.00001' },
    { t: 'Image Segmentation at Scale', s: 'KDD', y: 2025, d: '10.9999/kdd.8', st: 'screened' }] }

async function start(t, { index } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'radar-hosted-'))
  const { get } = fixture({ studies: { [P.mining.id]: study } })
  writeFileSync(join(dir, 'coverage-index.json.gz'), gzipSync(JSON.stringify(INDEX)))
  writeFileSync(join(dir, 'broken.json.gz'), gzipSync('{"scope":{"a":1},"papers":[{"t":"x"},]}'))
  get.coverage = createCoverage(join(dir, index || 'coverage-index.json.gz'), { log: () => {} })
  get.applications = createApplications({ file: join(dir, 'applications.json') })
  const auth = createAuth({ mode: 'optional', issuer: ISSUER, stateDir: dir }, { keySet })
  const server = http.createServer(createApp(get, { usage: createUsageLog(), auth, points: createPoints({ stateDir: dir }) }))
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  t.after(() => new Promise(done => { server.closeAllConnections(); server.close(done) }))
  const base = 'http://127.0.0.1:' + server.address().port
  const call = async (name, args, token) => {
    const r = await fetch(base + '/api/v1/' + name, { method: 'POST', headers: { 'content-type': 'application/json', ...(token && { authorization: 'Bearer ' + token }) }, body: JSON.stringify(args) })
    return { status: r.status, body: await r.json() }
  }
  return { get, dir, call }
}

test('get_paper over the hosted endpoint carries the breakdown the command line gives', async t => {
  const { get, call } = await start(t)
  const direct = await query(get, 'get_paper', { id: P.mining.id })
  const hosted = await call('get_paper', { id: P.mining.id })
  assert.equal(direct.has_study, true)
  assert.equal(hosted.status, 200)
  assert.equal(hosted.body.has_study, true)
  assert.deepEqual(hosted.body.study, direct.study)
})

test('check_papers over the hosted endpoint reads the paper index', async t => {
  const { call } = await start(t)
  const checked = await call('check_papers', { papers: ['LLM Alpha Mining Agents', 'A paper nobody listed'] })
  assert.equal(checked.status, 200)
  assert.equal(checked.body.index_loaded, true)
  assert.deepEqual(checked.body.results.map(r => r.status), ['listed', 'not_in_index'])
})

test('an application made over the hosted endpoint is kept in the applications file', async t => {
  const { dir, call } = await start(t)
  const asked = await call('request_quota', { what: 'points', reason: 'Reviewing three conference years for a survey paper.', purpose: 'review_or_paper', amount: 100 }, await sign('user_a'))
  assert.equal(asked.status, 200)
  assert.equal(asked.body.received, true)
  const kept = readFileSync(join(dir, 'applications.json'), 'utf8')
  assert.ok(kept.includes(asked.body.application.id))
})

test('a paper index that is configured but cannot be loaded fails the call, and the call is not charged', async t => {
  for (const index of ['not-there.json.gz', 'broken.json.gz']) {
    const { dir, call } = await start(t, { index })
    const token = await sign('user_a')
    const checked = await call('check_papers', { papers: ['LLM Alpha Mining Agents'] }, token)
    assert.equal(checked.status, 503, index)                       // the service's fault, not the caller's
    const paid = await call('search_papers', { q: 'llm' }, token)
    assert.equal(paid.status, 200)
    // The ledger on disk: the gift less the one call that worked, and no call left open.
    const ledger = JSON.parse(readFileSync(join(dir, 'points.json'), 'utf8'))
    assert.equal(ledger.accounts.user_a.spent, 1)
    assert.equal(ledger.accounts.user_a.calls, 1)
    assert.equal(ledger.pending, undefined)
  }
})
