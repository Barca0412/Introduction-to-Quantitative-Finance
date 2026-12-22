import { splitLocale } from '../locales.mjs'

// Match the site's own paths, including /en/ and the Pages project prefix.
// Never preload a document, a new tab or a URL supplied by an external site.
export function sectionPath(href, base, origin) {
  const url = new URL(href, origin)
  if (url.origin !== origin || !url.pathname.startsWith(base)) return null
  return splitLocale('/' + url.pathname.slice(base.length)).rest.replace(/\.html$/, '')
}

export const IDLE_WARM = ['/research/', '/library/', '/arxiv/', '/news/', '/open/', '/agent/', '/tutorials/', '/contact']

export function canWarm(connection) {
  return !connection?.saveData && !['slow-2g', '2g', '3g'].includes(connection?.effectiveType)
}

// Share in-flight imports between intent, navigation and the Vue component.
// A rejected speculative request must not poison the next navigation.
export function sharedLoader(load) {
  let promise
  return () => {
    promise ??= load().catch(error => {
      promise = null
      throw error
    })
    return promise
  }
}

export function installNavigation(router, base, loaders, setPending, win = window) {
  const { document, navigator, location } = win
  const section = href => sectionPath(href, base, location.origin)
  const warm = key => loaders[key]?.().catch(() => {})
  const allowed = () => canWarm(navigator.connection) && !document.hidden
  let intent, pending

  // VitePress already prefetches the Markdown route. Also warm the async
  // component behind it, including for keyboard users and the mobile tab bar.
  function prepare(event) {
    if (!allowed()) return
    const anchor = event.target.closest?.('a[href]')
    if (!anchor || anchor.target || anchor.hasAttribute('download') || anchor.contains(event.relatedTarget)) return
    const key = section(anchor.href)
    if (!key || !loaders[key]) return
    clearTimeout(intent)
    if (event.type === 'pointerover') {
      intent = setTimeout(() => { if (allowed() && anchor.matches(':hover')) warm(key) }, 65)
    } else warm(key)
  }
  for (const event of ['pointerover', 'focusin', 'pointerdown']) {
    document.addEventListener(event, prepare, { passive: true })
  }

  // Start the view alongside the route module, not after the old page unmounts.
  // Do not await here: the router owns cancellation and browser history.
  // Keep a hook another module set before this one; it may still cancel the load.
  function start(href) {
    if (!router.route.component) return
    clearTimeout(intent)
    pending = { href, ready: warm(section(href)) }
    setPending(true)
  }
  const before = router.onBeforePageLoad
  router.onBeforePageLoad = href => {
    if (!before) return start(href)
    return Promise.resolve(before(href)).then(result => result === false ? false : start(href))
  }
  const after = router.onAfterRouteChanged
  router.onAfterRouteChanged = href => {
    const current = pending
    if (current?.href === href) {
      Promise.resolve(current.ready).then(() => {
        if (pending !== current) return
        pending = null
        setPending(false)
      })
    }
    return after?.(href)
  }

  // Only the homepage's main destinations, one at a time after window.load.
  // Do not pull in the reader, full paper search, other library tabs or models.
  // The atlas view (about 150 KB) is warmed on intent only, not for every homepage visit.
  const queue = IDLE_WARM.slice()
  function schedule() {
    if (!queue.length || !win.requestIdleCallback) return
    win.requestIdleCallback(async () => {
      if (!allowed() || pending || section(location.href) !== '/') return
      await warm(queue.shift())
      schedule()
    })
  }
  if (document.readyState === 'complete') schedule()
  else win.addEventListener('load', schedule, { once: true })
}
