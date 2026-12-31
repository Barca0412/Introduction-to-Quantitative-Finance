// The site's own page for every paper in 研报库 → 学术论文 → 顶刊新论文
// (/library/paper/<slug>/, /en/library/paper/<slug>/), built from data/journals/site.json
// (scripts/journals/site_data.py, restored from the journals-data release before a build).
//
//   journalRoutes(code)        what each paper's page shows
//   journalPaths(code)         the same, smaller, for docs/<lang>/library/paper/[id]/index.paths.mjs
//   journalIndex()             slug -> languages with a summary (config.ts: sitemap, noindex, hreflang)
//   journalPageContents(codes) what each page shows, for its "last changed" date (page_dates.mjs)
//
// A page shows the title, the authors, our own one or two sentences and the tags and, for a paper
// whose data was read from its full text, its sample, variables and sources
// (data/journals/detail.json, same release), and the abstract as the journal published it; never the full text. Without the data file, or with data written before papers had a slug
// (`p`), every function returns an empty result and the site builds without these pages.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import katex from 'katex'
import { ROOT } from './lib.mjs'
import { translate } from '../../docs/.vitepress/theme/i18n/core.mjs'
import { localizePath } from '../../docs/.vitepress/locales.mjs'
import { abstractOf, filesOf, fullData, journalView, recognitionOf, studyOf, summaryIn } from '../../docs/.vitepress/theme/components/library/journalPaper.mjs'
import { packStudy } from '../../docs/.vitepress/theme/components/library/mathTags.mjs'
import { attachAuthorPages } from '../../docs/.vitepress/theme/components/library/journalAuthor.mjs'

export const JOURNALS_FILE = join(ROOT, 'data', 'journals', 'site.json')
export const DETAIL_FILE = join(ROOT, 'data', 'journals', 'detail.json')
const LIBRARY_FILE = join(ROOT, 'data', 'papers', 'papers.json')
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'))
// LaTeX in a paper's theory, model and methods is typeset here, at build time: the page carries the result.
export const tex = (source, displayMode) => katex.renderToString(source, { displayMode, throwOnError: true, strict: 'ignore', output: 'htmlAndMathml' })

/** authors.json beside a site.json (scripts/journals/authors.py): the two are written by one run and restored together. */
export const AUTHORS_FILE = join(ROOT, 'data', 'journals', 'authors.json')
export const authorsFileOf = (journalsFile) => (journalsFile === JOURNALS_FILE ? AUTHORS_FILE : join(journalsFile, '..', 'authors.json'))
const authorsCache = new Map()
/** The authors who have a page: { people, byId }; both empty without the file. */
export function loadAuthors(file = AUTHORS_FILE) {
  if (authorsCache.has(file)) return authorsCache.get(file)
  const data = existsSync(file) ? readJson(file) : {}
  const people = (data.people || []).filter((p) => p.id && p.name && p.papers?.length)
  const out = { people, byId: new Map(people.map((p) => [p.id, p])) }
  authorsCache.set(file, out)
  return out
}

const cache = new Map()
/**
 * site.json with only the papers that have a slug; { sources: [], items: [], tags: null } without
 * the file. A paper by an author who has a page carries `ap`, the pages of its authors (journalAuthor.mjs).
 */
export function loadJournals(file = JOURNALS_FILE) {
  if (cache.has(file)) return cache.get(file)
  const data = existsSync(file) ? readJson(file) : {}
  const out = { sources: data.sources || [], items: attachAuthorPages((data.items || []).filter((it) => it.p), loadAuthors(authorsFileOf(file)).people), tags: data.tags?.tagged ? data.tags : null, orgs: data.orgs || {} }
  cache.set(file, out)
  return out
}

/** DOI -> slug of the same paper's page in the research map's library (/paper/<slug>/), when it has one. */
function atlasPages(file = LIBRARY_FILE) {
  if (!existsSync(file)) return new Map()
  return new Map(readJson(file).papers.filter((p) => p.doi).map((p) => [String(p.doi).toLowerCase(), p.s]))
}

const clip = (text, max) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text)

export function journalDescription(view, code) {
  const max = code === 'zh' ? 110 : 155
  return clip(view.summary || translate(code, 'resources.jpFallbackDescription', { journal: view.journal, title: view.title }), max)
}

/** Every paper's page in one language. */
export function journalRoutes(code, file = JOURNALS_FILE, libraryFile = LIBRARY_FILE, detailFile = file === JOURNALS_FILE ? DETAIL_FILE : join(file, '..', 'detail.json')) {
  const data = loadJournals(file)
  const atlas = atlasPages(libraryFile)
  const detail = existsSync(detailFile) ? readJson(detailFile) : {}
  return data.items.map((item) => {
    const view = journalView(item, data, code)
    const same = view.doi ? atlas.get(view.doi.toLowerCase()) : ''
    const journalPaper = { ...view, abstract: abstractOf(detail[item.p], code), files: filesOf(detail[item.p]), recognition: recognitionOf(detail[item.p], code), data: fullData(detail[item.p], code, tex), study: studyOf(detail[item.p], code, tex), atlasPath: same ? localizePath(`/paper/${same}/`, code) : '' }
    return { params: { id: item.p, journalPaper, description: journalDescription(journalPaper, code) } }
  })
}

/** The same routes as the build takes them: the typeset equations packed (mathTags.mjs), which the page undoes. */
export const journalPaths = (code, ...files) => journalRoutes(code, ...files).map(({ params }) => (
  { params: { ...params, journalPaper: { ...params.journalPaper, study: packStudy(params.journalPaper.study), data: packStudy(params.journalPaper.data) } } }))

/** slug -> { languages } for config.ts: a language is listed when the page has a summary in it. */
export function journalIndex(file = JOURNALS_FILE) {
  return new Map(loadJournals(file).items.map((it) => [it.p, { languages: ['zh', 'en'].filter((code) => summaryIn(it, code)) }]))
}

/**
 * Map site path -> content of every journal paper page. Related papers are left out: another
 * paper arriving is not a change to this page's own content.
 */
export function journalPageContents(codes, file = JOURNALS_FILE) {
  const out = new Map()
  for (const code of codes) {
    const prefix = code === 'zh' ? '' : `/${code}`
    for (const { params } of journalRoutes(code, file)) {
      const { related, ...paper } = params.journalPaper
      out.set(`${prefix}/library/paper/${params.id}/`, { paper, description: params.description })
    }
  }
  return out
}
