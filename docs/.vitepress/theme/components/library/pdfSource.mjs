// Downloads a PDF for the reader before PDF.js itself has arrived, and hands it over while the rest
// is still coming in, so the first pages show before the whole file is here.
//
// With two places to read from (this site's copy of an arXiv paper, and arXiv), both are started and
// the first to deliver RACE_BYTES is used; the other is stopped. Which one is faster depends on where
// the reader is: the copy inside China, arXiv almost everywhere else. A place that fails just loses.

export const RACE_BYTES = 65536
const RETRY_MS = 800

/** One download: reads into `chunks` until someone listens, then passes the bytes on. */
function start(place, fetchImpl, enough, retryMs) {
  const control = new AbortController()
  const d = { place, chunks: [], loaded: 0, length: 0, done: false, error: null, listener: null, abort: () => control.abort() }
  d.ready = new Promise((resolve, reject) => {
    ;(async () => {
      const get = () => fetchImpl(place.url, { signal: control.signal })
      // No connection (an unsteady VPN, say): once more before giving up.
      const response = await get().catch(async (error) => {
        if (control.signal.aborted) throw error
        await new Promise((r) => setTimeout(r, retryMs))
        return get()
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      // An error or "are you a robot" page sent with status 200 is not the paper.
      if (/text\/html/i.test(response.headers.get('content-type') || '')) throw new Error('not a PDF')
      d.length = Number(response.headers.get('content-length')) || 0
      const reader = response.body.getReader()
      if (!enough) resolve(d)
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        d.loaded += value.byteLength
        if (d.listener) d.listener.data(value)
        else d.chunks.push(value)
        if (d.loaded >= enough) resolve(d)
      }
      if (d.length && d.loaded < d.length) throw new Error('the download was cut short')
      d.done = true
      d.listener?.done()
      resolve(d)
    })().catch((error) => { d.error = error; d.listener?.fail(error); reject(error) })
  })
  d.ready.catch(() => {})
  return d
}

/**
 * Start downloading from `places` ([{ url, from }]). Returns { ready, abort }: `ready` resolves to the
 * download that won, or rejects if every place failed.
 */
export function openPdfSource(places, { fetchImpl = (...a) => fetch(...a), raceBytes = RACE_BYTES, retryMs = RETRY_MS } = {}) {
  const downloads = places.map((place) => start(place, fetchImpl, places.length > 1 ? raceBytes : 0, retryMs))
  const ready = Promise.any(downloads.map((d) => d.ready)).then((winner) => {
    for (const d of downloads) if (d !== winner) d.abort()
    return winner
  })
  ready.catch(() => {})
  return { ready, abort: () => downloads.forEach((d) => d.abort()) }
}

/**
 * What to give PDF.js's getDocument() for a download: { params, failed }. `failed` rejects if the
 * download breaks off later. `Transport` is pdfjsLib.PDFDataRangeTransport.
 */
export function pdfDocumentSource(download, Transport, { onProgress = () => {}, fetchImpl = (...a) => fetch(...a) } = {}) {
  let fail
  const failed = new Promise((_, reject) => { fail = reject })
  failed.catch(() => {})
  const progress = () => onProgress({ done: download.loaded, total: download.length })
  progress()

  // The size is not known: PDF.js needs the whole file.
  if (!download.length) {
    const data = new Promise((resolve) => {
      const finish = () => {
        const all = new Uint8Array(download.loaded)
        let at = 0
        for (const c of download.chunks) { all.set(c, at); at += c.byteLength }
        resolve(all)
      }
      download.listener = { data: (c) => { download.chunks.push(c); progress() }, done: finish, fail }
      if (download.error) fail(download.error)
      else if (download.done) finish()
    })
    return { params: data.then((d) => ({ data: d })), failed }
  }

  const transport = new Transport(download.length, null)
  const ranges = new AbortController()
  // PDF.js asks for the parts it needs first (the index at the end of the file, say). If that fails
  // nothing is lost: the same bytes arrive with the main download.
  transport.requestDataRange = async (begin, end) => {
    try {
      const response = await fetchImpl(download.place.url, { headers: { Range: `bytes=${begin}-${end - 1}` }, signal: ranges.signal })
      if (response.status !== 206) { response.body?.cancel().catch(() => {}); return }
      const chunk = new Uint8Array(await response.arrayBuffer())
      if (chunk.byteLength === end - begin) transport.onDataRange(begin, chunk)
    } catch {
      // Arrives with the main download.
    }
  }
  transport.abort = () => { ranges.abort(); download.abort() }
  for (const c of download.chunks) transport.onDataProgressiveRead(c)
  download.chunks = []
  download.listener = {
    data: (c) => { transport.onDataProgressiveRead(c); progress() },
    done: () => transport.onDataProgressiveDone(),
    fail,
  }
  if (download.error) fail(download.error)
  else if (download.done) transport.onDataProgressiveDone()
  return { params: Promise.resolve({ range: transport }), failed }
}
