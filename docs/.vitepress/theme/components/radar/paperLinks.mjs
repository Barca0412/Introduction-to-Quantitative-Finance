// Addresses of the static paper pages (/arxiv/paper/<slug>/ and /en/arxiv/paper/<slug>/).
// Used in the browser (list, drawer, overview, home) and at build time (scripts/site/paper_pages.mjs),
// so it must stay free of vitepress and node imports.
import { localizePath } from '../../../locales.mjs'

/**
 * The URL segment for a paper id. arXiv ids stay as they are ('2611.34858');
 * 'nber:w34861' -> 'nber-w34861'; 'doi:10.1145/3773966.3785511' -> 'doi-10.1145-3773966.3785511'.
 */
export function paperSlug(id) {
  return String(id || '').trim()
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
}

const CODE_HOSTS = /^https:\/\/(github\.com|gitlab\.com|huggingface\.co)\/[^\s"'<>]+$/
const SOURCE_HOSTS = /^https:\/\/(github|gitlab)\.com\//

/**
 * Code and model links the authors wrote in the arXiv comment or abstract (site field `cu`,
 * scripts/arxiv_radar/code_links.py): [{ url, label: 'github.com/owner/repo', source }].
 * `source` marks GitHub/GitLab repositories, as opposed to Hugging Face models and datasets.
 * Anything that is not an https link to those hosts is dropped.
 */
export function codeLinks(urls) {
  return (Array.isArray(urls) ? urls : [])
    .filter((url) => typeof url === 'string' && CODE_HOSTS.test(url))
    .map((url) => ({ url, label: url.replace(/^https:\/\//, ''), source: SOURCE_HOSTS.test(url) }))
}

/** The page of one paper inside the site, without the base: '/en/arxiv/paper/2611.34858/'. */
export const paperSitePath = (id, code = 'zh') => localizePath(`/arxiv/paper/${paperSlug(id)}/`, code)

/** The page of an AI × finance paper that is not on the radar (scripts/site/paper_library.mjs): '/en/paper/kdd-2023-x/'. */
export const libraryPaperPath = (slug, code = 'zh') => localizePath(`/paper/${slug}/`, code)

/** A new-style arXiv id ('2612.16415', with or without a version), the only kind the reader opens. */
export const ARXIV_ID = /^\d{4}\.\d{4,5}(v\d+)?$/
/** The site's own reader for an arXiv paper ('/arxiv/read?id=2612.16415'); '' for any other paper. */
export const paperReaderPath = (id, code = 'zh') => (ARXIV_ID.test(String(id || '')) ? `${localizePath('/arxiv/read', code)}?id=${id}` : '')
/** Where the arXiv reader loads the PDF: arXiv itself, which lets any site read it (CORS *). */
export const arxivPdfUrl = (id) => `https://arxiv.org/pdf/${id}`

/** The slug in a paper page path inside a language ('/arxiv/paper/2611.34858/' or
 *  'arxiv/paper/2611.34858/index.md' -> '2611.34858'), else ''. */
export const paperSlugOfPath = (inside) => String(inside || '').match(/^\/?arxiv\/paper\/([^/[\]]+)\/?(?:index(?:\.md|\.html)?)?$/)?.[1] || ''
