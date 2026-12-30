// Generates the library pages. The page itself is the ReportCatalog component (library.data.js);
// only the frontmatter is written here.
//
//   docs/library/index.md       <- written by hand: <ReportCatalog /> (sell-side reports)
//   docs/library/papers.md      <- <ReportCatalog kind="papers" />   (论文/<topic>/**/<file>.pdf)
//   docs/library/overseas.md    <- <ReportCatalog kind="overseas" /> (data/library/overseas.yaml)
//   docs/library/conferences.md <- <ReportCatalog kind="conferences" /> (scripts/conferences/)
//   docs/library/opensource.md  <- <ReportCatalog kind="opensource" /> (data/library/opensource.yaml)
//   docs/library/reports.md     <- the old report index's address: sends readers to /library/
//   docs/library/read.md, code.md  the PDF reader and the code page
//   docs/library/session.md    <- one session of a conference meeting (/library/session?m=…&s=…)
//   docs/public/library-data/conferences.json  <- data/conferences/site.json: the conference paper
//                               list, fetched by the page (too big to build into it)
//   docs/public/library-data/sessions/<conf>-<year>.json  <- data/conferences/sessions.json, one
//                               file per meeting, fetched by the session page
//   docs/public/library-data/scholars.json, cs-conferences.json, scholars/<id>.json,
//   scholar-papers-{finance,ai}.json  <- data/research/
//                               (scripts/research/release.py): the scholar directory, the finance
//                               papers of CS conferences, and each scholar's working papers
//   docs/library/scholars.md   <- <ReportCatalog kind="scholars" />
//   docs/<prefix>/library/*.md  <- the same pages for every other language in TEXT
//
// All outputs are git-ignored and rebuilt by `npm run docs:dev|docs:build`.
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ROOT, githubUrl } from './lib.mjs'
import { LOCALES } from '../../docs/.vitepress/locales.mjs'
import { isExternal, libraryPdfs } from './library_index.mjs'
import { readerQuery } from './library_files.mjs'
import { scholarPapers } from './scholar_papers.mjs'
import { PAPERS_FILE, libraryPageFinder } from './paper_library.mjs'
import { enrichConferenceItems, enrichCsRows, loadCsPapers } from './cs_papers.mjs'

// A file's link: its GitHub page, or for files kept outside Git (library_index.mjs) the main
// site's reader. On the server build config.ts turns both into links to its own reader.
const SITE_ORIGIN = (process.env.SITE_URL || 'https://quant.hfthnu.com').replace(/\/$/, '')
export const fileLink = (parts) => (isExternal(parts.join('/')) ? `${SITE_ORIGIN}/library/read${readerQuery(parts)}` : githubUrl('blob', parts))

// Page text per language (keyed by locales.mjs `code`). A language without an entry
// here gets no library pages yet.
export const TEXT = {
  zh: {
    readerTitle: '阅读',
    sessionTitle: '会议场次',
    codeTitle: '复现代码',
    moved: '研报目录已经并入资料库，正在跳转。',
    library: '资料库',
    papers: {
      title: '金融经济期刊与工作论文',
      description: '海外期刊 2025 年 12 月以来、国内期刊 2023 年 10 月以来发表的金融学与经济学新论文，以及按主题整理、可在本站在线阅读的精选论文：投资者情绪、行为金融学、因子挖掘与 AI 量化等方向。',
    },
    conferences: {
      title: '会议论文',
      description: '金融学会议（AFA、CICF、中国金融学术年会、中国金融学年会、EFA）议程中的论文，附中文标题、场次与概括及历届统计看板；以及 NeurIPS、ICML、KDD、ACL、ICAIF 等 14 个计算机会议中研究金融问题的论文，逐篇标注是否使用 AI 方法。',
    },
    scholars: {
      title: '学者名录',
      description: 'NBER 资产定价、公司金融、国际金融与宏观经济学、货币经济学四个研究项目的学者，以及发表过 AI × 金融论文的计算机学者和经济学者：所在机构、研究方向和全部工作论文，逐篇链接原文；附 NBER 收录范围对照和按论文主题筛选。',
    },
    overseas: {
      title: '海外机构研究',
      description: '海外资管机构、学术数据库和策略库公开的量化研究入口：AQR、Robeco、Man Institute、Research Affiliates、MSCI、Open Source Asset Pricing、Kenneth French 数据库、SSRN、Quantpedia 等，附一句话说明，全部链接到原网站。',
    },
    opensource: {
      title: '开源项目',
      description: '精选的量化金融开源项目：多因子框架、回测引擎、因子挖掘、机器学习与强化学习交易、组合优化、高频交易、金融数据接口，每项附一句推荐理由，另有按需求的组合方案和学习路径。',
    },
  },
  en: {
    readerTitle: 'Reader',
    sessionTitle: 'Conference session',
    codeTitle: 'Replication code',
    moved: 'The report index is now part of the library. Taking you there.',
    library: 'Library',
    papers: {
      title: 'Finance & Economics Journals',
      seoTitle: 'New Finance Journal Papers & Selected Quant Papers',
      description: 'New finance and economics papers from international journals since December 2025 and from Chinese journals since October 2023, and selected papers on investor sentiment, behavioral finance, factor mining and AI in quant investing, readable online on this site.',
    },
    conferences: {
      title: 'Conference Papers',
      seoTitle: 'Finance Conference Papers & Finance Papers at CS Conferences',
      description: 'Papers from AFA, CICF, CFRC, CFAM and EFA programs with dashboards, and finance papers at 14 computer-science conferences such as NeurIPS, ICML, KDD, ACL and ICAIF, each marked for whether it uses AI.',
    },
    scholars: {
      title: 'Scholar Directory',
      seoTitle: 'Finance Scholars (NBER) & AI × Finance Scholars',
      description: 'Members of the NBER Asset Pricing, Corporate Finance, International Finance and Macroeconomics, and Monetary Economics programs, and computer scientists and economists with AI × finance papers: affiliations, programs and all working papers, each linked to the source, with NBER coverage and a filter by paper topic.',
    },
    overseas: {
      title: 'Quant Research from International Firms',
      seoTitle: 'International Quant Research: AQR, J.P. Morgan, PIMCO & More',
      description: 'Free research from AQR, Goldman Sachs, J.P. Morgan, PIMCO and others, collected weekly with a one-line note on each, plus research libraries and data sources.',
    },
    opensource: {
      title: 'Open-Source Projects',
      seoTitle: 'Curated Open-Source Quant Finance Libraries & Tools',
      description: 'Open-source quant projects for backtesting, factor mining, portfolio optimization, RL trading, HFT and data APIs, each with a reason to use it.',
    },
  },
}

// YAML-safe frontmatter value (titles and descriptions may contain a colon).
const yamlValue = (s) => (/[:#]/.test(s) ? JSON.stringify(s) : s)

// A library page: the ReportCatalog component for one part (kind), rendered at build time from
// library.data.js; only its frontmatter is written here.
export function renderCatalogPage({ title, seoTitle, description }, kind = 'reports') {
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
    kind === 'reports' ? '<ReportCatalog />' : `<ReportCatalog kind="${kind}" />`,
    '',
  ].join('\n')
}

// The PDF reader page (PdfReader component, /library/read?f=…): noindex, see config.ts.
export function renderReaderPage(title) {
  return ['---', `title: ${yamlValue(title)}`, 'layout: page', 'sidebar: false', '---', '',
    '<!-- Generated by scripts/site/gen_library.mjs. Do not edit by hand. -->', '', '<PdfReader />', ''].join('\n')
}

// The old report index (/library/reports): its links (README, search engines, old bookmarks)
// go on to /library/, with the filters (?series=…) and the group anchor (#基金研究) kept.
// noindex and out of the sitemap (config.ts).
export function renderMovedPage(x) {
  const go = "location.replace('./' + location.search + location.hash)"
  return ['---', `title: ${yamlValue(x.library)}`, 'layout: page', 'sidebar: false', 'head:',
    '  - - meta', "    - http-equiv: refresh", '      content: "1; url=./"',
    '  - - script', '    - {}', `    - ${JSON.stringify(go)}`, '---', '',
    '<!-- Generated by scripts/site/gen_library.mjs. Do not edit by hand. -->', '',
    `<script setup>\nimport { onMounted } from 'vue'\nonMounted(() => { ${go} })\n</script>`, '',
    `<p class="moved">${x.moved} <a href="./">${x.library}</a></p>`, ''].join('\n')
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (isMain) {
  const written = []
  for (const locale of LOCALES) {
    const x = TEXT[locale.code]
    if (!x) { console.warn(`library: no page text for '${locale.code}' in gen_library.mjs, skipped`); continue }
    const outDir = join(ROOT, 'docs', ...(locale.prefix ? [locale.prefix] : []), 'library')
    mkdirSync(outDir, { recursive: true })
    writeFileSync(join(outDir, 'papers.md'), renderCatalogPage(x.papers, 'papers'))
    writeFileSync(join(outDir, 'overseas.md'), renderCatalogPage(x.overseas, 'overseas'))
    writeFileSync(join(outDir, 'conferences.md'), renderCatalogPage(x.conferences, 'conferences'))
    writeFileSync(join(outDir, 'opensource.md'), renderCatalogPage(x.opensource, 'opensource'))
    writeFileSync(join(outDir, 'scholars.md'), renderCatalogPage(x.scholars, 'scholars'))
    writeFileSync(join(outDir, 'reports.md'), renderMovedPage(x))
    writeFileSync(join(outDir, 'read.md'), renderReaderPage(x.readerTitle))
    writeFileSync(join(outDir, 'code.md'), renderReaderPage(x.codeTitle).replace('<PdfReader />', '<CodeViewer />'))
    writeFileSync(join(outDir, 'session.md'), renderReaderPage(x.sessionTitle).replace('<PdfReader />', '<ConferenceSession />'))
    written.push(`docs/${locale.prefix ? `${locale.prefix}/` : ''}library/`)
  }
  const confList = join(ROOT, 'data', 'conferences', 'site.json')
  const confOut = join(ROOT, 'docs', 'public', 'library-data')
  mkdirSync(confOut, { recursive: true })
  const csExtra = loadCsPapers()
  // Finance conference papers that won an award carry `aw` (scripts/cs_papers/site.py).
  if (existsSync(confList)) writeFileSync(join(confOut, 'conferences.json'), JSON.stringify(enrichConferenceItems(JSON.parse(readFileSync(confList, 'utf8')), csExtra)))
  else writeFileSync(join(confOut, 'conferences.json'), '{"sources":[],"items":[]}\n')
  const sessionsFile = join(ROOT, 'data', 'conferences', 'sessions.json')
  const sessionsOut = join(confOut, 'sessions')
  rmSync(sessionsOut, { recursive: true, force: true })
  mkdirSync(sessionsOut, { recursive: true })
  const meetings = existsSync(sessionsFile) ? JSON.parse(readFileSync(sessionsFile, 'utf8')).meetings || {} : {}
  for (const [key, meeting] of Object.entries(meetings)) writeFileSync(join(sessionsOut, `${key}.json`), JSON.stringify(meeting))
  // 学者名录 and 会议论文 → 计算机会议 (scripts/research/release.py): the directory and the conference
  // list as files of their own, and each scholar's working papers in a file per scholar, fetched
  // when the reader opens that scholar.
  const researchDir = join(ROOT, 'data', 'research')
  const scholarsOut = join(confOut, 'scholars')
  rmSync(scholarsOut, { recursive: true, force: true })
  mkdirSync(scholarsOut, { recursive: true })
  for (const name of ['scholars.json', 'cs-conferences.json']) {
    if (existsSync(join(researchDir, name))) copyFileSync(join(researchDir, name), join(confOut, name))
    else rmSync(join(confOut, name), { force: true })
  }
  // A conference paper with a page of its own here (/paper/<slug>/) carries the slug as `p`, so
  // the list opens that page. A paper on the radar already carries `radar`.
  // Each row also carries its Chinese title, summary, tags, institutions and awards (cs_papers.mjs).
  const csFile = join(confOut, 'cs-conferences.json')
  if (existsSync(csFile)) {
    const cs = enrichCsRows(JSON.parse(readFileSync(csFile, 'utf8')), csExtra)
    const pageOf = existsSync(PAPERS_FILE) ? libraryPageFinder(JSON.parse(readFileSync(PAPERS_FILE, 'utf8')).papers || []) : () => ''
    for (const row of cs.rows || []) {
      const slug = row.radar ? '' : pageOf(row)
      if (slug) row.p = slug
    }
    writeFileSync(csFile, JSON.stringify(cs))
  }
  const worksFile = join(researchDir, 'scholar-works.json')
  const byScholar = new Map()
  for (const w of existsSync(worksFile) ? JSON.parse(readFileSync(worksFile, 'utf8')).works : []) {
    for (const id of w.p) {
      if (!byScholar.has(id)) byScholar.set(id, [])
      byScholar.get(id).push(w)
    }
  }
  for (const [id, works] of byScholar) writeFileSync(join(scholarsOut, `${id}.json`), JSON.stringify(works))
  // 按论文: each half's papers in one file, newest first (scholar_papers.mjs).
  const scholarsFile = join(researchDir, 'scholars.json')
  const papers = existsSync(worksFile) && existsSync(scholarsFile)
    ? scholarPapers(JSON.parse(readFileSync(worksFile, 'utf8')).works, JSON.parse(readFileSync(scholarsFile, 'utf8')).people)
    : null
  for (const half of ['finance', 'ai']) {
    const file = join(confOut, `scholar-papers-${half}.json`)
    if (papers) writeFileSync(file, JSON.stringify(papers[half]))
    else rmSync(file, { force: true })
  }
  console.log(`library: ${libraryPdfs('资料/卖方金工研报/').length} reports, ${libraryPdfs('论文/').length} papers -> ${written.join(', ')}`)
}
