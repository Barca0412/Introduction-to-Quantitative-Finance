// Generates the /library/ index pages from the PDFs that live in the repo.
// The PDFs never move; each entry links to the file on GitHub.
//
//   docs/library/reports.md     <- 资料/卖方金工研报/<series>/<file>.pdf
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

// Page text per language (keyed by locales.mjs `code`). A language without an entry
// here gets no library pages yet.
export const TEXT = {
  zh: {
    other: '其他',
    count: (n) => `${n} 份`,
    openFolder: '在 GitHub 打开目录',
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
      description: 'Papers on investor sentiment, text sentiment and behavioral finance, grouped by topic and journal, many from leading Chinese journals. Each links to the file.',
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

function renderGroups(groups, x) {
  return groups
    .map(([name, items]) => {
      const lines = items
        .sort((a, b) => collator.compare(a.at(-1), b.at(-1)))
        .map((parts) => `- [${escapeText(cleanFileTitle(basename(parts.at(-1), extname(parts.at(-1)))))}](${githubUrl('blob', parts)})`)
      // Other languages: "English name (原名)", with the Chinese name's anchor kept.
      const g = groupName(name, x.code || 'zh')
      const heading = g.original ? `${g.name} (${g.original}) {#${anchor(name)}}` : name
      return `## ${heading}\n\n${x.count(items.length)} · [${x.openFolder}](${githubUrl('tree', items[0].slice(0, -1))})\n\n${lines.join('\n')}\n`
    })
    .join('\n')
}

// YAML-safe frontmatter value (titles and descriptions may contain a colon).
const yamlValue = (s) => (/[:#]/.test(s) ? JSON.stringify(s) : s)

export function renderPage(x, { title, seoTitle, description, intro }, pdfs, depth) {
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
    renderGroups(groups, x),
  ].join('\n')
}

const SOURCES = {
  reports: { file: 'reports.md', root: ['资料', '卖方金工研报'], depth: 2 },
  papers: { file: 'papers.md', root: ['论文'], depth: 1 },
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (isMain) {
  const pdfs = Object.fromEntries(Object.entries(SOURCES).map(([key, s]) => [
    key, walk(join(ROOT, ...s.root)).filter((f) => extname(f).toLowerCase() === '.pdf'),
  ]))
  const written = []
  for (const locale of LOCALES) {
    const x = TEXT[locale.code]
    if (!x) { console.warn(`library: no page text for '${locale.code}' in gen_library.mjs, skipped`); continue }
    const L = (path) => localizePath(path, locale.code)
    const notice = x.notice(L)
    const outDir = join(ROOT, 'docs', ...(locale.prefix ? [locale.prefix] : []), 'library')
    mkdirSync(outDir, { recursive: true })
    for (const [key, s] of Object.entries(SOURCES)) {
      const page = { ...x[key], intro: x[key].intro(notice, L) }
      writeFileSync(join(outDir, s.file), renderPage(x, page, pdfs[key], s.depth))
    }
    written.push(`docs/${locale.prefix ? `${locale.prefix}/` : ''}library/`)
  }
  console.log(`library: ${pdfs.reports.length} reports, ${pdfs.papers.length} papers -> ${written.join(', ')}`)
}
