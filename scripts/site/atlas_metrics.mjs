// Public numbers for the atlas's milestones: GitHub stars and the date of the last push to
// the repository, and citation counts from OpenAlex. Hugging Face is asked only which kind of
// entry an id names (model, dataset or Space), for the link; its 30-day download count is not
// kept, since it depends on which of a model's many versions the entry happens to name.
// Writes data/atlas/metrics.json. Run by hand:  node scripts/site/atlas_metrics.mjs
//
// Only public data is read. A number that cannot be read keeps the value from the previous
// run, so one refused request does not empty the figure.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ATLAS_DIR } from './atlas.mjs'
import { readYaml } from './lib.mjs'

const AGENT = 'FinPaperRadar-atlas/0.1 (+https://quant.hfthnu.com)'
const file = join(ATLAS_DIR, 'metrics.json')
const previous = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { items: {} }
const entries = readYaml(join(ATLAS_DIR, 'milestones.yaml')).entries
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function getJson(url, options = {}, tries = 2) {
  for (let attempt = 1; attempt <= tries; attempt++) {
    try {
      const response = await fetch(url, { ...options, headers: { 'User-Agent': AGENT, ...options.headers }, signal: AbortSignal.timeout(20000) })
      if (response.ok) return await response.json()
      // Hugging Face answers 401 for a repository that does not exist, as it does for a private one.
      if (response.status === 404 || (response.status === 401 && url.startsWith('https://huggingface.co/'))) return null
      console.log(`  ${response.status} ${url}`)
    } catch (error) { console.log(`  ${error.name} ${url}`) }
    if (attempt < tries) await wait(2000 * attempt)
  }
  return undefined
}

// Stars come from the GitHub CLI when it is signed in (it handles its own credentials, which
// lifts the 60-an-hour limit for anonymous calls); otherwise from the public API.
const useGh = spawnSync('gh', ['auth', 'status'], { stdio: 'ignore' }).status === 0
async function repository(repo) {
  let data
  if (useGh) {
    const run = spawnSync('gh', ['api', `repos/${repo}`, '--jq', '{stargazers_count, pushed_at, archived}'], { encoding: 'utf8', timeout: 20000 })
    if (run.status === 0) data = JSON.parse(run.stdout)
    else if (/Not Found/.test(run.stderr || '')) console.log(`  no such repository: ${repo}`)
  } else {
    data = await getJson(`https://api.github.com/repos/${repo}`, { headers: { Accept: 'application/vnd.github+json' } }, 1)
    if (data === null) console.log(`  no such repository: ${repo}`)
  }
  if (!Number.isInteger(data?.stargazers_count)) return {}
  return { stars: data.stargazers_count, pushed: String(data.pushed_at || '').slice(0, 10) || undefined, archived: data.archived === true || undefined }
}

// A Hugging Face id may name a model, a dataset or a Space; the first that exists is used,
// and its kind is kept so the page can link to it.
async function huggingFace(id) {
  const named = id.match(/^(datasets|spaces)\/(.+)$/)
  for (const kind of named ? [named[1]] : ['models', 'datasets', 'spaces']) {
    const data = await getJson(`https://huggingface.co/api/${kind}/${named ? named[2] : id}`)
    if (data === undefined) return {}
    if (data) return { kind }
  }
  console.log(`  no such Hugging Face entry: ${id}`)
  return {}
}

// Citation counts from OpenAlex, looked up by DOI; an arXiv paper is found through the DOI
// arXiv registers (10.48550/arXiv.<id>). When a paper has both a journal DOI and an arXiv id,
// OpenAlex may hold them as two records, so the larger count is kept. A paper with neither
// (a conference paper without a DOI) names its OpenAlex record instead.
async function citations(list) {
  const found = {}
  for (const entry of list) {
    const dois = [entry.doi && `doi:${encodeURIComponent(entry.doi)}`, entry.arxiv && `doi:${encodeURIComponent(`10.48550/arXiv.${entry.arxiv}`)}`, entry.openalex].filter(Boolean)
    let best
    for (const doi of dois) {
      const data = await getJson(`https://api.openalex.org/works/${doi}?select=cited_by_count,display_name`)
      if (Number.isInteger(data?.cited_by_count) && (!best || data.cited_by_count > best.cites)) best = { cites: data.cited_by_count, title: data.display_name }
      await wait(150)
    }
    if (best) found[entry.id] = best
    else if (dois.length) console.log(`  no citation record: ${entry.id}`)
  }
  return found
}

const cited = await citations(entries)
const items = {}
for (const entry of entries) {
  const before = previous.items?.[entry.id] || {}
  const item = {}
  const repo = entry.github ? await repository(entry.github) : {}
  const hf = entry.hf ? await huggingFace(entry.hf) : {}
  if (entry.github) { item.stars = repo.stars ?? before.stars; item.pushed = repo.pushed ?? before.pushed; item.archived = repo.archived ?? (repo.stars ? undefined : before.archived) }
  if (entry.hf) item.hf_kind = hf.kind ?? before.hf_kind
  if (entry.arxiv || entry.doi || entry.openalex) item.cites = cited[entry.id]?.cites ?? before.cites
  if (cited[entry.id]?.title) item.cited_title = cited[entry.id].title
  for (const key of Object.keys(item)) if (item[key] === undefined) delete item[key]
  if (Object.keys(item).length) items[entry.id] = item
  console.log(`${entry.id}: ${JSON.stringify(item)}`)
}
writeFileSync(file, `${JSON.stringify({ fetched: new Date().toISOString().slice(0, 10), items }, null, 1)}\n`)
console.log(`Wrote numbers for ${Object.keys(items).length} of ${entries.length} milestones.`)
