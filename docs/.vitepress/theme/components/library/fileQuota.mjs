// Downloads of the sell-side reports and the reproduction code are counted per account and per
// day on the server (agent/file-quota.mjs, 12-31): five free, then points once the reader says
// yes, thirty at most; reading on the site is never charged. The site's download buttons add
// download=1 (and pay=1 once confirmed) and ask first what pressing would do.

/** The address of a file under /files/ as a download: download=1, and pay=1 once the reader agreed to the points. */
export function downloadHref(url, pay = false) {
  if (!url) return url
  return url + (url.includes('?') ? '&' : '?') + 'download=1' + (pay ? '&pay=1' : '')
}

/**
 * What pressing download on `url` would do, from GET /api/v1/files/quota. null when the site
 * cannot tell (not counted here, an older service, offline): then the button just downloads.
 */
export async function askQuota(url, { fetchImpl = (...a) => fetch(...a) } = {}) {
  try {
    const res = await fetchImpl('/api/v1/files/quota?f=' + encodeURIComponent(downloadHref(url)), { credentials: 'same-origin', headers: { accept: 'application/json' } })
    if (!res.ok) return null
    const body = await res.json()
    return body && body.file ? body : null
  } catch {
    return null
  }
}

/** Why the server did not hand a file out, as nginx passes it on (?limit=…), or ''. */
export const LIMITS = ['confirm', 'no_points', 'download_cap', 'read_cap']
export function limitOf(search) {
  const value = new URLSearchParams(search || '').get('limit') || ''
  return LIMITS.includes(value) ? value : ''
}

/** Takes ?limit=… off the address bar, so a reload does not show the note again. */
export function dropLimit() {
  const q = new URLSearchParams(location.search)
  if (!q.has('limit')) return
  q.delete('limit')
  const rest = q.toString().replace(/%2F/g, '/')
  history.replaceState(history.state, '', location.pathname + (rest ? '?' + rest : '') + location.hash)
}

/** Saves a file through the browser, as a click on <a download> would. */
export function saveFile(href, name) {
  const a = document.createElement('a')
  a.href = href
  if (name) a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
}
