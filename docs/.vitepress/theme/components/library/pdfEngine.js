// Loads PDF.js for the reader: the library, its viewer and the worker, all at the same time.
// The legacy build: the standard one calls functions only the newest browsers have
// (Map.prototype.getOrInsertComputed, say) and fails at once in a browser a few versions behind.
import { withBase } from 'vitepress'
import { version } from 'pdfjs-dist/package.json'

let engine = null

/** The PDF.js modules. Safe to call early (a link to the reader is being pointed at) and again. */
export function loadPdfEngine() {
  if (engine) return engine
  // Copied by scripts/site/prepare_pdfjs.mjs, as a .js file, under /assets/, which the server lets
  // browsers keep for a year; the version is in the name and must match the library's.
  const workerSrc = withBase(`/assets/pdf.worker.legacy.min.${version}.js`)
  // PDF.js would ask for it only once everything else is here, so it is fetched now and handed over
  // as a blob. If that fails, PDF.js loads it by its address.
  const worker = fetch(workerSrc)
    .then((r) => (r.ok ? r.blob() : null))
    .then((b) => (b ? URL.createObjectURL(new Blob([b], { type: 'text/javascript' })) : workerSrc))
    .catch(() => workerSrc)
  engine = Promise.all([import('./pdfEngineModules.js'), worker]).then(([m, src]) => {
    m.pdfjsLib.GlobalWorkerOptions.workerSrc = src
    return m
  })
  engine.catch(() => { engine = null }) // a failed download can be tried again
  return engine
}

const READER = /\/(arxiv|library)\/read$/
let installed = false

/** Start loading the reader when someone points at, touches or focuses a link to it. */
export function warmReaderOnIntent(loadReader) {
  if (installed || typeof document === 'undefined') return
  installed = true
  const types = ['pointerover', 'touchstart', 'focusin']
  const onIntent = (event) => {
    const a = event.target?.closest?.('a[href]')
    if (!a || a.origin !== location.origin || !READER.test(a.pathname)) return
    for (const type of types) document.removeEventListener(type, onIntent, true)
    loadReader().catch(() => {})
    loadPdfEngine().catch(() => {})
  }
  for (const type of types) document.addEventListener(type, onIntent, { capture: true, passive: true })
}
