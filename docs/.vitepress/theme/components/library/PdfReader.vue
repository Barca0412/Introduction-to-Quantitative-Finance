<script setup>
// /library/read?f=<repository path>: one library PDF, read on the site with PDF.js (Mozilla,
// Apache-2.0) under a toolbar in the site's own style: back to the list, title, broker and date,
// pages, zoom, reproduction code, download. The PDF itself is the server's copy under /files/
// (scripts/site/library_files.mjs). On a build that does not serve the PDFs (GitHub Pages), or for
// a file it does not serve, the page sends the reader to the file on GitHub instead.
// PDF.js runs only in the browser: it is loaded in onMounted, never during the build.
// The reader fills the window below the site's own navigation, which stays in view; the full-screen
// button gives it the whole screen (the browser's full screen where it has one, else the window).
//
// source="arxiv" (/arxiv/read?id=<arXiv id>): a FinPaperRadar paper, read from arXiv itself, which
// lets any site load its PDFs (CORS *). Papers whose own license allows it (Creative Commons) also
// have a copy under /files/arxiv/ (scripts/site/arxiv_copies.mjs): the main site starts
// both and reads whichever answers first (pdfSource.mjs): the copy inside China, arXiv in most other
// places. The title and date come from the paper's own page on this site; the way back leads to that page.
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { withBase } from 'vitepress'
import 'pdfjs-dist/legacy/web/pdf_viewer.css'
import { data as lib } from '../../library.data.js'
import { useI18n } from '../../i18n/index.js'
import { codeQuery, filesHref, isHosted, readerQuery } from '../../../../../scripts/site/library_files.mjs'
import { ARXIV_ID, arxivPdfUrl, paperSitePath } from '../radar/paperLinks.mjs'
import { data as arxivCopies } from '../../arxivCopies.data.js'
import { readerSource } from '../../../../../scripts/site/arxiv_copies.mjs'
import { track } from '../../analytics.js'
import { createReadTracker } from './readerTracking.mjs'
import { loadPdfEngine } from './pdfEngine.js'
import { openPdfSource, pdfDocumentSource } from './pdfSource.mjs'
import './reader.css'

const props = defineProps({ source: { type: String, default: 'library' } })
const { t, link, isZh, code } = useI18n()
const isArxiv = props.source === 'arxiv'
const arxivId = ref('')
const arxivMeta = ref({ title: '', date: '' })
const arxivSource = ref({ url: '', from: 'arxiv', license: null }) // where this arXiv paper loads from

const path = ref('')
const state = ref('loading') // loading | ready | error
const pageNo = ref(1)
const pages = ref(0)
const pageInput = ref('1')
const container = ref(null)
const viewer = shallowRef(null)
const loaded = ref({ done: 0, total: 0 }) // bytes, while the PDF downloads
const reportIndex = shallowRef({ items: [] }) // the report catalog: library files only, an arXiv paper does not wait for it
let doc = null
let source = null // the PDF's download (pdfSource.mjs)
let loadingTask = null // pdf.js 6: the loading task, not the document, is what gets destroyed
let reading = null // reading events (readerTracking.mjs)
let readTimer = 0

// What the catalog knows about this file (reports), else its file name (papers).
const meta = computed(() => {
  if (isArxiv) return { title: arxivMeta.value.title || `arXiv ${arxivId.value}`, broker: '', date: arxivMeta.value.date, code: [], isReport: false }
  const p = path.value
  const report = reportIndex.value.items.find((it) => it.p === p)
  if (report) return { title: report.t, broker: report.b, date: report.d, code: report.c, isReport: true }
  const name = decodeURIComponentSafe(p.split('/').pop() || '').replace(/\.pdf$/i, '')
  return { title: name, broker: '', date: '', code: [], isReport: p.startsWith('资料/') }
})
const paperPage = computed(() => (arxivId.value ? withBase(paperSitePath(arxivId.value.replace(/v\d+$/, ''), code.value)) : link('/arxiv/papers')))
// The PDF the viewer loads; for arXiv papers the "open on arXiv" link always goes to arXiv itself.
const fileUrl = computed(() => (isArxiv ? arxivSource.value.url : path.value ? withBase(filesHref(path.value, '/')) : ''))
const outUrl = computed(() => (isArxiv ? (arxivId.value ? arxivPdfUrl(arxivId.value) : '') : fileUrl.value))
const copyNote = computed(() => {
  const s = arxivSource.value
  if (!isArxiv || s.from !== 'site' || !s.license) return null
  return { license: s.license, id: `${arxivId.value.replace(/v\d+$/, '')}v${s.version}` }
})
const fileName = computed(() => (isArxiv ? `${arxivId.value}.pdf` : path.value.split('/').pop() || 'report.pdf'))
const backUrl = computed(() => (isArxiv ? paperPage.value : link(meta.value.isReport ? '/library/' : '/library/papers')))
const backText = computed(() => (isArxiv ? t('resources.rdBackPaper') : meta.value.isReport ? t('resources.rdBackReports') : t('resources.rdBackPapers')))
const outLabel = computed(() => (isArxiv ? t('resources.rdOpenArxiv') : t('resources.rdDownload')))

/** Title and date of an arXiv paper, read from its page on this site (no request if it has none). */
async function loadArxivMeta() {
  try {
    const response = await fetch(paperPage.value)
    if (!response.ok) return
    const page = new DOMParser().parseFromString(await response.text(), 'text/html')
    const title = page.querySelector('.pp-title')?.textContent?.trim() || ''
    const date = page.querySelector('.pp-meta')?.textContent?.split('·')[0]?.trim() || ''
    arxivMeta.value = { title, date }
    if (title) document.title = `${title} | ${document.title.split(' | ').pop()}`
  } catch {
    // The reader works without the title.
  }
}
const zhLang = (text) => (!isZh.value && /[㐀-鿿]/.test(text) ? 'zh' : undefined)

const mb = (bytes) => (bytes / 1048576).toFixed(1)
const loadingText = computed(() => {
  const { done, total } = loaded.value
  if (!done) return t('resources.rdLoading')
  return total > done ? t('resources.rdLoadingOf', { done: mb(done), total: mb(total) }) : t('resources.rdLoadingMb', { done: mb(done) })
})

function onPageHide() { reading?.leave() }
function onVisibility() { if (document.visibilityState === 'hidden') reading?.flush() }
const exitBack = () => reading?.exit('back')
const exitSource = () => reading?.exit('source')

// Where the page's own content starts: below the site's header and the section bar under it (and any
// notice above the page), all of which change height with the window; and above the tab bar phones
// have at the bottom. The page itself does not scroll while the reader is open.
const root = ref(null)
const full = ref(false)
function place() {
  const header = document.querySelector('.Layout > header')
  const start = root.value?.parentElement?.getBoundingClientRect().top || 0
  const top = Math.max(0, start, header ? header.getBoundingClientRect().bottom : 0)
  const tabs = document.querySelector('.tab-bar')
  const shown = tabs && getComputedStyle(tabs).position === 'fixed' && tabs.getBoundingClientRect().height > 0
  root.value?.style.setProperty('--rd-top', `${top}px`)
  root.value?.style.setProperty('--rd-bottom', `${shown ? Math.max(0, innerHeight - tabs.getBoundingClientRect().top) : 0}px`)
}
function refit() {
  place()
  const v = viewer.value
  if (v && ['auto', 'page-width', 'page-fit'].includes(v.currentScaleValue)) v.currentScaleValue = v.currentScaleValue
}
async function toggleFull() {
  const el = root.value
  if (!full.value) {
    full.value = true
    if (el?.requestFullscreen) await el.requestFullscreen().catch(() => {}) // iPhone: the window only
  } else {
    full.value = false
    if (document.fullscreenElement) await document.exitFullscreen().catch(() => {})
  }
  requestAnimationFrame(refit)
}
function onFullscreenChange() {
  // Esc, or the browser's own control, left full screen.
  if (!document.fullscreenElement && full.value) { full.value = false; requestAnimationFrame(refit) }
}

function decodeURIComponentSafe(s) {
  try { return decodeURIComponent(s) } catch { return s }
}

function go(n) {
  if (!viewer.value || !pages.value) return
  viewer.value.currentPageNumber = Math.min(pages.value, Math.max(1, Math.round(n) || 1))
  pageInput.value = String(viewer.value.currentPageNumber)
}
function zoom(factor) {
  if (!viewer.value) return
  viewer.value.currentScale = Math.min(4, Math.max(0.3, viewer.value.currentScale * factor))
}
function fit() {
  if (viewer.value) viewer.value.currentScaleValue = 'page-width'
}
function onKey(e) {
  if (e.key === 'Escape' && full.value && !document.fullscreenElement) { toggleFull(); return }
  if (e.target instanceof HTMLInputElement) return
  if (e.key === 'ArrowRight' || e.key === 'PageDown') { go(pageNo.value + 1); e.preventDefault() }
  if (e.key === 'ArrowLeft' || e.key === 'PageUp') { go(pageNo.value - 1); e.preventDefault() }
}

let previousOverflow = ''
let bodySize = null
onMounted(async () => {
  if (isArxiv) {
    const id = new URLSearchParams(location.search).get('id') || ''
    if (!ARXIV_ID.test(id)) { location.replace(link('/arxiv/papers')); return }
    arxivId.value = id
    arxivSource.value = readerSource({
      id, copy: arxivCopies[id.replace(/v\d+$/, '')], hosting: lib.hosting,
      filesUrl: (p) => withBase(filesHref(p, '/')),
    })
    loadArxivMeta()
  } else {
    const f = new URLSearchParams(location.search).get('f') || ''
    path.value = f
    if (!f || !isHosted(f)) { location.replace(backUrl.value); return }
    if (!lib.hosting) {
      // This build does not serve the files (GitHub Pages): the main site's reader.
      location.replace(`${lib.siteOrigin}/library/read${readerQuery(f)}`)
      return
    }
    const site = document.title.split(' | ').pop()
    document.title = `${meta.value.title} | ${site}`
    import('../../libraryReports.data.js').then((m) => {
      reportIndex.value = m.data
      document.title = `${meta.value.title} | ${site}`
    }).catch(() => {}) // the file name stays as the title
  }
  // The PDF and PDF.js download at the same time; neither waits for the other.
  const places = [isArxiv ? { ...arxivSource.value } : { url: fileUrl.value, from: 'site' }]
  if (isArxiv && arxivSource.value.from === 'site') places.push({ url: arxivPdfUrl(arxivId.value), from: 'arxiv', license: null })
  source = openPdfSource(places)
  const engine = loadPdfEngine()
  engine.catch(() => {}) // reported below
  previousOverflow = document.documentElement.style.overflow
  document.documentElement.style.overflow = 'hidden'
  place()
  // The section bar and notices above the page can appear after this (hydration, late styles); the
  // page's body then grows, so placing again on every size change keeps the reader below them.
  bodySize = new ResizeObserver(() => place())
  bodySize.observe(document.body)
  addEventListener('resize', refit)
  document.addEventListener('fullscreenchange', onFullscreenChange)
  addEventListener('keydown', onKey)
  addEventListener('pagehide', onPageHide)
  document.addEventListener('visibilitychange', onVisibility)
  // from: 'site' a library PDF, 'copy' this site's copy of an arXiv paper, 'arxiv' arXiv itself
  reading = createReadTracker({ file: fileName.value, from: !isArxiv ? 'site' : arxivSource.value.from === 'site' ? 'copy' : 'arxiv', track })
  try {
    const { pdfjsLib, EventBus, PDFLinkService, PDFViewer } = await engine
    if (!reading) return // left meanwhile
    const eventBus = new EventBus()
    const linkService = new PDFLinkService({ eventBus, externalLinkTarget: 2 }) // links in the PDF open in a new tab
    const v = new PDFViewer({ container: container.value, eventBus, linkService })
    linkService.setViewer(v)
    viewer.value = v
    eventBus.on('pagesinit', () => { v.currentScaleValue = innerWidth < 760 ? 'page-width' : 'auto' })
    eventBus.on('pagechanging', (e) => { pageNo.value = e.pageNumber; pageInput.value = String(e.pageNumber); reading?.page(e.pageNumber) })
    const open = async (opened) => {
      const download = await opened.ready
      if (isArxiv) {
        arxivSource.value = download.place
        reading?.setFrom(download.place.from === 'site' ? 'copy' : 'arxiv')
      }
      const { params, failed } = pdfDocumentSource(download, pdfjsLib.PDFDataRangeTransport, { onProgress: (p) => { loaded.value = p } })
      const task = (loadingTask = pdfjsLib.getDocument({
        ...(await Promise.race([params, failed])),
        // Chinese reports need the character maps; both ship with the site (scripts/site/prepare_pdfjs.mjs).
        cMapUrl: withBase('/pdfjs/cmaps/'),
        cMapPacked: true,
        standardFontDataUrl: withBase('/pdfjs/standard_fonts/'),
      }))
      return Promise.race([task.promise, failed])
    }
    try {
      doc = await open(source)
    } catch (error) {
      // One place broke off part way: the other one, if there is one.
      const other = places.find((p) => p.url !== arxivSource.value.url)
      if (!isArxiv || places.length < 2 || !other || !reading) throw error
      console.warn('PDF reader: the download failed, trying the other source', error)
      loadingTask?.destroy().catch(() => {})
      loaded.value = { done: 0, total: 0 }
      source = openPdfSource([other])
      doc = await open(source)
    }
    if (!reading) return
    v.setDocument(doc)
    linkService.setDocument(doc)
    pages.value = doc.numPages
    state.value = 'ready'
    reading.ready(doc.numPages)
    // Reading time counts only while the page is in front.
    readTimer = setInterval(() => { if (document.visibilityState === 'visible') reading?.tick(1) }, 1000)
  } catch (error) {
    if (!reading) return // left before it was shown
    console.error('PDF reader:', error)
    state.value = 'error'
    reading.error(error)
  }
})
onBeforeUnmount(() => {
  bodySize?.disconnect()
  removeEventListener('resize', refit)
  document.removeEventListener('fullscreenchange', onFullscreenChange)
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
  removeEventListener('keydown', onKey)
  removeEventListener('pagehide', onPageHide)
  document.removeEventListener('visibilitychange', onVisibility)
  clearInterval(readTimer)
  reading?.leave()
  reading = null
  source?.abort()
  document.documentElement.style.overflow = previousOverflow
  // Also stops a download still under way. An error here must not stop the page from leaving.
  loadingTask?.destroy().catch(() => {})
})
</script>

<template>
  <div ref="root" class="pdf-reader" :class="{ 'rd-full': full }">
    <header class="rd-bar">
      <a class="rd-back" :href="backUrl" @click="exitBack"><i class="rd-dot" aria-hidden="true"></i><span>{{ backText }}</span></a>
      <div class="rd-title">
        <h1 :lang="zhLang(meta.title)">{{ meta.title }}</h1>
        <p v-if="meta.broker || meta.date || pages">
          <span v-if="meta.broker" lang="zh">{{ meta.broker }}</span>
          <span v-if="meta.date" class="num">{{ meta.date }}</span>
          <span v-if="pages" class="num">{{ t('resources.rdPages', { n: pages }) }}</span>
        </p>
      </div>
      <div class="rd-tools">
        <div class="rd-seg" role="group" :aria-label="t('resources.rdPageLabel')">
          <button type="button" :aria-label="t('resources.rdPrev')" :disabled="pageNo <= 1" @click="go(pageNo - 1)">‹</button>
          <span class="rd-pageno num">
            <input v-model="pageInput" inputmode="numeric" :aria-label="t('resources.rdPageLabel')" @change="go(Number(pageInput))" @keydown.enter="go(Number(pageInput))" />
            <span>/ {{ pages || '–' }}</span>
          </span>
          <button type="button" :aria-label="t('resources.rdNext')" :disabled="!pages || pageNo >= pages" @click="go(pageNo + 1)">›</button>
        </div>
        <div class="rd-seg rd-zoom" role="group" :aria-label="t('resources.rdZoom')">
          <button type="button" :aria-label="t('resources.rdZoomOut')" @click="zoom(1 / 1.2)">−</button>
          <button type="button" class="rd-fit" @click="fit">{{ t('resources.rdFit') }}</button>
          <button type="button" :aria-label="t('resources.rdZoomIn')" @click="zoom(1.2)">+</button>
        </div>
        <a v-for="c in meta.code" :key="c" class="rd-pill rd-code" :href="link('/library/code') + codeQuery(c)"><i class="rd-dot" aria-hidden="true"></i><span>{{ t('resources.libReproCode') }}</span></a>
        <button type="button" class="rd-pill rd-fs" :aria-pressed="full" :aria-label="full ? t('resources.rdFullExit') : t('resources.rdFull')" @click="toggleFull">
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path :d="full ? 'M6 1v5H1M10 1v5h5M6 15v-5H1M10 15v-5h5' : 'M1 6V1h5M15 6V1h-5M1 10v5h5M15 10v5h-5'" fill="none" stroke="currentColor" stroke-width="1.6" /></svg>
          <span>{{ full ? t('resources.rdFullExit') : t('resources.rdFull') }}</span>
        </button>
        <a v-if="!isArxiv" class="rd-pill rd-dl" :href="fileUrl" :download="fileName">{{ outLabel }}</a>
      </div>
    </header>
    <div class="rd-stage">
      <div ref="container" class="rd-scroll" tabindex="0"><div class="pdfViewer"></div></div>
      <p v-if="state === 'loading'" class="rd-msg num">{{ loadingText }}</p>
      <p v-else-if="state === 'error'" class="rd-msg">
        {{ t('resources.rdError') }}
        <a v-if="isArxiv" :href="outUrl" target="_blank" rel="noopener" @click="exitSource">{{ outLabel }}</a>
        <a v-else :href="fileUrl" :download="fileName">{{ outLabel }}</a>
      </p>
    </div>
    <p v-if="copyNote" class="rd-note">
      {{ t('resources.rdNoteCopyA') }}<a :href="`https://arxiv.org/abs/${copyNote.id}`" target="_blank" rel="noopener">arXiv:{{ copyNote.id }}</a>{{ t('resources.rdNoteCopyB') }}<a :href="copyNote.license.href" target="_blank" rel="noopener license">{{ copyNote.license.label }}</a>{{ t('resources.rdNoteCopyC') }}
    </p>
    <p v-else class="rd-note">{{ isArxiv ? t('resources.rdNoteArxiv') : t('resources.rdNote') }}</p>
  </div>
</template>
