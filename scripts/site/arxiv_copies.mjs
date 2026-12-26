// arXiv papers this site keeps a copy of, because their own license allows it (Creative Commons or
// public domain). The list is data/library/arxiv_copies.json, written by scripts/site/arxiv_copies.py;
// the PDFs live in the Hugging Face dataset with the other library files and reach the server's
// /files/arxiv/ through scripts/site/server_library_sync.py. Papers under arXiv's own default
// license are never copied: the reader loads them from arXiv itself.
//
// Who reads the copy: readers of either language on the main site (which serves /files/); the GitHub
// Pages build has arXiv only. The language says little about where someone is: people in China on a
// VPN get the English pages. The reader starts arXiv alongside the copy and uses whichever answers first
// (theme/components/library/pdfSource.mjs).
// Runs in the browser too (the reader page): no Node modules here; the list is read by
// docs/.vitepress/theme/arxivCopies.data.js.

export const COPY_DIR = 'arxiv'

// A license as arXiv names it (a URL) -> a short code and the label shown under the reader.
const CC = /^https?:\/\/creativecommons\.org\/(licenses\/([a-z-]+)|publicdomain\/(zero))\/(\d\.\d)\/?$/
export function licenseOf(url) {
  const m = CC.exec(String(url || '').trim())
  if (!m) return null
  const kind = m[2] || 'zero'
  const label = kind === 'zero' ? `CC0 ${m[4]}` : `CC ${kind.toUpperCase()} ${m[4]}`
  const href = kind === 'zero' ? `https://creativecommons.org/publicdomain/zero/${m[4]}/` : `https://creativecommons.org/licenses/${kind}/${m[4]}/`
  return { code: kind === 'zero' ? `cc0-${m[4]}` : `cc-${kind}-${m[4]}`, label, href, nc: kind.includes('nc') }
}

/** Whether a paper under this license may be copied and served here (any Creative Commons license, or CC0). */
export const copyAllowed = (url) => licenseOf(url) !== null

/** The copies list (data/library/arxiv_copies.json, parsed) as { '<arXiv id>': { v: version, l: license URL } }. */
export function copiesById(data) {
  const out = {}
  for (const f of (data && data.files) || []) out[f.id] = { v: f.version, l: f.license }
  return out
}

/**
 * Where the reader loads an arXiv paper from: { url, from: 'site' | 'arxiv', license }.
 * `copy` is the paper's entry in the copies list (or undefined); `hosting` whether this build serves
 * /files/; `filesUrl(path)` builds a /files/ address.
 */
export function readerSource({ id, copy, hosting, filesUrl }) {
  const arxiv = { url: `https://arxiv.org/pdf/${id}`, from: 'arxiv', license: null }
  if (!copy || !hosting) return arxiv
  const license = licenseOf(copy.l)
  if (!license) return arxiv
  return { url: filesUrl(`${COPY_DIR}/${id}.pdf`), from: 'site', license, version: copy.v }
}
