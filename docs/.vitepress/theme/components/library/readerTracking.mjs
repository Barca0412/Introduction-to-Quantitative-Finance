// Reading events for the on-site PDF reader (PdfReader.vue), sent through analytics.js's track().
// Every event names the file and where the PDF came from (from: 'arxiv' arXiv itself, 'copy' this
// site's copy of an arXiv paper, 'site' a library PDF on this site's server), so a visit
// reads as: paper page -> reader-ready -> reader-progress 25/50/... -> reader-time 2m -> reader-exit.
//
// Privacy, as for the rest of the site's analytics: nothing about the visitor, no text typed;
// progress and time are sent only when a mark is first crossed, never page by page or second by second.
//
//   reader-ready     { file, from, pages, load }  the PDF is on screen; load = how long it took, as a band
//   reader-error     { file, from, load }         it could not be shown
//   reader-abandon   { file, from, waited }       the reader left before the PDF was on screen
//   reader-progress  { file, from, pct }          furthest page reached, 25 / 50 / 75 / 100 % of the way
//   reader-time      { file, from, t }            time with the page in front, 30s / 2m / 5m / 10m
//   reader-exit      { file, from, via }          'back': left by the back link; 'source': opened the PDF at its
//                                                 source in a new tab (sent once; the reader stays open)
// Leaving by the back link before the PDF is on screen counts as reader-abandon (with via: 'back').

export const READ_MARKS = [25, 50, 75, 100]
export const TIME_MARKS = [30, 120, 300, 600] // seconds

const LOAD_BANDS = [[2, '<2s'], [5, '2-5s'], [15, '5-15s'], [60, '15-60s']]

/** How long something took, as a coarse band ('<2s' … '>60s'). */
export function loadBand(ms) {
  const s = Math.max(0, Number(ms) || 0) / 1000
  for (const [limit, label] of LOAD_BANDS) if (s < limit) return label
  return '>60s'
}

/** 30 -> '30s', 120 -> '2m'. */
export const timeLabel = (s) => (s < 60 ? `${s}s` : `${Math.round(s / 60)}m`)

/** Share of the way through a document, 0–100: page 1 is 0, the last page is 100. */
export function progressPct(page, pages) {
  if (!(pages > 1)) return 0
  return Math.round(((Math.min(page, pages) - 1) / (pages - 1)) * 100)
}

/**
 * One reading session. `track(name, data)` sends an event; `now()` gives milliseconds.
 * Calls after the reader has left (exit/leave) are ignored, and each mark is sent once.
 */
export function createReadTracker({ file, from, track, now = () => Date.now() }) {
  const base = { file: String(file || '').slice(0, 120), from }
  const started = now()
  let pages = 0
  let ready = false
  let failed = false
  let done = false
  let maxPage = 1
  let seconds = 0
  const sentPct = new Set()
  const sentTime = new Set()
  let sentSource = false
  const send = (name, extra) => { if (!done) track(name, { ...base, ...extra }) }

  return {
    /** The PDF is now loaded from elsewhere (the site's copy failed; arXiv is tried next). */
    setFrom(src) {
      base.from = src
    },
    ready(pageCount) {
      if (ready || failed || done) return
      ready = true
      pages = pageCount
      send('reader-ready', { pages, load: loadBand(now() - started) })
    },
    error() {
      if (ready || failed || done) return
      failed = true
      send('reader-error', { load: loadBand(now() - started) })
    },
    page(n) {
      if (!ready || done || !(n > maxPage)) return
      maxPage = n
      const pct = progressPct(maxPage, pages)
      for (const mark of READ_MARKS) {
        if (pct >= mark && !sentPct.has(mark)) {
          sentPct.add(mark)
          send('reader-progress', { pct: mark })
        }
      }
    },
    /** Add visible reading time (seconds); call only while the page is in front. */
    tick(s = 1) {
      if (!ready || done) return
      seconds += s
      for (const mark of TIME_MARKS) {
        if (seconds >= mark && !sentTime.has(mark)) {
          sentTime.add(mark)
          send('reader-time', { t: timeLabel(mark) })
        }
      }
    },
    exit(via) {
      if (done) return
      if (via === 'source') {
        if (!sentSource) send('reader-exit', { via })
        sentSource = true
        return
      }
      if (!ready && !failed) send('reader-abandon', { waited: loadBand(now() - started), via })
      else send('reader-exit', { via })
      done = true
    },
    /** The page is going away: if the PDF never showed, that is an abandoned load. */
    leave() {
      if (done) return
      if (!ready && !failed) send('reader-abandon', { waited: loadBand(now() - started) })
      done = true
    },
  }
}
