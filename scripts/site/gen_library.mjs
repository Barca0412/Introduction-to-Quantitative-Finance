// Generates the /library/ index pages from the PDFs that live in the repo.
// Each entry links to the site's own reader (library/read); external files live outside Git.
//
//   docs/library/reports.md     <- <ReportCatalog /> (资料/卖方金工研报/<series>/<file>.pdf via library.data.js)
//   docs/library/papers.md      <- 论文/<topic>/**/<file>.pdf
//   docs/<prefix>/library/*.md  <- the same pages for every other language in TEXT
//
// Folder and file names stay as they are in the repo (Chinese); only the page text
// around them is translated. All outputs are git-ignored and rebuilt by
// `npm run docs:dev|docs:build`.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, basename, extname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ROOT, collator, walk, repoPath, githubUrl, escapeText, anchor } from './lib.mjs'
import { LOCALES, localizePath } from '../../docs/.vitepress/locales.mjs'
import { groupName, cleanFileTitle } from '../../docs/.vitepress/theme/libraryNames.mjs'
import { reproByReport } from './library_repro.mjs'
import { isExternal, libraryPdfs } from './library_index.mjs'
import { readerQuery } from './library_files.mjs'

// A file's link: its GitHub page, or for files kept outside Git (library_index.mjs) the main
// site's reader. On the server build config.ts turns both into links to its own reader.
const SITE_ORIGIN = (process.env.SITE_URL || 'https://quant.hfthnu.com').replace(/\/$/, '')
export const fileLink = (parts) => (isExternal(parts.join('/')) ? `${SITE_ORIGIN}/library/read${readerQuery(parts)}` : githubUrl('blob', parts))

// Page text per language (keyed by locales.mjs `code`). A language without an entry
// here gets no library pages yet.
export const TEXT = {
  zh: {
    other: '其他',
    count: (n) => `${n} 份`,
    openFolder: '在 GitHub 打开目录',
    repro: '复现代码',
    readerTitle: '阅读',
    codeTitle: '复现代码',
    tocItem: (name, n) => `- [${name}](#${anchor(name)})（${n}）`,
    code: 'zh',
    total: (n) => `共 ${n} 份，按目录分组：`,
    notice: (L) => `研报和论文的版权归原作者和原机构所有，这里只做学习研究用的索引，文件保存在 GitHub 仓库里。如果权利人认为某份文件不宜公开，请通过[关于页](${L('/about')}#合作与联系)联系我们处理。`,
    reports: {
      title: '卖方金工研报目录',
      description: '按系列整理的卖方金融工程研报目录：华泰人工智能、华泰多因子、海通、另类交易策略、基金研究等，每份都链接到 GitHub 上的原文件。',
      intro: (notice) => `按券商和系列整理的金融工程研报。${notice}`,
    },
    papers: {
      title: '论文目录',
      description: '投资者情绪、行为金融学等方向的学术论文目录，按主题分组，每篇都链接到 GitHub 上的原文件。',
      intro: (notice, L) => `按主题整理的学术论文。最新的 AI × 金融论文请看[论文雷达](${L('/arxiv/')})。${notice}`,
    },
  },
  en: {
    other: 'Other',
    count: (n) => `${n} ${n === 1 ? 'file' : 'files'}`,
    openFolder: 'Open the folder on GitHub',
    repro: 'Reproduction code',
    readerTitle: 'Reader',
    codeTitle: 'Reproduction code',
    // Group names: English name (the repository's Chinese folder name); the anchor stays Chinese.
    tocItem: (name, n) => { const g = groupName(name, 'en'); return `- [${g.name}${g.original ? ` (${g.original})` : ''}](#${anchor(name)}) (${n})` },
    code: 'en',
    total: (n) => `${n} ${n === 1 ? 'file' : 'files'} in all, grouped by folder:`,
    notice: (L) => 'Copyright in the reports and papers stays with their original authors and institutions. This is only an index for study and research; the files are kept in the GitHub repository. If you hold the rights to a file and think it should not be public, please contact us through the [about page](' + L('/about') + '#collaboration-and-contact) and we will deal with it.',
    reports: {
      title: 'Sell-side quant reports',
      seoTitle: 'Chinese Broker Quant Reports: Haitong, Huatai & More',
      description: 'Index of financial engineering (quant) reports from Chinese brokers: Haitong stock-selection factor series, Huatai AI and multi-factor series. In Chinese.',
      intro: (notice) => `Financial engineering research reports from Chinese brokers, grouped by broker and series. The reports and their folder names are in Chinese. ${notice}`,
    },
    papers: {
      title: 'Papers',
      seoTitle: 'Investor Sentiment & Behavioral Finance Papers List',
      description: 'Papers on investor sentiment, text sentiment and behavioral finance, grouped by topic and journal, many from leading Chinese journals. Links go to GitHub.',
      intro: (notice, L) => `Academic papers grouped by topic. Folder names are in Chinese. For the latest AI × finance papers, see the [Paper Radar](${L('/arxiv/')}). ${notice}`,
    },
  },
}

function group(files, depth, other) {
  const groups = new Map()
  for (const full of files) {
    const parts = repoPath(full)
    const key = parts.slice(depth, -1).join(' / ') || other
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(parts)
  }
  return [...groups.entries()].sort(([a], [b]) => collator.compare(a, b))
}

function renderGroups(groups, x, repro = new Map()) {
  return groups
    .map(([name, items]) => {
      const lines = items
        .sort((a, b) => collator.compare(a.at(-1), b.at(-1)))
        .map((parts) => {
          const code = (repro.get(parts.join('/')) || []).map((r) => ` · [${x.repro}](${r.codeUrl})`).join('')
          return `- [${escapeText(cleanFileTitle(basename(parts.at(-1), extname(parts.at(-1)))))}](${fileLink(parts)})${code}`
        })
      // Other languages: "English name (原名)", with the Chinese name's anchor kept.
      const g = groupName(name, x.code || 'zh')
      const heading = g.original ? `${g.name} (${g.original}) {#${anchor(name)}}` : name
      const folder = items[0].slice(0, -1)
      const open = isExternal(folder.join('/') + '/') ? '' : ` · [${x.openFolder}](${githubUrl('tree', folder)})`
      return `## ${heading}\n\n${x.count(items.length)}${open}\n\n${lines.join('\n')}\n`
    })
    .join('\n')
}

// YAML-safe frontmatter value (titles and descriptions may contain a colon).
const yamlValue = (s) => (/[:#]/.test(s) ? JSON.stringify(s) : s)

export function renderPage(x, { title, seoTitle, description, intro }, pdfs, depth, repro = new Map()) {
  const groups = group(pdfs, depth, x.other)
  const toc = groups.map(([name, items]) => x.tocItem(name, items.length)).join('\n')
  return [
    '---',
    `title: ${yamlValue(title)}`,
    ...(seoTitle ? [`seoTitle: ${yamlValue(seoTitle)}`] : []),
    `description: ${yamlValue(description)}`,
    'outline: false',
    '---',
    '',
    `<!-- Generated by scripts/site/gen_library.mjs. Do not edit by hand. -->`,
    '',
    `# ${title}`,
    '',
    intro,
    '',
    x.total(pdfs.length),
    '',
    toc,
    '',
    renderGroups(groups, x, repro),
  ].join('\n')
}

// The reports page is the ReportCatalog component (filters, dates, brokers), rendered at build
// time from library.data.js; only its frontmatter is written here.
export function renderCatalogPage({ title, seoTitle, description }) {
  return [
    '---',
    `title: ${yamlValue(title)}`,
    ...(seoTitle ? [`seoTitle: ${yamlValue(seoTitle)}`] : []),
    `description: ${yamlValue(description)}`,
    'layout: page',
    'sidebar: false',
    '---',
    '',
    `<!-- Generated by scripts/site/gen_library.mjs. Do not edit by hand. -->`,
    '',
    '<ReportCatalog />',
    '',
  ].join('\n')
}

// The PDF reader page (PdfReader component, /library/read?f=…): noindex, see config.ts.
export function renderReaderPage(title) {
  return ['---', `title: ${yamlValue(title)}`, 'layout: page', 'sidebar: false', '---', '',
    '<!-- Generated by scripts/site/gen_library.mjs. Do not edit by hand. -->', '', '<PdfReader />', ''].join('\n')
}

const SOURCES = {
  reports: { file: 'reports.md', root: ['资料', '卖方金工研报'], depth: 2 },
  papers: { file: 'papers.md', root: ['论文'], depth: 1 },
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (isMain) {
  const pdfs = Object.fromEntries(Object.entries(SOURCES).map(([key, s]) => [
    key, libraryPdfs(s.root.join('/') + '/').map((p) => join(ROOT, ...p.split('/'))),
  ]))
  const written = []
  const repro = reproByReport()
  for (const locale of LOCALES) {
    const x = TEXT[locale.code]
    if (!x) { console.warn(`library: no page text for '${locale.code}' in gen_library.mjs, skipped`); continue }
    const L = (path) => localizePath(path, locale.code)
    const notice = x.notice(L)
    const outDir = join(ROOT, 'docs', ...(locale.prefix ? [locale.prefix] : []), 'library')
    mkdirSync(outDir, { recursive: true })
    for (const [key, s] of Object.entries(SOURCES)) {
      const page = { ...x[key], intro: x[key].intro(notice, L) }
      writeFileSync(join(outDir, s.file), key === 'reports' ? renderCatalogPage(page) : renderPage(x, page, pdfs[key], s.depth, repro))
    }
    writeFileSync(join(outDir, 'read.md'), renderReaderPage(x.readerTitle))
    writeFileSync(join(outDir, 'code.md'), renderReaderPage(x.codeTitle).replace('<PdfReader />', '<CodeViewer />'))
    written.push(`docs/${locale.prefix ? `${locale.prefix}/` : ''}library/`)
  }
  console.log(`library: ${pdfs.reports.length} reports, ${pdfs.papers.length} papers -> ${written.join(', ')}`)
}
