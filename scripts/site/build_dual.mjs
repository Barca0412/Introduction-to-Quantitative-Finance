// Builds what both deployments publish from one already-generated data snapshot:
// .site-build/server (the whole site) and .site-build/pages (redirects to it).
//
//   node scripts/site/build_dual.mjs            every part, in order (local use)
//   node scripts/site/build_dual.mjs <part>     one part: prepare, build, check, links, redirects
//
// deploy-site.yml runs the parts as separate steps, so a deployment shows which part it is in and how
// long each took (on 2026-12-29 one step held all five, and a build that never exited looked like a
// slow one for an hour). The parts share .site-build/build-state.json, written by `prepare`.
import { spawnSync, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { createHash } from 'node:crypto'
import { PAGES_BASE, writeRedirects } from './pages_redirect.mjs'
const output = resolve('.site-build')
const server = join(output, 'server')
const pages = join(output, 'pages')
const stateFile = join(output, 'build-state.json')
const siteUrl = process.env.SITE_URL || 'https://quant.hfthnu.com'
export const PARTS = ['prepare', 'build', 'check', 'links', 'redirects']

function run(command, args, env = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', env: { ...process.env, ...env } })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status || 1)
}
const manifestDigest = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
function state() {
  if (!existsSync(stateFile)) throw new Error(`${stateFile} is missing: run the "prepare" part first`)
  return JSON.parse(readFileSync(stateFile, 'utf8'))
}
const writeInfo = (dir, base) => {
  const { builtAt, digest } = state()
  const manifest = JSON.parse(readFileSync('docs/public/arxiv-data/manifest.json', 'utf8'))
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  writeFileSync(join(dir, 'build-info.json'), JSON.stringify({ commit, built_at: builtAt, manifest_sha256: digest, latest_published_date: manifest.latest_published_date, site_url: siteUrl, base }) + '\n')
}

const parts = {
  // The data snapshot and the search model; the time and the data this build stands for.
  prepare() {
    mkdirSync(output, { recursive: true })
    run(process.execPath, ['scripts/site/prepare_site.mjs'])
    run(process.execPath, ['scripts/site/prepare_search_model.mjs'])
    writeFileSync(stateFile, JSON.stringify({ builtAt: new Date().toISOString(), digest: manifestDigest('docs/public/arxiv-data/manifest.json') }) + '\n')
  },
  // One full build, for the main site. The Umami website ID is public; unset = no tracker.
  build() {
    const { builtAt, digest } = state()
    run('npm', ['run', 'docs:build', '--', '--outDir', server], {
      SITE_BASE: '/',
      SITE_URL: siteUrl,
      UMAMI_WEBSITE_ID: (process.env.UMAMI_WEBSITE_ID_MAIN || '').trim(),
      UMAMI_DOMAINS: new URL(siteUrl).hostname,
      // New or changed generated pages get this time as their <lastmod> (scripts/site/page_dates.mjs).
      SITE_BUILT_AT: builtAt,
      // Footer filing numbers belong to the hfthnu.com domain.
      SITE_FILING: 'cn',
      // Library PDFs link to the main site's own /files/ copy (scripts/site/library_files.mjs).
      SITE_FILES: '1',
      // Sign-in is on only when the repository variable SITE_ACCOUNT says "live": it needs the account
      // service behind the site's own address (scripts/site/account/README.md).
      VITE_ACCOUNT: (process.env.SITE_ACCOUNT || '').trim() === 'live' ? 'live' : 'off',
    })
    if (manifestDigest(join(server, 'arxiv-data/manifest.json')) !== digest) throw new Error('Data changed during the site build')
    writeInfo(server, '/')
    console.log(`Site build uses manifest SHA256 ${digest}`)
  },
  check() { run(process.execPath, ['scripts/site/check_build.mjs', server]) },
  links() { run(process.env.SITE_PYTHON || 'python3', ['scripts/site/check_links.py', server, '--base', '/']) },
  // GitHub Pages gets pages that open the same address on the main site (scripts/site/pages_redirect.mjs).
  redirects() {
    const made = writeRedirects({ server, out: pages, siteUrl, base: PAGES_BASE })
    writeInfo(pages, PAGES_BASE)
    console.log(`GitHub Pages: ${made.pages} redirect pages (${(made.bytes / 1e6).toFixed(1)} MB) and ${made.kept} files kept as they are`)
  },
}

// Run as a command (not when a test imports PARTS).
if (process.argv[1] && resolve(process.argv[1]) === resolve('scripts/site/build_dual.mjs')) {
  const asked = process.argv.slice(2)
  const unknown = asked.filter((name) => !PARTS.includes(name))
  if (unknown.length) { console.error(`Unknown part: ${unknown.join(', ')}. Parts: ${PARTS.join(', ')}`); process.exit(2) }
  for (const name of asked.length ? asked : PARTS) {
    const started = Date.now()
    parts[name]()
    console.log(`[build_dual] ${name}: ${((Date.now() - started) / 1000).toFixed(0)}s`)
  }
}
