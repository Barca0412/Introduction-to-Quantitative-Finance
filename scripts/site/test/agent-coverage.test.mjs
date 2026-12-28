// Every part of the site reaches the Agent (MCP and /api/v1), or says why not.
//
// A new folder in data/ or a new section of the site fails here until AGENT_COVERAGE in
// scripts/site/agent_data.mjs names the dataset that carries it (a builder in DATASET_BUILDERS)
// or says in `none` why the Agent has nothing of it. With the site's data restored, the datasets
// are also built and checked against the files the pages show.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { AGENT_COVERAGE, DATASET_BUILDERS, publicDatasets } from '../agent_data.mjs'
import { EXTRAS } from '../public_data.mjs'
import { datasets, pageDatasets, undatedDatasets, mayBeUndated, recordDate } from '../../../docs/.vitepress/theme/components/agent/research.mjs'
import { SECTIONS } from '../../../docs/.vitepress/theme/sections.mjs'
import { tools } from '../../../agent/queries.mjs'

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const DATA = join(ROOT, 'data')
const DOCS = join(ROOT, 'docs')
const folders = dir => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory() && !e.name.startsWith('.')).map(e => e.name) : [])

/** Every folder of data/: in Git, restored from a release, or named in .gitignore (so a checkout without the releases still knows them). */
function dataFolders() {
  const found = new Set(folders(DATA))
  try {
    for (const file of execFileSync('git', ['ls-files', 'data'], { cwd: ROOT, encoding: 'utf8' }).split('\n')) {
      const [, folder, rest] = file.split('/')
      if (rest !== undefined) found.add(folder)
    }
  } catch { /* not a Git checkout: the folders on disk only */ }
  for (const line of readFileSync(join(ROOT, '.gitignore'), 'utf8').split('\n')) {
    const folder = line.trim().match(/^\/?data\/([^/*!#\s]+)\//)?.[1]
    if (folder) found.add(folder)
  }
  return [...found].sort()
}

/** Every page of the site that has data: the sections (docs/<section>/), the library's pages, and the menu's links. */
function sitePages() {
  const pages = new Set(folders(DOCS).filter(name => !['public', 'en'].includes(name)).map(name => '/' + name + '/'))
  for (const file of readdirSync(join(DOCS, 'library'))) {
    if (file.endsWith('.md')) pages.add(file === 'index.md' ? '/library/' : '/library/' + file.slice(0, -3))
  }
  for (const section of SECTIONS) {
    pages.add(section.href)
    for (const group of section.groups || []) for (const [, href] of group.items) if (href) pages.add(href)
  }
  return [...pages].sort()
}

// A part of the site reaches the Agent through datasets, reference files, or tools that return it
// with their records (the radar's full-text breakdowns come with get_paper).
const covered = entry => Boolean(entry?.datasets?.length || entry?.extras?.length || entry?.tools?.length || (typeof entry?.none === 'string' && entry.none.length > 10))

test('every folder of data/ reaches the Agent, or says why not', () => {
  const missing = dataFolders().filter(folder => !covered(AGENT_COVERAGE.data[folder]))
  assert.deepEqual(missing, [], 'Add these data folders to AGENT_COVERAGE.data in scripts/site/agent_data.mjs: '
    + 'name the dataset that carries each one (and add its builder to DATASET_BUILDERS), or say in `none` why the Agent has nothing of it')
  const gone = Object.keys(AGENT_COVERAGE.data).filter(folder => !dataFolders().includes(folder))
  assert.deepEqual(gone, [], 'AGENT_COVERAGE.data names folders the site no longer has')
})

test('every section and page of the site reaches the Agent, or says why not', () => {
  const pages = sitePages()
  const missing = pages.filter(page => !covered(AGENT_COVERAGE.pages[page]))
  assert.deepEqual(missing, [], 'Add these pages to AGENT_COVERAGE.pages in scripts/site/agent_data.mjs, with their dataset or the reason they have none')
  const gone = Object.keys(AGENT_COVERAGE.pages).filter(page => !pages.includes(page))
  assert.deepEqual(gone, [], 'AGENT_COVERAGE.pages names pages the site no longer has')
})

test('every dataset has a builder, a place on the site and a name the tools accept', () => {
  // The MCP tools' schemas take their dataset names from research.mjs: the two lists must agree.
  assert.deepEqual(Object.keys(DATASET_BUILDERS), datasets)
  const entries = [...Object.values(AGENT_COVERAGE.data), ...Object.values(AGENT_COVERAGE.pages)]
  const named = new Set(entries.flatMap(entry => entry.datasets || []))
  assert.deepEqual([...named].filter(name => !datasets.includes(name)), [], 'AGENT_COVERAGE names datasets that have no builder')
  assert.deepEqual(datasets.filter(name => !named.has(name)), [], 'a dataset no folder or page of the site leads to')
  assert.deepEqual(entries.flatMap(entry => entry.extras || []).filter(name => !EXTRAS.includes(name)), [])
  assert.deepEqual(entries.flatMap(entry => entry.tools || []).filter(name => !Object.hasOwn(tools, name)), [], 'AGENT_COVERAGE names tools the Agent does not have')
  for (const entry of entries) assert.ok(!(entry.none && (entry.datasets || entry.tools)), 'an entry either reaches the Agent or says why not, not both')
  for (const list of [pageDatasets, undatedDatasets, [...mayBeUndated]]) assert.deepEqual(list.filter(name => !datasets.includes(name)), [])
  // The names a tool's `dataset` or `datasets` parameter accepts (through optional and array).
  const accepted = schema => (schema.options ? schema.options : accepted(schema.element ?? schema.unwrap()))
  assert.deepEqual(accepted(tools.get_record.inputSchema.shape.dataset), datasets)
  for (const name of ['search_research', 'whats_new']) assert.deepEqual(accepted(tools[name].inputSchema.shape.datasets), datasets, name)
})

// With the site's data restored (npm run build does that first), build every dataset as the site
// build does and compare it with the files the pages read.
const restored = existsSync(join(DATA, 'journals', 'site.json')) && existsSync(join(DATA, 'research', 'scholars.json'))
test('the built datasets hold what the pages show, every record valid for the Agent', { skip: !restored && 'the site data is not restored' }, () => {
  const built = publicDatasets('2026-12-24T00:00:00Z', 'https://quant.hfthnu.com')
  const json = file => JSON.parse(readFileSync(join(DATA, file), 'utf8'))
  const count = name => built[name]?.records.length
  const expected = {
    journal_papers: json('journals/site.json').items.filter(it => it.p).length,
    library_papers: json('papers/papers.json').papers.length,
    cs_conference_papers: json('research/cs-conferences.json').rows.length,
    scholars: json('research/scholars.json').people.length,
    scholar_papers: json('research/scholar-works.json').works.length,
  }
  for (const [name, n] of Object.entries(expected)) assert.equal(count(name), n, name)
  for (const [name, data] of Object.entries(built)) {
    assert.ok(data.generated_at && data.source, name + ' says when and where it is from')
    const ids = new Set()
    for (const record of data.records) {
      assert.ok(record.id && record.title, name + ': a record without id or title')
      assert.ok(recordDate(name, record) || (mayBeUndated.has(name) && record.date === null), name + ': ' + record.id + ' has no date')
      assert.ok(!ids.has(record.id), name + ': ' + record.id + ' twice')
      ids.add(record.id)
    }
  }
  // The journals' abstracts are copyrighted: our summaries and notes only.
  const detail = json('journals/detail.json')
  const abstracts = Object.values(detail).map(d => d.ab).filter(text => text && text.length > 80).slice(0, 50)
  const text = JSON.stringify(built.journal_papers)
  assert.deepEqual(abstracts.filter(abstract => text.includes(abstract)), [])
})
