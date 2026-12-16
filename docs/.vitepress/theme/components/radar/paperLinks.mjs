// Addresses of the static paper pages (/arxiv/paper/<slug>/ and /en/arxiv/paper/<slug>/).
// Used in the browser (list, drawer, overview, home) and at build time (scripts/site/paper_pages.mjs),
// so it must stay free of vitepress and node imports.
import { localizePath } from '../../../locales.mjs'

/**
 * The URL segment for a paper id. arXiv ids stay as they are ('2611.34858');
 * 'nber:w34861' -> 'nber-w34861'; 'ssrn:7808219' -> 'ssrn-7808219';
 * 'doi:10.1145/3773966.3785511' -> 'doi-10.1145-3773966.3785511'.
 */
export function paperSlug(id) {
  return String(id || '').trim()
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
}

/** The page of one paper inside the site, without the base: '/en/arxiv/paper/2611.34858/'. */
export const paperSitePath = (id, code = 'zh') => localizePath(`/arxiv/paper/${paperSlug(id)}/`, code)

/** The slug in a paper page path inside a language ('/arxiv/paper/2611.34858/' or
 *  'arxiv/paper/2611.34858/index.md' -> '2611.34858'), else ''. */
export const paperSlugOfPath = (inside) => String(inside || '').match(/^\/?arxiv\/paper\/([^/[\]]+)\/?(?:index(?:\.md|\.html)?)?$/)?.[1] || ''
