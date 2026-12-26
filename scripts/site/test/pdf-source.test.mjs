import test from 'node:test'
import assert from 'node:assert/strict'
import { openPdfSource, pdfDocumentSource } from '../../../docs/.vitepress/theme/components/library/pdfSource.mjs'

const wait = (ms) => new Promise((r) => setTimeout(r, ms))

/** A fetch whose places answer with `size` bytes in 1000-byte pieces, one every `every` ms. */
function fakeFetch(places, log = []) {
  return async (url, { signal, headers } = {}) => {
    const p = places[url]
    log.push([url, headers?.Range || 'all'])
    if (p.status) return { ok: false, status: p.status, headers: new Headers() }
    if (headers?.Range) {
      const [a, b] = headers.Range.slice(6).split('-').map(Number)
      return { ok: true, status: 206, headers: new Headers(), arrayBuffer: async () => new Uint8Array(b - a + 1).buffer }
    }
    let sent = 0
    const body = new ReadableStream({
      async pull(c) {
        await wait(p.every)
        if (signal.aborted) { p.aborted = true; return c.error(new Error('aborted')) }
        if (p.breakAt && sent >= p.breakAt) return c.error(new TypeError('network'))
        if (sent >= p.size) return c.close()
        sent += 1000
        c.enqueue(new Uint8Array(1000).fill(p.fill || 1))
      },
    })
    return { ok: true, status: 200, headers: new Headers({ 'content-type': p.type || 'application/pdf', ...(p.noLength ? {} : { 'content-length': String(p.size) }) }), body }
  }
}
class Transport {
  constructor(length) { this.length = length; this.got = 0; this.finished = false; this.ranges = [] }
  onDataProgressiveRead(c) { this.got += c.byteLength }
  onDataProgressiveDone() { this.finished = true }
  onDataRange(begin, c) { this.ranges.push([begin, c.byteLength]) }
}
const two = [{ url: 'copy', from: 'site' }, { url: 'arxiv', from: 'arxiv' }]

test('two places: the faster one is read, the other is stopped, no byte is lost', async () => {
  const places = { copy: { size: 20000, every: 15 }, arxiv: { size: 20000, every: 1 } }
  const fetchImpl = fakeFetch(places)
  const won = await openPdfSource(two, { fetchImpl, raceBytes: 5000 }).ready
  assert.equal(won.place.from, 'arxiv')
  const { params } = pdfDocumentSource(won, Transport, { fetchImpl })
  const { range } = await params
  await wait(120)
  assert.equal(range.length, 20000)
  assert.equal(range.got, 20000)
  assert.equal(range.finished, true)
  assert.equal(places.copy.aborted, true)
  await range.requestDataRange(1000, 3000)
  assert.deepEqual(range.ranges, [[1000, 2000]])
})

test('a place that fails, or sends a web page, loses; all failing rejects', async () => {
  const missing = fakeFetch({ copy: { status: 404 }, arxiv: { size: 3000, every: 1 } })
  assert.equal((await openPdfSource(two, { fetchImpl: missing }).ready).place.from, 'arxiv') // also: smaller than the race
  const page = fakeFetch({ copy: { size: 3000, every: 5 }, arxiv: { size: 3000, every: 1, type: 'text/html; charset=utf-8' } })
  assert.equal((await openPdfSource(two, { fetchImpl: page }).ready).place.from, 'site')
  const none = fakeFetch({ copy: { status: 404 }, arxiv: { status: 503 } })
  await assert.rejects(openPdfSource(two, { fetchImpl: none }).ready)
})

test('one place: ready before the first bytes; a download that breaks off is reported', async () => {
  const fetchImpl = fakeFetch({ a: { size: 9000, every: 2, breakAt: 3000 } })
  const won = await openPdfSource([{ url: 'a' }], { fetchImpl }).ready
  assert.equal(won.loaded, 0)
  await assert.rejects(pdfDocumentSource(won, Transport, { fetchImpl }).failed, /network/)
})

test('no connection the first time: tried once more', async () => {
  const inner = fakeFetch({ a: { size: 3000, every: 1 } })
  let calls = 0
  const flaky = (...a) => (++calls === 1 ? Promise.reject(new TypeError('Failed to fetch')) : inner(...a))
  assert.equal((await openPdfSource([{ url: 'a' }], { fetchImpl: flaky, retryMs: 1 }).ready).length, 3000)
  const dead = () => { calls += 1; return Promise.reject(new TypeError('Failed to fetch')) }
  calls = 0
  await assert.rejects(openPdfSource([{ url: 'a' }], { fetchImpl: dead, retryMs: 1 }).ready)
  assert.equal(calls, 2)
})

test('size unknown: PDF.js gets the whole file', async () => {
  const fetchImpl = fakeFetch({ a: { size: 4000, every: 1, noLength: true, fill: 7 } })
  const won = await openPdfSource([{ url: 'a' }], { fetchImpl }).ready
  const { data } = await pdfDocumentSource(won, Transport, { fetchImpl }).params
  assert.equal(data.length, 4000)
  assert.ok(data.every((b) => b === 7))
})
