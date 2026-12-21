// What each library page (/library/, /library/papers, /library/overseas, /library/conferences,
// /library/scholars)
// shows, for its "last changed" date in the sitemap (page_dates.mjs). Their lists come from data
// files and PDFs, not from the page's Markdown, so git cannot tell when they changed: papers.md,
// overseas.md and conferences.md are written at build time (gen_library.mjs), and index.md stays
// the same when a report is added.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ROOT } from './lib.mjs'
import { TEXT } from './gen_library.mjs'
import { journalPapers, overseasCatalog, paperCatalog, reportCatalog } from '../../docs/.vitepress/theme/library.data.js'

// A data file without its collection time, which moves on every run even when nothing is new.
function collected(file) {
  if (!existsSync(file)) return null
  const { generated, ...data } = JSON.parse(readFileSync(file, 'utf8'))
  return data
}

// A PDF catalog without the fields that differ between the two site builds: u, the file's link,
// and h, whether this build serves the file.
const catalog = ({ groups, items }) => ({ groups: groups.map((g) => g.name), items: items.map(({ u, h, ...it }) => it) })

/** The lists behind the four pages, read once for every language. */
export function librarySources(conferencesDir = join(ROOT, 'data', 'conferences'), researchDir = join(ROOT, 'data', 'research')) {
  const conferences = (name) => collected(join(conferencesDir, name))
  const research = (name) => collected(join(researchDir, name))
  return {
    reports: catalog(reportCatalog()),
    papers: { files: catalog(paperCatalog()), journals: journalPapers() },
    overseas: overseasCatalog(),
    conferences: { papers: conferences('site.json'), dashboards: conferences('dashboard.json'), cs: research('cs-conferences.json') },
    scholars: { directory: research('scholars.json'), works: research('scholar-works.json') },
  }
}

/**
 * Map site path -> content of every library page. The counts of the other three parts in the
 * tabs are left out: they are not a change to the page's own content.
 */
export function libraryPageContents(codes, sources = librarySources(), root = ROOT) {
  const out = new Map()
  for (const code of codes) {
    const text = TEXT[code]
    if (!text) continue
    const prefix = code === 'zh' ? '' : `/${code}`
    const index = join(root, 'docs', prefix, 'library', 'index.md')
    out.set(`${prefix}/library/`, { page: existsSync(index) ? readFileSync(index, 'utf8') : '', ...sources.reports })
    for (const kind of ['papers', 'overseas', 'conferences', 'scholars']) if (sources[kind]) out.set(`${prefix}/library/${kind}`, { page: text[kind], ...sources[kind] })
  }
  return out
}
