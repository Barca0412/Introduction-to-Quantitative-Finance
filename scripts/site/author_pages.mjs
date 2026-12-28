// The site's own page for every author of the Chinese journals' papers who has enough of them
// (/library/author/<id>/, /en/library/author/<id>/), built from data/journals/authors.json
// (scripts/journals/authors.py, written with site.json and restored from the journals-data release
// before a build).
//
//   loadAuthors(file)          { people, byId }; both empty without the file
//   authorRoutes(code)         one page per author (docs/<lang>/library/author/[id]/index.paths.mjs)
//   authorIndex()              id -> { languages } (config.ts: sitemap, hreflang)
//   authorPageContents(codes)  what each page shows, for its "last changed" date (page_dates.mjs)
//
// A page shows the name, where the papers say the author works, the papers (each a link to its
// page on the site), the journals, the fields and methods of those papers and the co-authors.
// Without authors.json every function returns an empty result: the site builds without these
// pages and authors' names stay plain text (journalAuthor.mjs, attachAuthorPages).
import { translate } from '../../docs/.vitepress/theme/i18n/core.mjs'
import { AUTHORS_FILE, JOURNALS_FILE, authorsFileOf, loadAuthors, loadJournals } from './journal_pages.mjs'
import { authorView } from '../../docs/.vitepress/theme/components/library/journalAuthor.mjs'

export { AUTHORS_FILE, authorsFileOf, loadAuthors }

const clip = (text, max) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text)

/** The page's title: the name with the university, which tells two authors of one name apart in search results. */
export const authorTitle = (view, code) => translate(code, 'resources.jaTitle', { name: view.name, org: code === 'zh' ? view.orgs[0]?.university || '' : view.orgs[0]?.universityEn || '' })

export function authorDescription(view, code) {
  return clip(translate(code, 'resources.jaDescription', { name: view.name, other: view.other, org: view.orgs[0]?.name || '', n: view.papers.length,
    abroad: view.abroad.length, journals: view.homeJournals.slice(0, 3), fields: (view.facets.find((f) => f.key === 'f')?.values || []).slice(0, 3).map((v) => v.name) }), code === 'zh' ? 120 : 160)
}

/** Routes for docs/<lang>/library/author/[id]/index.md. An author none of whose papers is on the site has no page. */
export function authorRoutes(code, journalsFile = JOURNALS_FILE, file = authorsFileOf(journalsFile)) {
  const data = loadJournals(journalsFile)
  const { people } = loadAuthors(file)
  return people.map((person) => authorView(person, data, code)).filter((view) => view.papers.length)
    .map((journalAuthor) => ({ params: { id: journalAuthor.id, journalAuthor, title: authorTitle(journalAuthor, code), description: authorDescription(journalAuthor, code) } }))
}

/** id -> { languages } for config.ts: an author's page exists in Chinese and in English. */
export function authorIndex(journalsFile = JOURNALS_FILE, file = authorsFileOf(journalsFile)) {
  return new Map(authorRoutes('zh', journalsFile, file).map(({ params }) => [params.id, { languages: ['zh', 'en'] }]))
}

/** Map site path -> content of every author page. */
export function authorPageContents(codes, journalsFile = JOURNALS_FILE, file = authorsFileOf(journalsFile)) {
  const out = new Map()
  for (const code of codes) {
    const prefix = code === 'zh' ? '' : `/${code}`
    for (const { params } of authorRoutes(code, journalsFile, file)) out.set(`${prefix}/library/author/${params.id}/`, { author: params.journalAuthor, title: params.title, description: params.description })
  }
  return out
}
