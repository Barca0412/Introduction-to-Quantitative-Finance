// Daily README refresh, for every README language in README_LANGS:
//   - the language switch line at the top (<!-- LANG_SWITCH -->),
//   - the FinPaperRadar status block (<!-- ARXIV_RADAR_STATUS -->),
//   - that language's three images (hero, radar snapshot, pipeline),
//   - the core contributors block (<!-- CORE_CONTRIBUTORS -->) and its cards, shared by all languages
//     (readme_contributors.mjs). `--contributors-only` refreshes just this part and needs no stats file.
// To add a language: add an entry to README_LANGS, its text table to STRINGS in
// readme_svg.mjs and SUMMARY below (both fall back to English), and create its README
// with both marker pairs. See .github/CONTRIBUTING.md, "添加一种新语言".
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { CONTRIBUTORS, CONTRIBUTORS_DIR, contributorsBlock, loadCoreContributors, writeContributorCards } from './readme_contributors.mjs'
import { esc, fmt, heroSvg, pauseLine, radarPipelineSvg, radarSnapshotSvg, snapshotDescription } from './readme_svg.mjs'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const BASE_DIR = process.env.README_BASE_DIR || path.resolve(__dirname, '..', '..')

const STATS_FILE = path.join(BASE_DIR, 'data', 'stats.json')
const REPORTS_DIR = path.join(BASE_DIR, '资料', '卖方金工研报')

// Paths are relative to the repository root. The first entry is the default README.
// site: that language's home on the website (docs/.vitepress/locales.mjs).
export const README_LANGS = [
  { code: 'zh', label: '简体中文', file: 'README.md', assets: '.github/assets', site: 'https://quant.hfthnu.com/' },
  { code: 'en', label: 'English', file: '.github/i18n/README.en.md', assets: '.github/assets/en', site: 'https://quant.hfthnu.com/en/' },
]

const STATUS = ['<!-- ARXIV_RADAR_STATUS:START -->', '<!-- ARXIV_RADAR_STATUS:END -->']
const SWITCH = ['<!-- LANG_SWITCH:START -->', '<!-- LANG_SWITCH:END -->']

function formatDate(value) {
  if (!value) return 'N/A'
  return new Date(value).toISOString().slice(0, 10)
}

/** A link from one repository file to another, as written in Markdown/HTML. */
export function relLink(fromFile, target) {
  const rel = path.posix.relative(path.posix.dirname(fromFile), target)
  return rel.startsWith('../') ? rel : `./${rel}`
}

/** "简体中文 · English": the current language in bold, the others linked. */
export function langSwitchBlock(current, langs = README_LANGS) {
  const items = langs.map((l) => (l.code === current.code ? `<strong>${esc(l.label)}</strong>` : `<a href="${relLink(current.file, l.file)}">${esc(l.label)}</a>`))
  return [SWITCH[0], `<p align="center">${items.join(' · ')}</p>`, SWITCH[1]].join('\n')
}

// The sentence under the snapshot card, per language; languages without one use English.
const SUMMARY = {
  zh(stats, latestUpdate) {
    const site = stats.site_summary || {}
    const since = site.since ? `，${String(site.since).slice(0, 4)} 年起` : ''
    let text = `截至 ${latestUpdate}，网站收录 ${fmt(site.papers ?? 0)} 篇 AI × 金融论文（核心 ${fmt(site.core_papers ?? 0)} 篇${since}），最新一篇发表于 ${site.latest || 'N/A'}。`
    const schedule = stats.arxiv_schedule
    if (schedule?.level === 'holiday' && schedule.notice_zh) {
      const link = schedule.link_text_zh
      text += link && schedule.source_url ? schedule.notice_zh.replace(link, `[${link}](${schedule.source_url})`) : schedule.notice_zh
    } else if (schedule?.level) {
      text += pauseLine(schedule, 'zh')
    }
    return text
  },
  en(stats, latestUpdate) {
    const site = stats.site_summary || {}
    const summary = stats.summary || {}
    const since = site.since ? `, since ${String(site.since).slice(0, 4)}` : ''
    let text = `As of ${latestUpdate}, the site lists ${fmt(site.papers ?? 0)} AI × finance papers (${fmt(site.core_papers ?? 0)} core${since}); the newest was published on ${site.latest || 'N/A'}.`
    if (summary.total_papers) text += ` The open dataset holds all ${fmt(summary.total_papers)} papers fetched so far, relevant or not.`
    // notice_en (arxiv_calendar.py) already links to arXiv's schedule page.
    if (stats.arxiv_schedule?.notice_en) text += ` ${stats.arxiv_schedule.notice_en}`
    return text
  },
}

export function summaryText(stats, latestUpdate, code = 'zh') {
  return (SUMMARY[code] || SUMMARY.en)(stats, latestUpdate)
}

/** The status block for one README: the snapshot card, then the sentence under it. */
export function buildStatusBlock(stats, lang = README_LANGS[0]) {
  const latestUpdate = formatDate(stats.last_updated)
  const img = relLink(lang.file, `${lang.assets}/radar-snapshot.svg`)
  return [
    STATUS[0],
    '<p align="center">',
    `  <a href="${lang.site}arxiv/"><img src="${img}" width="100%" alt="${esc(snapshotDescription(stats, { lang: lang.code }))}"></a>`,
    '</p>',
    '',
    summaryText(stats, latestUpdate, lang.code),
    STATUS[1],
  ].join('\n')
}

/** Replace the text between a marker pair; null when the markers are missing. */
export function replaceBlock(text, [start, end], replacement) {
  const pattern = new RegExp(`${start}[\\s\\S]*?${end}`)
  // A function replacement, so "$" in the text is never read as a regex group.
  return pattern.test(text) ? text.replace(pattern, () => replacement) : null
}

async function readJson(file) {
  return JSON.parse(await fs.readFile(path.join(BASE_DIR, file), 'utf8'))
}

// Same rule as scripts/site/gen_library.mjs: every PDF under 资料/卖方金工研报.
async function countReports(dir = REPORTS_DIR) {
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
  let n = 0
  for (const e of entries) {
    if (e.isDirectory()) n += await countReports(path.join(dir, e.name))
    else if (path.extname(e.name).toLowerCase() === '.pdf') n += 1
  }
  return n
}

// Report PDFs served from the site, kept out of git (data/library/external.json).
async function countExternalReports() {
  const { files } = await readJson('data/library/external.json')
  return files.filter((f) => f.path.startsWith('资料/卖方金工研报/') && f.path.toLowerCase().endsWith('.pdf')).length
}

export async function readmeFacts(stats) {
  const site = stats.site_summary || {}
  const summary = stats.summary || {}
  return {
    sitePapers: site.papers ?? 0,
    reports: (await countReports()) + (await countExternalReports()),
    companies: (await readJson('data/capital/capital.json')).companies.length,
    datasetPapers: summary.total_papers ?? 0,
    latest: site.latest || summary.latest_published_date || '',
  }
}

/** Write one language's three images into `dir`. */
export async function writeSvgs(stats, { lang = 'zh', dir, facts } = {}) {
  facts = facts || (await readmeFacts(stats))
  const categories = (stats.summary || {}).monitored_categories ?? 15
  await fs.mkdir(dir, { recursive: true })
  await Promise.all([
    fs.writeFile(path.join(dir, 'hero.svg'), heroSvg(facts, lang)),
    fs.writeFile(path.join(dir, 'radar-snapshot.svg'), radarSnapshotSvg(stats, { lang })),
    fs.writeFile(path.join(dir, 'radar-pipeline.svg'), radarPipelineSvg({ categories, lang })),
  ])
  return facts
}

/**
 * One README with its core contributors block rewritten. The text comes back unchanged when there is
 * no list (it could not be fetched) or when this README has no such block.
 */
export function withContributors(text, contributors, lang) {
  if (!contributors) return text
  const block = contributorsBlock(contributors, { lang: lang.code, imgDir: relLink(lang.file, CONTRIBUTORS_DIR) })
  return replaceBlock(text, CONTRIBUTORS, block) ?? text
}

/** Refresh only the core contributors: the block in every README and the cards. Returns the files it rewrote. */
export async function updateContributors(contributors, { baseDir = BASE_DIR, langs = README_LANGS } = {}) {
  if (!contributors) return []
  const done = []
  for (const lang of langs) {
    const file = path.join(baseDir, lang.file)
    const original = await fs.readFile(file, 'utf8')
    const next = withContributors(original, contributors, lang)
    if (next !== original) {
      await fs.writeFile(file, next)
      done.push(lang.file)
    }
  }
  await writeContributorCards(contributors, path.join(baseDir, CONTRIBUTORS_DIR))
  return done
}

/**
 * Refresh every README in `langs`; returns the files it rewrote. `contributors` is the list from
 * loadCoreContributors(); without one the contributors block and its cards stay as they are.
 */
export async function updateAll(stats, { baseDir = BASE_DIR, langs = README_LANGS, contributors = null } = {}) {
  const facts = await readmeFacts(stats)
  const done = []
  for (const lang of langs) {
    const file = path.join(baseDir, lang.file)
    const original = await fs.readFile(file, 'utf8')
    const withStatus = replaceBlock(original, STATUS, buildStatusBlock(stats, lang))
    if (withStatus == null) throw new Error(`${lang.file}: README status block markers not found`)
    const withSwitch = replaceBlock(withStatus, SWITCH, langSwitchBlock(lang, langs))
    if (withSwitch == null) throw new Error(`${lang.file}: language switch markers not found`)
    await fs.writeFile(file, withContributors(withSwitch, contributors, lang))
    await writeSvgs(stats, { lang: lang.code, dir: path.join(baseDir, lang.assets), facts })
    done.push(lang.file)
  }
  if (contributors) await writeContributorCards(contributors, path.join(baseDir, CONTRIBUTORS_DIR))
  return { files: done, facts }
}

async function main() {
  // In Actions the job's own token lifts the rate limit; without one the public limit applies.
  const contributors = await loadCoreContributors({
    repo: process.env.GITHUB_REPOSITORY || undefined,
    token: process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '',
  })
  const who = contributors ? contributors.map((c) => c.login).join(', ') || 'nobody' : 'left as they are'
  if (process.argv.includes('--contributors-only')) {
    const files = await updateContributors(contributors)
    console.log(`Core contributors: ${who}. Rewrote ${files.join(', ') || 'no README'}`)
    return
  }
  const stats = JSON.parse(await fs.readFile(STATS_FILE, 'utf8'))
  const { files, facts } = await updateAll(stats, { contributors })
  console.log(`Updated ${files.join(', ')} and their images (${JSON.stringify(facts)}); core contributors: ${who}`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch((error) => {
    console.error(error)
    process.exit(1)
  })
}
