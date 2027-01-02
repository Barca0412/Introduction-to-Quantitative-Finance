// A tab opened before a release still runs the previous build. When it then asks for a script the
// new build renamed (a component loaded on first use, a page chunk), the file may be gone: on
// 2026-12-31, 20 visitors hit such a 404 right after a release. Vite reports the failed load as
// `vite:preloadError`; loading the address again brings in the new build.
// Once per address within 10 minutes, so a file that is really missing cannot loop the page.
// The server also keeps the previous builds' scripts for two days (scripts/site/asset_history.py),
// so this is the fallback for tabs left open longer than that.
const KEY = 'iqf-stale-build-reload'
const WINDOW_MS = 10 * 60 * 1000

export function installStaleBuildReload() {
  window.addEventListener('vite:preloadError', (event) => {
    const page = location.pathname + location.search
    let last = null
    try {
      last = JSON.parse(sessionStorage.getItem(KEY) || 'null')
      if (last && last.page === page && Date.now() - last.at < WINDOW_MS) return
      sessionStorage.setItem(KEY, JSON.stringify({ page, at: Date.now() }))
    } catch {
      return // no session storage: no way to tell a second failure from the first
    }
    event.preventDefault()
    location.reload()
  })
}
