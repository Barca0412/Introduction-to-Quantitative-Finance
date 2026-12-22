<script setup>
// /library/read?f=<repository path>: one library PDF, read on the site with PDF.js (Mozilla,
// Apache-2.0) under a toolbar in the site's own style: back to the list, title, broker and date,
// pages, zoom, reproduction code, download. The PDF itself is the server's copy under /files/
// (scripts/site/library_files.mjs). On a build that does not serve the PDFs (GitHub Pages), or for
// a file it does not serve, the page sends the reader to the file on GitHub instead.
// PDF.js runs only in the browser: it is loaded in onMounted, never during the build.
//
// source="arxiv" (/arxiv/read?id=<arXiv id>): a FinPaperRadar paper, read from arXiv itself, which
// lets any site load its PDFs (CORS *), so the site neither copies nor serves them. The title and
// date come from the paper's own page on this site; the way back leads to that page.
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { withBase } from 'vitepress'
import 'pdfjs-dist/web/pdf_viewer.css'
import { data as lib } from '../../library.data.js'
import { data as reportIndex } from '../../libraryReports.data.js'
import { useI18n } from '../../i18n/index.js'
import { codeQuery, filesHref, isHosted, readerQuery } from '../../../../../scripts/site/library_files.mjs'
import { ARXIV_ID, arxivPdfUrl, paperSitePath } from '../radar/paperLinks.mjs'
import { track } from '../../analytics.js'
import { createReadTracker } from './readerTracking.mjs'
import './reader.css'

const props = defineProps({ source: { type: String, default: 'library' } })
const { t, link, isZh, code } = useI18n()
const isArxiv = props.source === 'arxiv'
const arxivId = ref('')
const arxivMeta = ref({ title: '', date: '' })

const path = ref('')
const state = ref('loading') // loading | ready | error
const pageNo = ref(1)
const pages = ref(0)
const pageInput = ref('1')
const container = ref(null)
const viewer = shallowRef(null)
const loaded = ref({ done: 0, total: 0 }) // bytes, while the PDF downloads
let doc = null
let loadingTask = null // pdf.js 6: the loading task, not the document, is what gets destroyed
let reading = null // reading events (readerTracking.mjs)
let readTimer = 0

// What the catalog knows about this file (reports), else its file name (papers).
const meta = computed(() => {
  if (isArxiv) return { title: arxivMeta.value.title || `arXiv ${arxivId.value}`, broker: '', date: arxivMeta.value.date, code: [], isReport: false }
  const p = path.value
  const report = reportIndex.items.find((it) => it.p === p)
  if (report) return { title: report.t, broker: report.b, date: report.d, code: report.c, isReport: true }
  const name = decodeURIComponentSafe(p.split('/').pop() || '').replace(/\.pdf$/i, '')
  return { title: name, broker: '', date: '', code: [], isReport: p.startsWith('资料/') }
})
const paperPage = computed(() => (arxivId.value ? withBase(paperSitePath(arxivId.value.replace(/v\d+$/, ''), code.value)) : link('/arxiv/papers')))
const fileUrl = computed(() => (isArxiv ? (arxivId.value ? arxivPdfUrl(arxivId.value) : '') : path.value ? withBase(filesHref(path.value, '/')) : ''))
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
const exitBack = () => reading?.exit('back')
const exitSource = () => reading?.exit('source')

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
  if (e.target instanceof HTMLInputElement) return
  if (e.key === 'ArrowRight' || e.key === 'PageDown') { go(pageNo.value + 1); e.preventDefault() }
  if (e.key === 'ArrowLeft' || e.key === 'PageUp') { go(pageNo.value - 1); e.preventDefault() }
}

let previousOverflow = ''
onMounted(async () => {
  if (isArxiv) {
    const id = new URLSearchParams(location.search).get('id') || ''
    if (!ARXIV_ID.test(id)) { location.replace(link('/arxiv/papers')); return }
    arxivId.value = id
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
    document.title = `${meta.value.title} | ${document.title.split(' | ').pop()}`
  }
  previousOverflow = document.documentElement.style.overflow
  document.documentElement.style.overflow = 'hidden'
  addEventListener('keydown', onKey)
  addEventListener('pagehide', onPageHide)
  reading = createReadTracker({ file: fileName.value, from: isArxiv ? 'arxiv' : 'site', track })
  try {
    const pdfjsLib = await import('pdfjs-dist')
    // The worker is copied by scripts/site/prepare_pdfjs.mjs as a .js file (the server sends .mjs
    // as a download, which browsers refuse to run); its name carries the version, which must match.
    pdfjsLib.GlobalWorkerOptions.workerSrc = withBase(`/pdfjs/pdf.worker.min.${pdfjsLib.version}.js`)
    globalThis.pdfjsLib = pdfjsLib // pdf_viewer.mjs reads it from here
    const { EventBus, PDFLinkService, PDFViewer } = await import('pdfjs-dist/web/pdf_viewer.mjs')
    const eventBus = new EventBus()
    const linkService = new PDFLinkService({ eventBus, externalLinkTarget: 2 }) // links in the PDF open in a new tab
    const v = new PDFViewer({ container: container.value, eventBus, linkService })
    linkService.setViewer(v)
    viewer.value = v
    eventBus.on('pagesinit', () => { v.currentScaleValue = innerWidth < 760 ? 'page-width' : 'auto' })
    eventBus.on('pagechanging', (e) => { pageNo.value = e.pageNumber; pageInput.value = String(e.pageNumber); reading?.page(e.pageNumber) })
    const task = (loadingTask = pdfjsLib.getDocument({
      url: fileUrl.value,
      // Chinese reports need the character maps; both ship with the site (scripts/site/prepare_pdfjs.mjs).
      cMapUrl: withBase('/pdfjs/cmaps/'),
      cMapPacked: true,
      standardFontDataUrl: withBase('/pdfjs/standard_fonts/'),
    }))
    task.onProgress = ({ loaded: done, total }) => { loaded.value = { done, total: total || 0 } }
    doc = await task.promise
    v.setDocument(doc)
    linkService.setDocument(doc)
    pages.value = doc.numPages
    state.value = 'ready'
    reading.ready(doc.numPages)
    // Reading time counts only while the page is in front.
    readTimer = setInterval(() => { if (document.visibilityState === 'visible') reading?.tick(1) }, 1000)
  } catch (error) {
    console.error('PDF reader:', error)
    state.value = 'error'
    reading?.error()
  }
})
onBeforeUnmount(() => {
  removeEventListener('keydown', onKey)
  removeEventListener('pagehide', onPageHide)
  clearInterval(readTimer)
  reading?.leave()
  document.documentElement.style.overflow = previousOverflow
  // Also stops a download still under way. An error here must not stop the page from leaving.
  loadingTask?.destroy().catch(() => {})
})
</script>

<template>
  <div class="pdf-reader">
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
        <a v-if="isArxiv" class="rd-pill rd-dl" :href="fileUrl" target="_blank" rel="noopener" @click="exitSource">{{ outLabel }}</a>
        <a v-else class="rd-pill rd-dl" :href="fileUrl" :download="fileName">{{ outLabel }}</a>
      </div>
    </header>
    <div class="rd-stage">
      <div ref="container" class="rd-scroll" tabindex="0"><div class="pdfViewer"></div></div>
      <p v-if="state === 'loading'" class="rd-msg num">{{ loadingText }}</p>
      <p v-else-if="state === 'error'" class="rd-msg">
        {{ t('resources.rdError') }}
        <a v-if="isArxiv" :href="fileUrl" target="_blank" rel="noopener" @click="exitSource">{{ outLabel }}</a>
        <a v-else :href="fileUrl" :download="fileName">{{ outLabel }}</a>
      </p>
    </div>
    <p class="rd-note">{{ isArxiv ? t('resources.rdNoteArxiv') : t('resources.rdNote') }}</p>
  </div>
</template>
