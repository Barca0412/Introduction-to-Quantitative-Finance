import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { SITE, VERSION, EXTRAS, sha256, sortRecords, paperDataset, meetingDataset } from '../scripts/site/public_data.mjs'
import { datasets, recordDate, mayBeUndated } from '../docs/.vitepress/theme/components/agent/research.mjs'

const MAX_FILE = 10 * 1024 * 1024
const MAX_TOTAL = 96 * 1024 * 1024
const MAX_PARTS = 512
const RECENT_STUDIES = 64
const check = (ok, message) => { if (!ok) throw new Error(message) }

// The host and every allowed pathname are fixed by the adapter. No user query,
// paper URL or configuration received in an MCP request is ever fetched.
async function download(path) {
  const response = await fetch(SITE + '/' + path, { redirect: 'error', signal: AbortSignal.timeout(15000) })
  if (response.status === 404 && path === 'data/v1/catalog.json') return null
  check(response.ok, 'Public dataset returned HTTP ' + response.status)
  const chunks = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.length
    check(size <= MAX_FILE, 'Public data file too large')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

async function mapParts(parts, read) {
  const result = []
  let next = 0
  async function worker() {
    while (next < parts.length) {
      const index = next++
      result[index] = await read(parts[index])
    }
  }
  await Promise.all(Array.from({ length: Math.min(5, parts.length) }, worker))
  return result
}

function verifySize(parts) {
  check(parts.length <= MAX_PARTS && parts.every(p => Number.isSafeInteger(p.bytes) && p.bytes > 0 && p.bytes <= MAX_FILE)
    && parts.reduce((sum, p) => sum + p.bytes, 0) <= MAX_TOTAL, 'Invalid dataset size')
}

// Compatibility with sites predating /data/v1/. Accept only the published v3
// paper/detail shards, without fetching vectors, models or the full history.
async function legacy(name, read) {
  if (name === 'meetings') return meetingDataset(JSON.parse(await read('library-data/conferences.json')))
  const manifest = JSON.parse(await read('arxiv-data/manifest.json'))
  check(manifest.version === 3, 'Unsupported radar manifest version')
  const groups = [manifest.recent, ...manifest.archive].filter(Boolean)
  const parts = groups.flatMap(g => [...g.papers, ...g.details])
  verifySize(parts)
  const files = new Map(await mapParts(parts, async part => {
    check(/^(recent|archive\/\d{4}-\d{2})\/(papers|details)-\d+\.json$/.test(part.file), 'Invalid radar shard')
    const data = await read('arxiv-data/' + part.file)
    check(data.length === part.bytes, 'Radar snapshot changed. Retry the request.')
    return [part.file, JSON.parse(data)]
  }))
  const rows = []
  for (const group of groups) {
    for (const part of group.papers) {
      for (const record of files.get(part.file).papers) {
        const detail = files.get(group.details[record.dc]?.file)?.[record.id]
        check(detail, 'Missing paper detail')
        rows.push({ record, detail })
      }
    }
  }
  check(rows.length === manifest.total_papers, 'Incomplete radar snapshot')
  return paperDataset(manifest, rows)
}

async function fromCatalog(name, catalog, read) {
  const entry = catalog.datasets[name]
  verifySize(entry.parts)
  const records = (await mapParts(entry.parts, async part => {
    check(/^[a-f0-9]{64}$/.test(part.sha256) && part.file === name + '-' + part.sha256 + '.json', 'Invalid snapshot filename')
    const bytes = await read(part.file)
    check(bytes.length === part.bytes && sha256(bytes) === part.sha256, 'Snapshot integrity check failed')
    const rows = JSON.parse(bytes)
    check(Array.isArray(rows) && rows.length === part.count, 'Incorrect part count')
    return rows
  })).flat()
  check(records.length === entry.count, 'Incorrect dataset count')
  return { generated_at: entry.generated_at, source: entry.source, records }
}

// A local directory's catalog is compared again after `dirTtl` and reloaded only
// when it changed: a hosted server outlives many deployments of the site.
export function createStore({ dir, fetchFile = download, ttl = 60 * 60 * 1000, dirTtl = 60 * 1000 } = {}) {
  if (dir) ttl = dirTtl
  // The hosted endpoint warms every collection together. Bound reads across
  // collections as well as within each one, so buffers can be reused.
  let queue = Promise.resolve()
  const read = dir ? file => {
    const job = queue.then(() => readFile(join(dir, file)))
    queue = job.then(() => {}, () => {})
    return job
  } : file => fetchFile('data/v1/' + file)
  // Resolve the catalog only once per generation, including concurrent calls.
  let current
  function snapshot() {
    if (current && dir && Date.now() >= current.expires) {
      // Still the same catalog on disk: keep everything that is loaded.
      const seen = current
      seen.expires = Date.now() + ttl
      read('catalog.json').then(bytes => { if (current === seen && String(bytes) !== seen.text) current = null }, () => {})
    }
    if (!current || Date.now() >= current.expires) {
      const next = { cache: new Map(), expires: Date.now() + ttl }
      const catalog = next.catalog = read('catalog.json').then(bytes => {
        if (bytes === null) return null
        next.text = String(bytes)
        const value = JSON.parse(bytes)
        check(value.version === VERSION, 'Unsupported catalog version')
        return value
      })
      current = next
      catalog.catch(() => { if (current?.catalog === catalog) current = null })
    }
    return current
  }
  async function load(name, catalog) {
    const data = catalog ? await fromCatalog(name, catalog, read) : await legacy(name, fetchFile)
    check(data.generated_at && data.records.every(r => r.id && r.title && (recordDate(name, r) || (mayBeUndated.has(name) && r.date === null)))
      && new Set(data.records.map(r => r.id)).size === data.records.length, 'Missing or duplicate records')
    sortRecords(name, data.records)
    return data
  }
  async function dataset(name) {
    check(datasets.includes(name), 'Unknown dataset')
    const { catalog: promise, cache } = snapshot()
    const catalog = await promise
    if (catalog) check(catalog.datasets[name], 'Dataset unavailable in this snapshot: ' + name)
    else check(['papers', 'meetings'].includes(name), 'Site has not deployed ' + name + ' yet. Use --data-dir with a v1 snapshot.')
    if (!cache.has(name)) {
      cache.set(name, load(name, catalog).catch(error => {
        if (current?.cache === cache) current = null
        throw error
      }))
    }
    return cache.get(name)
  }
  // Reference files of the same snapshot (taxonomy names, topic digests, paper
  // vectors). null when this snapshot or site has none: callers must degrade.
  dataset.extra = async name => {
    check(EXTRAS.includes(name), 'Unknown reference file')
    const { catalog: promise, cache } = snapshot()
    const entry = (await promise)?.extras?.[name]
    if (!entry) return null
    const key = 'extra:' + name
    if (!cache.has(key)) {
      cache.set(key, (async () => {
        check(/^[a-f0-9]{64}$/.test(entry.sha256) && entry.file === name + '-' + entry.sha256 + '.json'
          && Number.isSafeInteger(entry.bytes) && entry.bytes > 0 && entry.bytes <= MAX_FILE, 'Invalid reference file')
        const bytes = await read(entry.file)
        check(bytes.length === entry.bytes && sha256(bytes) === entry.sha256, 'Snapshot integrity check failed')
        return JSON.parse(bytes)
      })().catch(error => { cache.delete(key); throw error }))
    }
    return cache.get(key)
  }
  // One paper's full-text breakdown (the catalog's `studies`, see writeSnapshot): only the part that
  // holds it is read. null when the paper has none or the snapshot carries no breakdowns.
  // Discovery can ask for papers across many multi-megabyte parts at once.
  // Share in-flight reads and keep only a small set of recently viewed papers.
  async function studyPart(studies, at, cache) {
    const part = studies.parts?.[at]
    check(part && /^[a-f0-9]{64}$/.test(part.sha256) && part.file === 'studies-' + part.sha256 + '.json'
      && Number.isSafeInteger(part.bytes) && part.bytes > 0 && part.bytes <= MAX_FILE, 'Invalid study file')
    const key = 'study:' + part.file
    if (!cache.has(key)) {
      const load = async () => {
        const bytes = await read(part.file)
        check(bytes.length === part.bytes && sha256(bytes) === part.sha256, 'Snapshot integrity check failed')
        return JSON.parse(bytes)
      }
      const batch = load()
      // A remote snapshot keeps its downloads. For a local snapshot, release
      // the parsed part after the waiting callers have selected their papers.
      cache.set(key, dir ? batch.finally(() => cache.delete(key)) : batch.catch(error => { cache.delete(key); throw error }))
    }
    return cache.get(key)
  }
  dataset.study = async id => {
    const { catalog: promise, cache } = snapshot()
    const studies = (await promise)?.studies
    if (!studies?.index || !Object.hasOwn(studies.index, id)) return null
    if (!dir) return (await studyPart(studies, studies.index[id], cache))[id] ?? null
    if (!cache.has('recent-studies')) cache.set('recent-studies', new Map())
    const recent = cache.get('recent-studies')
    if (recent.has(id)) return recent.get(id)
    const item = (await studyPart(studies, studies.index[id], cache))[id] ?? null
    recent.set(id, item)
    if (recent.size > RECENT_STUDIES) recent.delete(recent.keys().next().value)
    return item
  }
  // Every breakdown, for `snapshot` (an offline copy of the whole catalog). null without any.
  dataset.studies = async () => {
    const { catalog: promise, cache } = snapshot()
    const studies = (await promise)?.studies
    if (!studies?.parts?.length) return null
    return Object.assign({}, ...await Promise.all(studies.parts.map((_, at) => studyPart(studies, at, cache))))
  }
  dataset.names = async () => {
    const catalog = await snapshot().catalog
    return catalog ? datasets.filter(name => Object.hasOwn(catalog.datasets, name)) : ['papers', 'meetings']
  }
  return dataset
}
