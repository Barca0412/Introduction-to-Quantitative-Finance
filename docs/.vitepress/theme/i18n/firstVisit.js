// First visit only: show the site in the language of the visitor's country, then leave
// the choice to the visitor.
//
// - The server answers GET <base>api/geo with {"country": "CN"} (or "" for a country no
//   language lists): nginx looks the IP up in a table built from APNIC's records
//   (scripts/site/geo/). No IP leaves our server.
// - The country picks a language through `regions` in locales.mjs (CN, HK, MO, TW ->
//   Chinese; anything else -> English). If the page is in another language, it moves to
//   the same page in that language, with location.replace so Back does not bounce. A
//   page with no translation (the two lectures) stays as it is: the visitor came for it.
// - The decision is stored in localStorage (LANG_KEY). After that, and after any click
//   on the language switch, the site never changes language on its own.
// - Nothing happens for search engines and other bots (each language stays indexable),
//   on the GitHub Pages mirror (it has no /api/geo), or when storage or the lookup fails.
import { languageForCountry, pageIn, splitLocale } from '../../locales.mjs'

export const LANG_KEY = 'iqf-lang'
// Tried this session without an answer (endpoint missing or slow): do not ask on every page.
const TRIED_KEY = 'iqf-lang-tried'
const TIMEOUT_MS = 2000
// Google-InspectionTool (Search Console's URL inspection) has no "bot" in its name.
export const BOT_UA = /bot|crawl|spider|slurp|preview|facebookexternalhit|headless|lighthouse|pagespeed|inspectiontool/i

/** Remember the visitor's own choice (language switch click). */
export function rememberLanguage(code, storage = globalThis.localStorage) {
  try { storage?.setItem(LANG_KEY, code) } catch { /* storage blocked: nothing to remember */ }
}

/**
 * The language for `country` and, when the page at `path` (without the site base) is in
 * another language, the path to go to: { code, target: { path, exists } | null }.
 */
export function firstVisitTarget({ country, path, pages }) {
  const { locale, rest } = splitLocale(path || '/')
  const code = languageForCountry(country)
  return { code, target: code === locale.code ? null : pageIn(rest, code, pages) }
}

/** The path inside the site (without `base`): '/Intro/en/arxiv/' with base '/Intro/' -> '/en/arxiv/'. */
export function pathInSite(pathname, base = '/') {
  let p = String(pathname || '/')
  try { p = decodeURI(p) } catch { /* keep as is */ }
  const b = base.endsWith('/') ? base : `${base}/`
  return p.startsWith(b) ? `/${p.slice(b.length)}` : p
}

/** Run once when the site starts in a browser. `win` is window (replaceable in tests). */
export async function firstVisitLanguage({ base = '/', pages = {}, win = globalThis.window } = {}) {
  if (!win) return null
  try {
    if (win.localStorage.getItem(LANG_KEY)) return null
    if (win.sessionStorage.getItem(TRIED_KEY)) return null
    if (BOT_UA.test(win.navigator?.userAgent || '')) return null
    if (String(win.location.hostname).endsWith('github.io')) return null
  } catch {
    return null // storage blocked: we could not remember the choice, so never switch
  }

  let country
  try {
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null
    const timer = ctrl ? setTimeout(() => ctrl.abort(), TIMEOUT_MS) : null
    const res = await win.fetch(`${base.endsWith('/') ? base : `${base}/`}api/geo`, { cache: 'no-store', signal: ctrl?.signal })
    if (timer) clearTimeout(timer)
    if (!res.ok) throw new Error(String(res.status))
    country = (await res.json())?.country
    if (typeof country !== 'string') throw new Error('no country')
  } catch {
    try { win.sessionStorage.setItem(TRIED_KEY, '1') } catch { /* ignore */ }
    return null
  }

  // The visitor may have clicked the switch while we waited.
  if (win.localStorage.getItem(LANG_KEY)) return null
  const { code, target } = firstVisitTarget({ country, path: pathInSite(win.location.pathname, base), pages })
  rememberLanguage(code, win.localStorage)
  if (!target || !target.exists) return null
  const url = `${base.replace(/\/$/, '')}${target.path}${win.location.search || ''}${win.location.hash || ''}`
  win.location.replace(url)
  return url
}
