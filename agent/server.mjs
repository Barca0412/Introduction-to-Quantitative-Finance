import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { writeSnapshot, EXTRAS } from '../scripts/site/public_data.mjs'
import { createStore } from './store.mjs'
import { createCoverage } from './coverage.mjs'
import { createApplications, temporaryGrants } from './applications.mjs'
import { query } from './queries.mjs'
import { createServer, message } from './mcp.mjs'
import { isEntry } from './entry.mjs'

async function main() {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: {
    'data-dir': { type: 'string' }, coverage: { type: 'string' }, port: { type: 'string' }, host: { type: 'string' }, 'log-dir': { type: 'string' }, 'allowed-host': { type: 'string', multiple: true },
  } })
  const [command, target, input] = positionals
  if (values['data-dir'] === '') throw new Error('--data-dir must be a snapshot directory')
  const dir = values['data-dir'] && resolve(values['data-dir'])
  const get = createStore({ dir })
  // The paper index check_papers reads: a file kept off the public data directory (scripts/research/coverage.py).
  const coverage = values.coverage ?? process.env.FINPAPERRADAR_COVERAGE
  get.coverage = createCoverage(coverage && resolve(coverage))
  // Readers' applications for more (request_quota). Without a file they last as long as the process.
  get.applications = createApplications({ file: process.env.FINPAPERRADAR_APPLICATIONS ? resolve(process.env.FINPAPERRADAR_APPLICATIONS) : '', temporary: temporaryGrants() })
  if (!command) return createServer(get, { offline: Boolean(dir) }).connect(new StdioServerTransport())
  if (command === 'serve') return (await import('./http.mjs')).listen(get, values)
  if (command === 'config') {
    const args = [fileURLToPath(import.meta.url), ...(dir ? ['--data-dir', dir] : [])]
    return { mcpServers: { 'ai-finance-open-platform': { command: process.execPath, args } } }
  }
  if (command === 'call' && target) return query(get, target, JSON.parse(input ?? '{}'))
  if (command === 'snapshot' && target) {
    const names = await get.names()
    if (!names.length) throw new Error('No datasets in this catalog')
    const entries = await Promise.all(names.map(async name => [name, await get(name)]))
    const extras = await Promise.all(EXTRAS.map(async name => [name, await get.extra(name)]))
    return writeSnapshot(resolve(target), Object.fromEntries(entries), Object.fromEntries(extras), await get.studies())
  }
  throw new Error('Usage: node server.mjs [--data-dir DIR] [--coverage FILE] [config | call TOOL [JSON] | snapshot OUT | serve [--port N] [--log-dir DIR]]')
}

if (isEntry(import.meta.url)) {
  try {
    const result = await main()
    if (result && !result.listening) console.log(JSON.stringify(result, null, 2))
  } catch (error) {
    console.error(message(error))
    process.exitCode = 1
  }
}
