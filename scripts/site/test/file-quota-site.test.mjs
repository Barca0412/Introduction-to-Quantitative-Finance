// The site's side of the daily download counts (docs/.vitepress/theme/components/library/fileQuota.mjs, 12-31).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { askQuota, downloadHref, limitOf } from '../../../docs/.vitepress/theme/components/library/fileQuota.mjs'

const file = '/files/%E8%B5%84%E6%96%99/a.pdf'

test('download buttons mark the address, and pay=1 only once the reader said yes', () => {
  assert.equal(downloadHref(file), file + '?download=1')
  assert.equal(downloadHref(file, true), file + '?download=1&pay=1')
  assert.equal(downloadHref(file + '?v=2'), file + '?v=2&download=1')
  assert.equal(downloadHref(''), '')
})

test('only the four reasons the server sends are read from the address', () => {
  assert.equal(limitOf('?f=x&limit=confirm'), 'confirm')
  assert.equal(limitOf('?limit=read_cap'), 'read_cap')
  assert.equal(limitOf('?limit=<script>'), '')
  assert.equal(limitOf(''), '')
})

test('the site asks what pressing would do, and just downloads when it cannot tell', async () => {
  let asked = ''
  const answer = { file: { download: 'confirm' }, cost: 5, balance: 995 }
  const ok = await askQuota(file, { fetchImpl: async (url) => { asked = url; return { ok: true, json: async () => answer } } })
  assert.deepEqual(ok, answer)
  assert.equal(asked, '/api/v1/files/quota?f=' + encodeURIComponent(file + '?download=1'))
  assert.equal(await askQuota(file, { fetchImpl: async () => ({ ok: false, status: 404 }) }), null)
  assert.equal(await askQuota(file, { fetchImpl: async () => { throw new Error('offline') } }), null)
  assert.equal(await askQuota(file, { fetchImpl: async () => ({ ok: true, json: async () => ({ error: 'x' }) }) }), null)
})
