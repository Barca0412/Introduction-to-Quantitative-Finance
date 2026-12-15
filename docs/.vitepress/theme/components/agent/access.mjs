import { datasets, searchRecords } from './research.mjs'

export const repo = 'https://github.com/Barca0412/Introduction-to-Quantitative-Finance'
export const clients = ['Codex', 'Claude Code', 'WorkBuddy']
export const argsFor = q => ({ q, limit: 3 })

export function instructions(t, { client, setup, q, catalog }) {
  const term = JSON.stringify(q)
  if (!setup) return [
    t('agent.question', { term }),
    t('agent.tool', { args: JSON.stringify(argsFor(q)) }),
    t('agent.fallback', { catalog }),
  ].join('\n\n')
  const command = client === 'Codex' ? 'codex mcp add finpaperradar -- <node> <server.mjs>'
    : 'claude mcp add --transport stdio finpaperradar -- <node> <server.mjs>'
  return [
    t('agent.install', { client, repo }),
    client === 'WorkBuddy' ? t('agent.workbuddy') : t('agent.register', { command }),
    t('agent.verify', { term }),
  ].join('\n\n')
}

// Load indexes only on a new search. The keyword never leaves the page.
export function browserSearch(base, read = fetch) {
  const cache = new Map()
  let catalog
  async function download(file) {
    const response = await read(base + file)
    if (!response.ok) throw new Error('Cannot read public data')
    return response
  }
  async function load(name, entry) {
    const rows = []
    for (const part of entry.parts) {
      if (!/^[0-9a-f]{64}$/.test(part.sha256) || part.file !== name + '-' + part.sha256 + '.json') throw new Error('Invalid file')
      const bytes = await (await download(part.file)).arrayBuffer()
      const digest = await crypto.subtle.digest('SHA-256', bytes)
      const hash = [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, '0')).join('')
      if (bytes.byteLength !== part.bytes || hash !== part.sha256) throw new Error('Invalid digest')
      const data = JSON.parse(new TextDecoder().decode(bytes))
      if (!Array.isArray(data) || data.length !== part.count) throw new Error('Invalid data')
      for (const row of data) rows.push(row)
    }
    if (rows.length !== entry.count) throw new Error('Incomplete dataset')
    return rows
  }
  return async q => {
    catalog ??= await (await download('catalog.json')).json()
    if (catalog.version !== 1) { catalog = null; throw new Error('Unknown catalog') }
    const entries = catalog.datasets
    const groups = {}
    await Promise.all(datasets.map(async name => {
      const entry = entries[name]
      if (!entry) return
      try {
        const key = JSON.stringify(entry.parts)
        if (!cache.has(key)) cache.set(key, await load(name, entry))
        groups[name] = { count: entry.count, ...searchRecords(name, cache.get(key), { ...argsFor(q), offset: 0 }) }
      } catch {
        catalog = null
      }
    }))
    return groups
  }
}
