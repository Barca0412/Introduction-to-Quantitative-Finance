import test from 'node:test'
import assert from 'node:assert/strict'
import { copyAllowed, licenseOf, readerSource } from '../arxiv_copies.mjs'

test('only Creative Commons and CC0 papers may be copied', () => {
  assert.deepEqual(licenseOf('http://creativecommons.org/licenses/by/4.0/'), { code: 'cc-by-4.0', label: 'CC BY 4.0', href: 'https://creativecommons.org/licenses/by/4.0/', nc: false })
  assert.equal(licenseOf('http://creativecommons.org/licenses/by-nc-nd/4.0/').label, 'CC BY-NC-ND 4.0')
  assert.equal(licenseOf('http://creativecommons.org/licenses/by-nc-sa/4.0/').nc, true)
  assert.equal(licenseOf('http://creativecommons.org/publicdomain/zero/1.0/').label, 'CC0 1.0')
  assert.equal(licenseOf('http://creativecommons.org/licenses/by-sa/3.0/').label, 'CC BY-SA 3.0')
  for (const no of ['http://arxiv.org/licenses/nonexclusive-distrib/1.0/', 'http://arxiv.org/licenses/assumed-1991-2003/', '', undefined, 'https://example.com/licenses/by/4.0/']) {
    assert.equal(copyAllowed(no), false, String(no))
  }
})

test('the Chinese pages of the main site read the copy; everything else reads arXiv', () => {
  const copy = { v: 2, l: 'http://creativecommons.org/licenses/by/4.0/' }
  const filesUrl = (p) => `/files/${p}`
  const site = readerSource({ id: '2612.16415', copy, hosting: true, zh: true, filesUrl })
  assert.equal(site.url, '/files/arxiv/2612.16415.pdf')
  assert.equal(site.from, 'site')
  assert.equal(site.version, 2)
  assert.equal(site.license.label, 'CC BY 4.0')
  for (const opts of [{ zh: false, hosting: true, copy }, { zh: true, hosting: false, copy }, { zh: true, hosting: true, copy: undefined },
    { zh: true, hosting: true, copy: { v: 1, l: 'http://arxiv.org/licenses/nonexclusive-distrib/1.0/' } }]) {
    const s = readerSource({ id: '2612.16415', filesUrl, ...opts })
    assert.deepEqual([s.url, s.from], ['https://arxiv.org/pdf/2612.16415', 'arxiv'])
  }
})

test('the copies list as the reader reads it', async () => {
  const { copiesById } = await import('../arxiv_copies.mjs')
  assert.deepEqual(copiesById({ files: [{ id: '2201.07998', version: 3, license: 'L', path: 'arxiv/2201.07998.pdf', size: 1, sha256: 'x' }] }), { '2201.07998': { v: 3, l: 'L' } })
  assert.deepEqual(copiesById(null), {})
})
