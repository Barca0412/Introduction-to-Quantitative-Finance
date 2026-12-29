// Custom Umami events. The tracker itself is injected by config.ts only when a
// website ID is configured; without it window.umami never exists and every call
// here is a no-op (local dev, forks, ad-blocked visitors).
//
// What is sent: which site content, which external host, which feature was used; the words typed into
// the site's search boxes (12-30, the platform's decision), clipped to 60 characters. Never other free-form
// input (comments, requests, forms) and nothing about the visitor; a signed-in reader is tied to the
// session by the account id only (identify below), never the address.

const REPO = 'github.com/barca0412/introduction-to-quantitative-finance'
const MAX_VALUE = 120

export function track(name, data) {
  try {
    if (typeof window !== 'undefined' && window.umami && typeof window.umami.track === 'function') {
      window.umami.track(name, data)
    }
  } catch {
    // Analytics must never break the page.
  }
}

const clip = (value) => String(value || '').slice(0, MAX_VALUE)

function fileName(url) {
  try {
    return clip(decodeURIComponent(url.pathname.split('/').pop() || ''))
  } catch {
    return clip(url.pathname.split('/').pop())
  }
}

// One event per click, picked by what the link points at.
export function classifyLink(href, origin) {
  let url
  try {
    url = new URL(href, origin)
  } catch {
    return null
  }
  if (!/^https?:$/.test(url.protocol)) return null
  const host = url.hostname.toLowerCase()
  const path = url.pathname.toLowerCase()
  const full = `${host}${path}`

  if (path.endsWith('.pdf')) return ['pdf-open', { file: fileName(url) }]
  // Any other file the site serves: data and code published with papers, downloads from the code viewer (12-30)
  if (url.origin === origin && path.startsWith('/files/')) return ['file-download', { file: fileName(url), ext: extOf(path) }]
  // An arXiv paper opened in the site's reader (/arxiv/read?id=…, any language or base): counted as before, by file name.
  if (url.origin === origin && /\/arxiv\/read$/.test(path) && url.searchParams.get('id')) return ['pdf-open', { file: clip(`${url.searchParams.get('id')}.pdf`) }]
  if (host === 'huggingface.co' && path.startsWith('/datasets/')) return ['dataset-open', { target: 'huggingface' }]
  if (full.startsWith(`${REPO}/releases`)) return ['dataset-open', { target: 'github-release' }]
  if (full.startsWith(REPO)) {
    if (/\/tree\/[^/]+\/docs\/tutorials\/[^/]+\/code/.test(path)) return ['code-open', { lecture: clip(path.split('/docs/tutorials/')[1]?.split('/')[0]) }]
    // /owner/repo[/section/...] -> 'repo', 'blob', 'tree', 'stargazers', 'discussions', ...
    return ['github-click', { target: clip(path.split('/').filter(Boolean)[2] || 'repo') }]
  }
  if (url.origin !== origin) return ['outbound', { host: clip(host) }]
  return null
}

function extOf(path) {
  const m = path.match(/\.([a-z0-9]{1,8})$/)
  return m ? m[1] : 'none'
}

// The part of the site a page belongs to, for search and filter events: the first two parts of the
// address without the language, e.g. library/scholars, arxiv/papers, capital.
export function areaOf(path) {
  return clip(String(path || '').replace(/^\/en(?=\/|$)/, '').split('/').filter(Boolean).slice(0, 2).join('/').replace(/\.html$/, '') || 'home')
}

// Once per page view: `key` names what is counted once (reset on every route change).
let once = new Set()
export function trackOnce(name, data, key = name) {
  if (once.has(key)) return
  once.add(key)
  track(name, data)
}

function onClick(event) {
  const target = event.target
  if (!target?.closest) return
  // 深浅色 and the language menu (12-30)
  if (target.closest('.theme-switch')) {
    track('theme-toggle', { to: document.documentElement.classList.contains('dark') ? 'light' : 'dark' })
    return
  }
  const lang = target.closest('.lang-menu a[hreflang]')
  if (lang && lang.getAttribute('aria-current') !== 'true') track('lang-switch', { to: clip(lang.getAttribute('hreflang')) })
  // Filters are toggle buttons (aria-pressed) in the page's lists; once per page and part of the site.
  // Not the ones in dialogs, forms, the header, the personal page or the save button: those are settings.
  // A filter panel that opens as a dialog on phones says data-area, so it still counts.
  const toggle = target.closest('button[aria-pressed]')
  const marked = toggle?.closest('[data-area]')
  if (toggle && !toggle.closest('.save-reading, [data-no-track]') && (marked || (!toggle.closest('[role="dialog"], [aria-modal], form, header')
    && !/^\/(?:en\/)?(?:account|agent)(?:\/|$)/.test(window.location.pathname)))) {
    const area = marked?.getAttribute('data-area') || areaOf(window.location.pathname)
    trackOnce('filter', { area }, 'filter:' + area)
    return
  }
  const link = target.closest('a[href]')
  if (!link) return
  let hit = classifyLink(link.getAttribute('href'), window.location.origin)
  if (!hit && link.hasAttribute('download')) {
    const url = new URL(link.getAttribute('href'), window.location.origin)
    hit = ['file-download', { file: fileName(url), ext: extOf(url.pathname.toLowerCase()) }]
  }
  if (hit) track(hit[0], hit[1])
}

// Search boxes (any input type=search on the site, 12-30): what was typed, once the reader stops for a
// second and has typed at least two characters; the same words once per page. `data-results` on the box
// (the number of matches the page shows) says whether anything was found; `data-area` overrides the part
// of the site. Boxes marked data-no-track are left out (the Agent page's try-it box has its own events).
let searchTimer
let searched = new Set()
export function resultBand(n) {
  if (n === null || n === undefined || n === '' || !Number.isFinite(Number(n))) return 'unknown'
  const v = Number(n)
  return v === 0 ? '0' : v < 10 ? '1-9' : '10+'
}
function sendSearch(target) {
  const q = target.value.replace(/\s+/g, ' ').trim().slice(0, 60)
  if ([...q].length < 2) return
  const area = clip(target.getAttribute('data-area') || areaOf(window.location.pathname))
  if (searched.has(area + '|' + q)) return
  searched.add(area + '|' + q)
  track('search', { area, q, results: resultBand(target.getAttribute('data-results')) })
}
function onInput(event) {
  const target = event.target
  if (!(target instanceof HTMLInputElement) || target.type !== 'search' || target.closest('[data-no-track]')) return
  clearTimeout(searchTimer)
  // the count on the box is updated by the page after the words change; read it when the timer fires
  searchTimer = setTimeout(() => sendSearch(target), 1000)
}

// Errors on the page (12-30): at most three per page view, from this site's own scripts.
let errors = 0
function onError(event) {
  if (errors >= 3) return
  const file = event.filename || ''
  if (file && !file.startsWith(window.location.origin)) return  // browser extensions and other sites
  const message = String(event.message || event.reason?.message || event.reason || '')
  if (!message || /ResizeObserver loop|Script error\.?$/.test(message)) return
  errors++
  track('js-error', { page: clip(window.location.pathname), msg: message.slice(0, 80) })
}
/** A part of a page whose data did not load (12-30). */
export function trackLoadError(what) {
  trackOnce('load-error', { what: clip(what), page: clip(window.location.pathname) }, 'load-error:' + what)
}

// A signed-in reader: Umami ties this visitor's views to the account id (never the address), so the
// admin dashboard can show what an account read. The tracker may load after the account is known.
let identified = ''
export function identify(id) {
  if (typeof window === 'undefined' || !id || identified === id) return
  let tries = 0
  const attempt = () => {
    try {
      if (window.umami && typeof window.umami.identify === 'function') { window.umami.identify(String(id)); identified = id; return }
    } catch { return }
    if (++tries < 20) setTimeout(attempt, 1000)
  }
  attempt()
}

// Reading depth on lectures and knowledge-base pages, once per threshold per view.
const DEPTHS = [50, 90]
let reached = new Set()
let depthEnabled = false
let ticking = false
function measure() {
  ticking = false
  if (!depthEnabled) return
  const doc = document.documentElement
  const scrollable = doc.scrollHeight - window.innerHeight
  const ratio = scrollable <= 0 ? 1 : window.scrollY / scrollable
  for (const depth of DEPTHS) {
    if (ratio * 100 >= depth && !reached.has(depth)) {
      reached.add(depth)
      track(`read-${depth}`, { page: clip(window.location.pathname) })
    }
  }
}
function onScroll() {
  if (!ticking) {
    ticking = true
    window.requestAnimationFrame(measure)
  }
}

// Called on every route change (and once at start).
export function resetPage(path) {
  reached = new Set()
  once = new Set()
  searched = new Set()
  errors = 0
  depthEnabled = /\/(tutorials|wiki)\/./.test(path)
}

let installed = false
export function installAnalytics(router) {
  if (installed || typeof window === 'undefined') return
  installed = true
  document.addEventListener('click', onClick, { capture: true })
  document.addEventListener('input', onInput, { capture: true })
  window.addEventListener('scroll', onScroll, { passive: true })
  window.addEventListener('error', onError)
  window.addEventListener('unhandledrejection', onError)
  resetPage(window.location.pathname)
  const previous = router.onAfterRouteChanged
  router.onAfterRouteChanged = (to) => {
    resetPage(to)
    if (typeof previous === 'function') previous(to)
  }
}
