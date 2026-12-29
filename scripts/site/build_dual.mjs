// Both deployments use one already-generated data snapshot.
import { spawnSync, execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { createHash } from 'node:crypto'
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
// Umami website IDs are public; they come from repository variables. Unset = no tracker.
const targets = [
  ['server', '/', process.env.UMAMI_WEBSITE_ID_MAIN, new URL(siteUrl).hostname],
  ['pages', '/Introduction-to-Quantitative-Finance/', process.env.UMAMI_WEBSITE_ID_PAGES, 'barca0412.github.io'],
]
for (const [name, base, umamiId, umamiDomain] of targets) {
  const outDir = join(output, name)
  run('npm', ['run', 'docs:build', '--', '--outDir', outDir], {
    SITE_BASE: base,
    SITE_URL: siteUrl,
    UMAMI_WEBSITE_ID: (umamiId || '').trim(),
    UMAMI_DOMAINS: umamiDomain,
    // One time for both builds: new or changed generated pages get it as their <lastmod>
    // (scripts/site/page_dates.mjs), so the two sitemaps and page-dates.json agree.
    SITE_BUILT_AT: builtAt,
    // Footer filing numbers belong to the hfthnu.com domain, so only the server build shows them.
    SITE_FILING: name === 'server' ? 'cn' : '',
    // The server build links library PDFs to its own /files/ copy (scripts/site/library_files.mjs).
    SITE_FILES: name === 'server' ? '1' : '',
    // Sign-in needs the account service behind the site's own address, which only the server has; the
    // Pages copy is always built without it, whatever the variable says.
    VITE_ACCOUNT: name === 'server' && (process.env.SITE_ACCOUNT || '').trim() === 'live' ? 'live' : 'off',
  })
  const actual = createHash('sha256').update(readFileSync(join(outDir, 'arxiv-data/manifest.json'))).digest('hex')
  if (actual !== digest) throw new Error('Data changed between the two site builds')
  writeFileSync(join(outDir, 'build-info.json'), JSON.stringify({ commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), built_at: builtAt, manifest_sha256: digest, latest_published_date: JSON.parse(manifest).latest_published_date, site_url: siteUrl, base }) + '\n')
  run(process.execPath, ['scripts/site/check_build.mjs', outDir])
  run(process.env.SITE_PYTHON || 'python3', ['scripts/site/check_links.py', outDir, '--base', base])
}
console.log(`Both site builds use manifest SHA256 ${digest}`)
