import { pageDatasets, searchRecords } from './research.mjs'

export const repo = 'https://github.com/Barca0412/Introduction-to-Quantitative-Finance'
export const clients = ['Codex', 'Claude Code', 'WorkBuddy']
// The hosted endpoint (agent/http.mjs behind the site's nginx). The page and llms.txt
// announce it only when the build runs with VITE_HOSTED_AGENT=1: the repository variable
// HOSTED_AGENT, set once the service answers (agent/deploy/README.md). The config and
// the generators run in plain node, where import.meta.env does not exist.
const flag = import.meta.env?.VITE_HOSTED_AGENT ?? (typeof process === 'undefined' ? '' : process.env.VITE_HOSTED_AGENT)
// A test build can point the page at a test server (VITE_PUBLIC_URL, e.g. https://x.sslip.io).
const publicUrl = import.meta.env?.VITE_PUBLIC_URL ?? (typeof process === 'undefined' ? '' : process.env.VITE_PUBLIC_URL)
const SITE = String(publicUrl || 'https://quant.hfthnu.com').replace(/\/$/, '')
export const HOSTED = {
  live: flag === '1',
  mcp: SITE + '/mcp', quiet: SITE + '/mcp/private', api: SITE + '/api/v1/', openapi: SITE + '/api/v1/openapi.json',
  example: SITE + '/api/v1/discover_papers?question=LLM+alpha+mining+out-of-sample&keywords=LLM,alpha+mining&has_code=true',
}
// Cursor's install page takes the server config as base64 JSON (the form other MCP
// servers' "Add to Cursor" links use). Plain ASCII, so btoa is enough.
export const cursorLink = url => 'https://cursor.com/en/install-mcp?name=ai-finance-open-platform&config='
  + encodeURIComponent(btoa(JSON.stringify({ url })))

// The AI tools the page offers, in the order shown. Every entry follows the vendor's own
// documentation (checked 2026-12-18), except WorkBuddy, whose way was tested by hand: its
// documents give no step for adding a server in the app. how picks the label under the
// name; copy is what the reader copies (for Codex and Claude Code, the terminal command:
// their apps get a message instead); open, where set, is the button that goes there.
// brand is the colours a picked card is washed with, top right to bottom left (Codex's
// are sampled from the artwork on its own site), and wash how strongly, in per cent.
// The steps are i18n strings: agent.steps.<id>, and agent.client.<id> for the apps.
// Logos (docs/public/agent-logos/<id>.svg): WorkBuddy's from its own site, the others
// from LobeHub Icons (@lobehub/icons-static-svg 1.107.0, MIT), checked against each
// product's site. The marks are the trademarks of their owners.
export const connectors = [
  { id: 'claude', name: 'Claude', how: 'settings', open: 'https://claude.ai/customize/connectors', copy: HOSTED.mcp, brand: ['#D97757'], wash: 22 },
  { id: 'chatgpt', name: 'ChatGPT', how: 'settings', open: 'https://chatgpt.com/plugins', copy: HOSTED.mcp, brand: ['var(--ink)'], wash: 8, mono: true },
  { id: 'deepseek', name: 'DeepSeek Harness', how: 'settings', open: 'https://github.com/deepseek-ai/deepseek-harness', copy: HOSTED.mcp, brand: ['#4D6BFE'], wash: 20 },
  { id: 'workbuddy', name: 'WorkBuddy', how: 'chat', copy: 'chat', brand: ['#0EC8A9', '#01C886'], wash: 26 },
  { id: 'codex', name: 'Codex', how: 'either', copy: 'codex mcp add ai-finance-open-platform --url ' + HOSTED.mcp, brand: ['#7674E1', '#9CB1FB', '#C9D1FF', '#E5E8FF'], wash: 100 },
  { id: 'claude-code', name: 'Claude Code', how: 'either', copy: 'claude mcp add --transport http ai-finance-open-platform --scope user ' + HOSTED.mcp, brand: ['#D97757'], wash: 22 },
  { id: 'cursor', name: 'Cursor', how: 'link', open: cursorLink(HOSTED.mcp), copy: HOSTED.mcp, brand: ['var(--ink)'], wash: 8, mono: true },
  { id: 'gemini', name: 'Gemini CLI', how: 'command', copy: 'gemini mcp add --scope user --transport http ai-finance-open-platform ' + HOSTED.mcp, brand: ['#EE4D5D', '#B381DD', '#207CFE'], wash: 30 },
]

// Copies text; where the clipboard is refused, selects the element's text so the reader
// can copy it by hand. Returns 'copied' or 'manual'.
export async function copyText(value, element) {
  try {
    await navigator.clipboard.writeText(value)
    return 'copied'
  } catch {
    if (element) {
      const range = document.createRange()
      range.selectNodeContents(element)
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
    }
    return 'manual'
  }
}

export const argsFor = q => ({ q, limit: 3 })

// The collections beyond the page's own trial, each with the page of the site it comes from,
// for the page's list of what else the MCP server searches.
export const otherPages = {
  journal_papers: '/library/papers', library_papers: '/atlas/', cs_conference_papers: '/library/conferences', scholars: '/library/scholars',
  scholar_papers: '/library/scholars', overseas_research: '/library/overseas', capital_deals: '/capital/', regulation: '/regulation/',
  events: '/events/', industry: '/industry/', replication_code: '/library/', open_source: '/library/opensource', resources: '/resources/',
  atlas_milestones: '/atlas/',
}

export function instructions(t, { client, setup, q, catalog }) {
  const term = JSON.stringify(q)
  if (!setup) return [
    t('agent.question', { term }),
    t('agent.tool', { args: JSON.stringify(argsFor(q)) }),
    t('agent.fallback', { catalog }),
  ].join('\n\n')
  const command = client === 'Codex' ? 'codex mcp add ai-finance-open-platform -- <node> <server.mjs>'
    : 'claude mcp add --transport stdio ai-finance-open-platform -- <node> <server.mjs>'
  return [
    t('agent.install', { client, repo }),
    client === 'WorkBuddy' ? t('agent.workbuddy') : t('agent.register', { command }),
    t('agent.verify', { term }),
  ].join('\n\n')
}

// Load indexes only on a new search. The keyword never leaves the page. Only the collections
// the page shows are downloaded (pageDatasets); the MCP server searches them all.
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
    await Promise.all(pageDatasets.map(async name => {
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
