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
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { withBase } from 'vitepress'
import 'pdfjs-dist/legacy/web/pdf_viewer.css'
import { data as lib } from '../../library.data.js'
import { useI18n } from '../../i18n/index.js'
import { codeQuery, coverHref, filesHref, isHosted, readerQuery } from '../../../../../scripts/site/library_files.mjs'
import { ARXIV_ID, arxivPdfUrl, paperSitePath } from '../radar/paperLinks.mjs'
import { data as arxivCopies } from '../../arxivCopies.data.js'
import { readerSource } from '../../../../../scripts/site/arxiv_copies.mjs'
import { track } from '../../analytics.js'
import { createReadTracker } from './readerTracking.mjs'
import { loadPdfEngine } from './pdfEngine.js'
import { openPdfSource, pdfDocumentSource } from './pdfSource.mjs'
import './reader.css'
import { accountMode, auth, loadAuth, signedIn } from '../../auth.js'
import LoginCover from '../auth/LoginCover.vue'
import CommentsDrawer from '../auth/CommentsDrawer.vue'
import FileDownload from './FileDownload.vue'
import { askQuota, dropLimit, limitOf } from './fileQuota.mjs'

const props = defineProps({ source: { type: String, default: 'library' } })
// 登录墙样稿：站里托管的报告和论文 PDF（不含 arXiv 的）要登录才能读（用户 12-27 定：打开就要登录）。
// 没登录时后面先放第一页的图（scripts/site/pdf_covers.mjs 生成，和登录框同时出来，不用等 PDF），上面盖 LoginCover：
// 半透明毛玻璃，看得出是真实的报告但读不了字，正中是登录表单。PDF 登录以后才下载；登录前图还在，PDF 好了换成 PDF。
// 这份 PDF 没有图（404）时照旧：PDF 在后面加载，盖同样的毛玻璃。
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
let disposed = false
// The server sent the reader back here (?limit=…, file-quota.mjs): a download that needs a yes, or
// today's most reached. readCap: how many different files may be opened a day, once that is reached.
const limit = ref('')
const readCap = ref(0)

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
const absUrl = computed(() => (isArxiv && arxivId.value ? `https://arxiv.org/abs/${arxivId.value}` : ''))
const copyNote = computed(() => {
  const s = arxivSource.value
  if (!isArxiv || s.from !== 'site' || !s.license) return null
  return { license: s.license, id: `${arxivId.value.replace(/v\d+$/, '')}v${s.version}` }
})
const fileName = computed(() => (isArxiv ? `${arxivId.value}.pdf` : path.value.split('/').pop() || 'report.pdf'))
const backUrl = computed(() => (isArxiv ? paperPage.value : link(meta.value.isReport ? '/library/' : '/library/papers')))
const backText = computed(() => (isArxiv ? t('resources.rdBackPaper') : meta.value.isReport ? t('resources.rdBackReports') : t('resources.rdBackPapers')))
const outLabel = computed(() => (isArxiv ? t('resources.rdOpenArxiv') : t('resources.rdDownload')))
const locked = computed(() => !isArxiv && auth.ready && !signedIn.value)
const lockForm = ref(null)
const coverUrl = computed(() => (!isArxiv && path.value ? withBase(coverHref(path.value, '/')) : ''))
const cover = ref('') // '' 不用图 | 'loading' 图在路上，先放一张同样大小的白纸 | 'shown'
const coverBox = ref(null) // 图的宽高，照 PDF.js 'auto'（手机 'page-width'）的算法，和 PDF 第一页放的位置一样
let coverRatio = 1.4142 // 高 / 宽；图到之前按 A4
let pdfWaits = false // PDF 还没开始下载，等登录
function fitCover() {
  const stage = container.value?.parentElement
  if (!stage || !cover.value) return
  const cw = stage.clientWidth
  let w = cw - 40 // PDF.js 两边各留 20px
  if (innerWidth >= 760) {
    w = Math.min(w, 794 * 1.25) // 'auto' 最大放到 125%：A4 宽 595pt = 794px，放到 992px
    if (coverRatio < 1) w = Math.min(w, (stage.clientHeight - 5) / coverRatio) // 横版的 'auto' 是整页放得下
  }
  coverBox.value = { width: `${Math.round(w)}px`, height: `${Math.round(w * coverRatio)}px` }
}
function showCover() {
  cover.value = 'loading'
  fitCover()
  return new Promise((done) => {
    const img = new Image()
    img.onload = () => { coverRatio = img.naturalHeight / img.naturalWidth || coverRatio; cover.value = 'shown'; fitCover(); done(true) }
    img.onerror = () => { cover.value = ''; done(false) }
    img.src = coverUrl.value
  })
}
// A guest looking at the cover hasn't tried to load a document. Keep that
// time out of loading bands and don't count leaving the cover as abandonment.
function beginTracking() {
  if (disposed || reading || locked.value || state.value === 'error') return
  const from = !isArxiv ? 'site' : arxivSource.value.from === 'site' ? 'copy' : 'arxiv'
  reading = createReadTracker({ file: fileName.value, from, track })
}
function startReading() {
  if (readTimer || !doc || !reading || locked.value) return
  reading.ready(doc.numPages)
  readTimer = setInterval(() => {
    if (!locked.value && document.visibilityState === 'visible') reading?.tick(1)
  }, 1000)
}
function pauseReading() {
  clearInterval(readTimer)
  readTimer = 0
  reading?.flush()
}
watch(locked, (now) => {
  if (now) { pauseReading(); return }
  beginTracking()
  if (pdfWaits) { pdfWaits = false; openPdf() } else startReading()
})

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
  fitCover()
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
  if (locked.value) { lockForm.value?.focus(); return }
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
  loadAuth()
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
    limit.value = limitOf(location.search)
    dropLimit()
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
  loadPdfEngine().catch(() => {}) // PDF.js 先下着（没登录也下，登录后少等一会）；出错在 openPdf 里报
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
  beginTracking()
  // 没登录、这份 PDF 有第一页的图：先放图，PDF 等登录（watch(locked)）
  // 登录上线后服务器不给没登录的人完整 PDF：先等知道登没登录，没登录就只放图（没有图时放一张白纸）。
  if (accountMode === 'live') await loadAuth()
  if (disposed) return
  if (locked.value && (coverUrl.value || accountMode === 'live')) {
    const available = coverUrl.value ? await showCover() : false
    if (disposed) return
    if ((available || accountMode === 'live') && locked.value) { pdfWaits = true; return }
  }
  await openPdf()
})

async function openPdf() {
  // The PDF and PDF.js download at the same time; neither waits for the other.
  const places = [isArxiv ? { ...arxivSource.value } : { url: fileUrl.value, from: 'site' }]
  if (isArxiv && arxivSource.value.from === 'site') places.push({ url: arxivPdfUrl(arxivId.value), from: 'arxiv', license: null })
  source = openPdfSource(places)
  const engine = loadPdfEngine()
  engine.catch(() => {}) // reported below
  try {
    const { pdfjsLib, EventBus, PDFLinkService, PDFViewer } = await engine
    if (disposed) return
    const eventBus = new EventBus()
    const linkService = new PDFLinkService({ eventBus, externalLinkTarget: 2 }) // links in the PDF open in a new tab
    const v = new PDFViewer({ container: container.value, eventBus, linkService })
    linkService.setViewer(v)
    viewer.value = v
    eventBus.on('pagesinit', () => { v.currentScaleValue = innerWidth < 760 ? 'page-width' : 'auto' })
    eventBus.on('pagechanging', (e) => { pageNo.value = e.pageNumber; pageInput.value = String(e.pageNumber); if (!locked.value) reading?.page(e.pageNumber) })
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
      if (!isArxiv || places.length < 2 || !other || disposed) throw error
      console.warn('PDF reader: the download failed, trying the other source', error)
      loadingTask?.destroy().catch(() => {})
      loaded.value = { done: 0, total: 0 }
      source = openPdfSource([other])
      doc = await open(source)
    }
    if (disposed) return
    v.setDocument(doc)
    linkService.setDocument(doc)
    pages.value = doc.numPages
    state.value = 'ready'
    startReading()
  } catch (error) {
    if (disposed) return
    // Not handed out because today's reading is at its most: say so, not "could not be shown".
    if (!isArxiv) {
      const quota = await askQuota(fileUrl.value)
      if (disposed) return
      if (quota?.file?.read === 'read_cap') { readCap.value = quota.read_per_day; state.value = 'readcap'; return }
    }
    console.error('PDF reader:', error)
    state.value = 'error'
    reading?.error(error)
    // An arXiv paper this page cannot show opens as arXiv's own PDF instead (the reader is in its own tab).
    if (isArxiv && outUrl.value) location.replace(outUrl.value)
  }
}
onBeforeUnmount(() => {
  disposed = true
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
          <button type="button" :aria-label="t('resources.rdPrev')" :disabled="locked || pageNo <= 1" @click="go(pageNo - 1)">‹</button>
          <span class="rd-pageno num">
            <input v-model="pageInput" :disabled="locked || !pages" inputmode="numeric" :aria-label="t('resources.rdPageLabel')" @change="go(Number(pageInput))" @keydown.enter="go(Number(pageInput))" />
            <span>/ {{ pages || '–' }}</span>
          </span>
          <button type="button" :aria-label="t('resources.rdNext')" :disabled="locked || !pages || pageNo >= pages" @click="go(pageNo + 1)">›</button>
        </div>
        <div class="rd-seg rd-zoom" role="group" :aria-label="t('resources.rdZoom')">
          <button type="button" :disabled="locked || !pages" :aria-label="t('resources.rdZoomOut')" @click="zoom(1 / 1.2)">−</button>
          <button type="button" :disabled="locked || !pages" class="rd-fit" @click="fit">{{ t('resources.rdFit') }}</button>
          <button type="button" :disabled="locked || !pages" :aria-label="t('resources.rdZoomIn')" @click="zoom(1.2)">+</button>
        </div>
        <a v-for="c in meta.code" :key="c" class="rd-pill rd-code" :href="link('/library/code') + codeQuery(c)"><i class="rd-dot" aria-hidden="true"></i><span>{{ t('resources.libReproCode') }}</span></a>
        <button type="button" class="rd-pill rd-fs" :aria-pressed="full" :aria-label="full ? t('resources.rdFullExit') : t('resources.rdFull')" @click="toggleFull">
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path :d="full ? 'M6 1v5H1M10 1v5h5M6 15v-5H1M10 15v-5h5' : 'M1 6V1h5M15 6V1h-5M1 10v5h5M15 10v5h-5'" fill="none" stroke="currentColor" stroke-width="1.6" /></svg>
          <span>{{ full ? t('resources.rdFullExit') : t('resources.rdFull') }}</span>
        </button>
        <CommentsDrawer button-class="rd-pill rd-comments" />
        <button v-if="locked" type="button" class="rd-pill rd-dl" :aria-label="t('auth.downloadLocked')" @click="lockForm?.focus()"><span class="rd-dl-long">{{ t('auth.downloadLocked') }}</span><span class="rd-dl-short">{{ t('resources.rdDownload') }}</span></button>
        <FileDownload v-else-if="!isArxiv" :url="fileUrl" :name="fileName" btn-class="rd-pill rd-dl" :label="outLabel" :reason="limit" />
        <a v-else-if="absUrl" class="rd-pill rd-dl" :href="absUrl" target="_blank" rel="noopener" @click="exitSource">{{ outLabel }}</a>
      </div>
    </header>
    <div class="rd-stage" :class="{ 'rd-has-cover': cover }">
      <div ref="container" class="rd-scroll" :class="{ 'rd-locked': locked }" tabindex="0" :inert="locked || undefined"><div class="pdfViewer"></div></div>
      <!-- 第一页的图，放在 PDF 第一页的位置；PDF 渲染好以后撤掉 -->
      <img v-if="cover === 'shown' && state !== 'ready'" class="rd-cover" :src="coverUrl" :style="coverBox" alt="" aria-hidden="true" />
      <div v-else-if="cover === 'loading'" class="rd-cover" :style="coverBox" aria-hidden="true"></div>
      <!-- 没登录：后面是真实的报告，盖一层半透明毛玻璃，正中是登录表单 -->
      <LoginCover v-if="locked" ref="lockForm" :title="meta.isReport ? t('auth.lockReportTitle') : t('auth.lockPaperTitle')" :lead="pages ? t('auth.lockLead', { n: pages }) : t('auth.lockLeadNoPages')" />
      <p v-if="state === 'loading' && !cover" class="rd-msg num">{{ loadingText }}</p>
      <p v-else-if="state === 'error' && !locked" class="rd-msg">
        {{ t('resources.rdError') }}
        <a v-if="isArxiv" :href="outUrl" target="_blank" rel="noopener" @click="exitSource">{{ outLabel }}</a>
        <FileDownload v-else :url="fileUrl" :name="fileName" :label="outLabel" />
      </p>
      <p v-else-if="state === 'readcap'" class="rd-msg"><span v-for="(s, i) in t('resources.fqReadCap', { n: readCap }).split(/(?<=。)|(?<=\.)\s+/)" :key="i" class="fq-line">{{ s }}</span> <a :href="link('/contact')">{{ t('resources.fqContact') }}</a></p>
    </div>
    <p v-if="copyNote" class="rd-note">
      {{ t('resources.rdNoteCopyA') }}<a :href="`https://arxiv.org/abs/${copyNote.id}`" target="_blank" rel="noopener">arXiv:{{ copyNote.id }}</a>{{ t('resources.rdNoteCopyB') }}<a :href="copyNote.license.href" target="_blank" rel="noopener license">{{ copyNote.license.label }}</a>{{ t('resources.rdNoteCopyC') }}
    </p>
    <p v-else class="rd-note">{{ isArxiv ? t('resources.rdNoteArxiv') : t('resources.rdNote') }}</p>
  </div>
</template>

<style>
/* 登录墙样稿：没登录时报告停在第一屏不能滚，上面盖 LoginCover（半透明毛玻璃 + 登录表单） */
.rd-scroll.rd-locked { overflow: hidden; }
/* 第一页的图：和 PDF.js 放第一页的位置一样（PDF.js 打开后把第一页滚到顶上贴边、居中、小圆角、白底）；超出阅读区的部分切掉 */
.rd-stage.rd-has-cover { overflow: hidden; }
.rd-cover { position: absolute; inset-block-start: 0; inset-inline-start: 50%; transform: translateX(-50%); display: block; max-inline-size: none; border-radius: var(--fig-radius); background: #fff; pointer-events: none; }
/* 阅读器里的 button 默认没有底色和边框（.pdf-reader button），这两个要压过它 */
.pdf-reader .rd-comments { border: 1px solid var(--control); }
.pdf-reader .rd-comments:hover { border-color: var(--ink); }
.pdf-reader button.rd-dl { background: var(--ink); color: var(--bg); }
.pdf-reader button.rd-dl:hover { background: var(--ink-hover); }
.rd-dl-short { display: none; }
@media (max-width: 760px) { .rd-dl-long { display: none; } .rd-dl-short { display: inline; } .pdf-reader .rd-comments { padding-inline: 12px; } }
</style>
