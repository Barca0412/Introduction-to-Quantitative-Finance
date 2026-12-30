// One page per computer-science conference (/library/cs/<venue>/, /en/library/cs/<venue>/), from
// data/research/cs-conferences.json and what scripts/cs_papers/site.py adds (cs_papers.mjs).
// The route params carry the page's facts (papers per year, topics, awards, institutions), so the
// static page has them; the paper list itself is fetched by the page from /library-data/.
//
//   csVenueFacts(rows, venue)   the facts of one conference
//   csVenuePaths(code)          for docs/<lang>/library/cs/[id]/index.paths.mjs
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ROOT } from './lib.mjs'
import { translate } from '../../docs/.vitepress/theme/i18n/core.mjs'
import { enrichCsRows, loadCsPapers } from './cs_papers.mjs'
import { venueFacts } from '../../docs/.vitepress/theme/components/library/csPaper.mjs'

export const CS_FILE = join(ROOT, 'data', 'research', 'cs-conferences.json')

export function loadCsRows(file = CS_FILE, extra = loadCsPapers()) {
  if (!existsSync(file)) return { venues: {}, rows: [] }
  return enrichCsRows(JSON.parse(readFileSync(file, 'utf8')), extra)
}

export function csVenuePaths(code, file = CS_FILE) {
  const cs = loadCsRows(file)
  const t = (key, vars) => translate(code, `resources.${key}`, vars)
  const ids = [...new Set(cs.rows.map((r) => r.venue))]
  return ids.map((id) => {
    const facts = venueFacts(cs.rows, id)
    const name = cs.venues[id] || id
    const full = t('ccVenueFull', { id })
    return {
      params: {
        id,
        csVenue: { id, name, full, labels: cs.labels, ...facts },
        title: t('cvTitle', { name, full }),
        description: t('cvDescription', { name, full, n: facts.total, from: facts.from, to: facts.to, awards: facts.awards.length }),
      },
    }
  })
}
