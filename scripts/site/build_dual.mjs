// Builds what both deployments publish from one already-generated data snapshot:
// .site-build/server (the whole site) and .site-build/pages (redirects to it).
import { spawnSync, execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { createHash } from 'node:crypto'
import { PAGES_BASE, writeRedirects } from './pages_redirect.mjs'
const output = resolve('.site-build')
mkdirSync(output, { recursive: true })
function run(command, args, env = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', env: { ...process.env, ...env } })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status || 1)
}
run(process.execPath, ['scripts/site/prepare_site.mjs'])
run(process.execPath, ['scripts/site/prepare_search_model.mjs'])
const manifest = readFileSync('docs/public/arxiv-data/manifest.json')
const digest = createHash('sha256').update(manifest).digest('hex')
const siteUrl = process.env.SITE_URL || 'https://quant.hfthnu.com'
const builtAt = new Date().toISOString()
// One full build, for the main site. GitHub Pages gets pages that open the same address there
// (scripts/site/pages_redirect.mjs). The Umami website ID is public; unset = no tracker.
const server = join(output, 'server')
const pages = join(output, 'pages')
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
const actual = createHash('sha256').update(readFileSync(join(server, 'arxiv-data/manifest.json'))).digest('hex')
if (actual !== digest) throw new Error('Data changed during the site build')
const info = { commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), built_at: builtAt, manifest_sha256: digest, latest_published_date: JSON.parse(manifest).latest_published_date, site_url: siteUrl }
const writeInfo = (dir, base) => writeFileSync(join(dir, 'build-info.json'), JSON.stringify({ ...info, base }) + '\n')
writeInfo(server, '/')
run(process.execPath, ['scripts/site/check_build.mjs', server])
run(process.env.SITE_PYTHON || 'python3', ['scripts/site/check_links.py', server, '--base', '/'])
const made = writeRedirects({ server, out: pages, siteUrl, base: PAGES_BASE })
writeInfo(pages, PAGES_BASE)
console.log(`GitHub Pages: ${made.pages} redirect pages (${(made.bytes / 1e6).toFixed(1)} MB) and ${made.kept} files kept as they are`)
console.log(`Site build uses manifest SHA256 ${digest}`)
