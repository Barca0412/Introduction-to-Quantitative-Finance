// Tell IndexNow (Bing and the other engines that share it) which pages of the main site are
// new or changed in this deployment, so they need not wait for the next crawl.
//
//   node scripts/site/indexnow.mjs <new sitemap.xml> [<previous sitemap.xml>] [--all] [--dry-run]
//
// Run by the deploy-server job after the site is published and verified. Compares the new
// sitemap with the one that was live before (<loc> not there before, or a different
// <lastmod>) and sends those URLs; with --all (the first run, when the key file was not live
// yet) it sends every URL in the sitemap. Without --all and without the previous sitemap
// (its download failed) it sends nothing, rather than everything again. Only this site's own URLs are sent. The key is public by design:
// it is also served at https://quant.hfthnu.com/<key>.txt. Never fails the deployment.
import { readFileSync, existsSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export const INDEXNOW_KEY = '2f2496c9aed1f323b95c87ca2245743c'
export const SITE = 'https://quant.hfthnu.com'
export const ENDPOINT = 'https://api.indexnow.org/indexnow'
const MAX_URLS = 10_000

/** { url: lastmod } from sitemap XML. */
export function sitemapEntries(text) {
  const out = new Map()
  for (const block of String(text || '').match(/<url>[\s\S]*?<\/url>/g) || []) {
    const loc = block.match(/<loc>([^<]+)<\/loc>/)?.[1]?.trim()
    if (loc) out.set(loc, block.match(/<lastmod>([^<]+)<\/lastmod>/)?.[1]?.trim() || '')
  }
  return out
}

/** URLs of `next` that are new or have a different lastmod than in `previous` (all with `all`). */
export function changedUrls(next, previous, { all = false, site = SITE } = {}) {
  const mine = [...next.keys()].filter((url) => url === site || url.startsWith(`${site}/`))
  return (all || !previous?.size ? mine : mine.filter((url) => !previous.has(url) || previous.get(url) !== next.get(url))).slice(0, MAX_URLS)
}

export function payload(urls, { key = INDEXNOW_KEY, site = SITE } = {}) {
  return { host: new URL(site).host, key, keyLocation: `${site}/${key}.txt`, urlList: urls }
}

async function main(argv) {
  const files = argv.filter((a) => !a.startsWith('--'))
  const all = argv.includes('--all')
  const dry = argv.includes('--dry-run')
  if (!files[0] || !existsSync(files[0])) { console.log('IndexNow: no sitemap given; nothing sent'); return }
  const next = sitemapEntries(readFileSync(files[0], 'utf8'))
  const previous = files[1] && existsSync(files[1]) ? sitemapEntries(readFileSync(files[1], 'utf8')) : null
  if (!all && !previous) { console.log('IndexNow: the previous sitemap is missing; nothing sent this time'); return }
  const urls = changedUrls(next, previous, { all })
  console.log(`IndexNow: ${urls.length} of ${next.size} sitemap URLs to send (${all ? 'all' : 'new or changed'})`)
  for (const url of urls.slice(0, 20)) console.log(`  ${url}`)
  if (urls.length > 20) console.log(`  … and ${urls.length - 20} more`)
  if (!urls.length || dry) return
  try {
    const response = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify(payload(urls)),
      signal: AbortSignal.timeout(30_000),
    })
    // 200 OK and 202 Accepted are success; 403 means the key file was not found yet.
    console.log(`IndexNow: HTTP ${response.status}${response.ok ? '' : ` ${await response.text().catch(() => '')}`.slice(0, 300)}`)
  } catch (error) {
    console.log(`IndexNow: request failed (${error.name}); the next deployment will send its own changes`)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv.slice(2))
