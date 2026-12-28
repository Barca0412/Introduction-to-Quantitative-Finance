// Reading events for the on-site PDF reader (PdfReader.vue), sent through analytics.js's track().
// Every event names the file and where the PDF came from (from: 'arxiv' arXiv itself, 'copy' this
// site's copy of an arXiv paper, 'site' a library PDF on this site's server), so a visit
// reads as: paper page -> reader-ready -> reader-progress 25/50/... -> reader-time 2m -> reader-exit.
//
// Privacy, as for the rest of the site's analytics: nothing about the visitor, no text typed;
// progress and time are sent only when a mark is first crossed. Which pages were read, for how long and in
// what order goes out as one short line per stretch of reading (reader-pages), not as an event per page.
//
//   reader-ready     { file, from, pages, load }  the PDF is on screen; load = how long it took, as a band
//   reader-error     { file, from, load, why }    it could not be shown; why = the kind of error ('TypeError')
//   reader-abandon   { file, from, waited }       the reader left before the PDF was on screen
//   reader-progress  { file, from, pct }          furthest page reached, 25 / 50 / 75 / 100 % of the way
//   reader-time      { file, from, t }            time with the page in front, 30s / 2m / 5m / 10m
//   reader-pages     { file, from, view, seq, trail, secs }
//                    trail = every page turned to, in order, with the seconds on it: '1:32 2:45 3:0 1:10'
//                    (0 = passed in under a second). secs = their total. A long read sends several
//                    (seq 1, 2, …): join the trails, the last page may go on in the next. view = a random
//                    tag for this opening of the file, also on reader-ready, so the two can be matched.
//   reader-exit      { file, from, via }          'back': left by the back link; 'source': opened the PDF at its
//                                                 source in a new tab (sent once; the reader stays open)
// Leaving by the back link before the PDF is on screen counts as reader-abandon (with via: 'back').

export const READ_MARKS = [25, 50, 75, 100]
export const TIME_MARKS = [30, 120, 300, 600] // seconds

const TRAIL_CHARS = 360 // Umami keeps 500 characters of a value
const TRAIL_EVERY = 120 // seconds of reading between two reader-pages events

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
export function createReadTracker({ file, from, track, now = () => Date.now(), view = Math.random().toString(36).slice(2, 8) }) {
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
  // reader-pages: the page in view and the stretch not sent yet
  let page = 1
  let stay = 0
  let trail = []
  let secs = 0
  let seq = 0
  let lastPage = 0 // last page in the trail, across events
  let sinceSent = 0
  const closePage = () => {
    if (stay > 0 || page !== lastPage) {
      const last = trail[trail.length - 1]
      if (last && last[0] === page) last[1] += stay
      else trail.push([page, stay])
      lastPage = page
      secs += stay
    }
    stay = 0
  }
  const trailText = () => trail.map(([p, s]) => `${p}:${s}`).join(' ')
  const flush = () => {
    if (!ready || done) return
    if (!seq && !trail.length && page === 1 && !stay) return // opened and closed at once
    closePage()
    sinceSent = 0
    if (!trail.length) return
    seq += 1
    send('reader-pages', { view, seq, trail: trailText(), secs })
    trail = []
    secs = 0
  }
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
      send('reader-ready', { pages, view, load: loadBand(now() - started) })
    },
    error(cause) {
      if (ready || failed || done) return
      failed = true
      // The kind of error only: messages can hold addresses.
      send('reader-error', { load: loadBand(now() - started), why: String(cause?.name || 'unknown').slice(0, 40) })
    },
    page(n) {
      if (!ready || done || !(n >= 1)) return
      if (n !== page) {
        closePage()
        page = n
        if (trailText().length > TRAIL_CHARS) flush()
      }
      if (!(n > maxPage)) return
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
      stay += s
      sinceSent += s
      if (sinceSent >= TRAIL_EVERY) flush()
      for (const mark of TIME_MARKS) {
        if (seconds >= mark && !sentTime.has(mark)) {
          sentTime.add(mark)
          send('reader-time', { t: timeLabel(mark) })
        }
      }
    },
    /** Send the pages read so far (the page went to the background, say). */
    flush,
    exit(via) {
      if (done) return
      if (via === 'source') {
        if (!sentSource) send('reader-exit', { via })
        sentSource = true
        return
      }
      flush()
      if (!ready && !failed) send('reader-abandon', { waited: loadBand(now() - started), via })
      else send('reader-exit', { via })
      done = true
    },
    /** The page is going away: if the PDF never showed, that is an abandoned load. */
    leave() {
      if (done) return
      flush()
      if (!ready && !failed) send('reader-abandon', { waited: loadBand(now() - started) })
      done = true
    },
  }
}
