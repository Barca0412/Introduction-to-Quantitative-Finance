import { defineConfig } from 'vitepress'
import { mkdirSync, writeFileSync, readdirSync, readFileSync, existsSync, createReadStream } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
// Resource pages are generated from data/registry/; the sidebar lists the same pages.
import { loadRegistry, publishedPages } from '../../scripts/site/registry.mjs'
import { parse as parseYaml } from 'yaml'
import { siteBase, siteOrigin, writeSeoFiles } from '../../scripts/site/seo.mjs'
import { methodNav } from '../../scripts/site/routes.mjs'
import { FALLBACK_CODE, LOCALES, ROOT_LOCALE, localeByCode, localizePath, localizeRelativePath, splitLocale } from './locales.mjs'
// Static paper pages (docs/<lang>/arxiv/paper/[id]/), one per paper the radar shows.
import { paperIndex, radarSnapshot, weekSummaries, feedXml, pageContents, archiveSummaries } from '../../scripts/site/paper_pages.mjs'
import { writeSnapshot } from '../../scripts/site/public_data.mjs'
import { publicDatasets, publicExtras, publicStudies } from '../../scripts/site/agent_data.mjs'
import { topicPageContents, topicSeo, writeTopicFiles } from '../../scripts/site/topic_pages.mjs'
// When each generated page last changed (sitemap <lastmod>), carried over between deployments.
import { libraryPageContents } from '../../scripts/site/library_pages.mjs'
import { PAGE_DATES_FILE, pageDates, pageDatesJson, readPageDates } from '../../scripts/site/page_dates.mjs'
import { archiveDescription, archiveTitle } from './theme/components/radar/archiveText.mjs'
import { paperSlugOfPath } from './theme/components/radar/paperLinks.mjs'
// Pages of the AI × finance papers that are not on the radar (docs/<lang>/paper/[id]/).
import { libraryIndex, librarySlugOfPath } from '../../scripts/site/paper_library.mjs'
import { journalIndex, journalPageContents, tex } from '../../scripts/site/journal_pages.mjs'
import { loadStudy, studyKey, studyView } from '../../scripts/site/arxiv_study.mjs'
import { journalSlugOfPath } from './theme/components/library/journalPaper.mjs'
import { writeAiCopies } from '../../scripts/site/ai_copies.mjs'
// Pages of the authors of the Chinese journals' papers (docs/<lang>/library/author/[id]/).
import { authorIndex, authorPageContents } from '../../scripts/site/author_pages.mjs'
import { authorIdOfPath, authorSitePath } from './theme/components/library/journalAuthor.mjs'
// What the radar is, with this build's numbers, for meta descriptions and structured data.
import { fivePoints, homeMeta, aboutMeta, faqEn, feedPath } from './theme/components/radar/radarFacts.mjs'
import { weekTitle, weekDescription } from './theme/components/radar/weekText.mjs'
// The news pages (docs/<lang>/news/), from data/news/site.json; on trial until NEWS_LIVE.
import { newsFeedXml, newsPageContents, newsRedirectPaths } from '../../scripts/site/news_pages.mjs'
import { newsFeedPath, newsIndexed, newsWeekDescription } from './theme/components/news/newsText.mjs'
import { weeklyDescription } from '../../scripts/site/weekly_digest.mjs'
// 会议、征稿与竞赛的 .ics 日历（每种语言一份），从 data/events/events.json 生成。
import { writeCalendars } from '../../scripts/site/events.mjs'
import { hostingFiles, isHosted, readerQuery } from '../../scripts/site/library_files.mjs'

const BASE = siteBase(process.env.SITE_BASE)
const ORIGIN = siteOrigin(process.env.SITE_URL)
const SITE = `${ORIGIN}/`
let stars: number | null = null
try { stars = JSON.parse(readFileSync(new URL('../../.site-build/github.json', import.meta.url), 'utf8')).stars ?? null } catch {}

const OG_IMAGE = `${SITE}og-cover.png`
const DOCS_DIR = join(dirname(new URL(import.meta.url).pathname), '..')

// Text in the config, per language (the theme's own text is in theme/i18n/messages/).
// A language added to locales.mjs needs an entry here too.
const TEXT: Record<string, Record<string, any>> = {
  zh: {
    siteName: 'AI+金融开放平台',
    // Names the site went by before (renamed 2026-12-12 and 2026-12-25): alternateName in the structured data,
    // so search engines and AI assistants that know the old name find the same site.
    formerNames: ['AI+金融与量化研究资源站', '量化研究入门与AI+金融资源站', '量化研究入门与AI+金融', '量化研究入门'],
    description: 'Agent 时代的金融数据基础设施。汇集全球 AI × 金融领域从学术前沿到业界动态的论文、研报、资讯、投融资与监管信息，论文与资讯每日更新。接入 Claude、ChatGPT，就能直接查论文、研报和资讯，每条附原文链接。',
    ogAlt: 'AI+金融开放平台：论文、研报、资讯、融资、监管与开源项目',
    org: '湖南大学金融科技协会 Quant Group',
    sections: { tutorials: '教程', wiki: '知识库', library: '资料库', arxiv: '论文雷达', resources: '研究方法', contact: '投稿与联系', about: '关于', changelog: '更新日志', careers: '求职' },
    all: '全部栏目', tutorials: '教程', methods: '研究方法', library: '资料库', radar: 'FinPaperRadar 论文雷达', aboutCite: '关于与引用',
    reports: '卖方投研报告', papers: '金融经济期刊与工作论文', overseas: '海外机构研究', conferences: '会议论文', scholars: '学者名录', opensource: '开源项目', overview: '总览', radarPapers: 'Papers', trends: 'Trends', radarAbout: 'About',
    credits: '致谢与来源',
    search: { button: '搜索', details: '显示详情', reset: '清除', back: '关闭', none: '没有找到相关结果', select: '选择', navigate: '切换', close: '关闭' },
    labels: { sidebarMenuLabel: '菜单', returnToTopLabel: '回到顶部', darkModeSwitchLabel: '外观', lightModeSwitchTitle: '切换到浅色模式', darkModeSwitchTitle: '切换到深色模式', langMenuLabel: '语言' },
    lastUpdated: '最后更新', prev: '上一页', next: '下一页', outline: '目录',
    notFound: { title: '页面不存在', quote: '这个地址没有对应的页面，可能已经改名或删除。', linkText: '回到首页', linkLabel: '回到首页' }
  },
  en: {
    siteName: 'AI + Finance Open Platform',
    // The English names until 2026-12-25 and until 2026-12-19; the second is still the name of the GitHub repository: alternateName
    // in the structured data, as for the Chinese former names above.
    formerNames: ['AI + Finance & Quant Research Resources', 'Introduction to Quantitative Finance'],
    description: 'The financial data infrastructure for the agent era: global AI × finance papers, reports, news, deals and regulation, open to Claude and ChatGPT.',
    ogAlt: 'AI + Finance Open Platform: papers, research reports, news, deals, regulation and open-source projects',
    org: 'Hunan University FinTech Association, Quant Group',
    sections: { tutorials: 'Tutorials', wiki: 'Knowledge base', library: 'Library', arxiv: 'Paper Radar', resources: 'Research methods', contact: 'Contribute and contact', about: 'About', changelog: 'Changelog', careers: 'Careers' },
    all: 'All sections', tutorials: 'Tutorials', methods: 'Research methods', library: 'Library', radar: 'FinPaperRadar', aboutCite: 'About & citation',
    reports: 'Chinese broker reports', papers: 'Finance & economics journals', overseas: 'International research', conferences: 'Conference papers', scholars: 'Scholar directory', opensource: 'Open-source projects', overview: 'Overview', radarPapers: 'Papers', trends: 'Trends', radarAbout: 'About',
    credits: 'Credits & sources',
    search: { button: 'Search', details: 'Show details', reset: 'Clear', back: 'Close', none: 'No results for', select: 'to select', navigate: 'to navigate', close: 'to close' },
    labels: { sidebarMenuLabel: 'Menu', returnToTopLabel: 'Back to top', darkModeSwitchLabel: 'Appearance', lightModeSwitchTitle: 'Switch to light mode', darkModeSwitchTitle: 'Switch to dark mode', langMenuLabel: 'Language' },
    lastUpdated: 'Last updated', prev: 'Previous', next: 'Next', outline: 'On this page',
    notFound: { title: 'Page not found', quote: 'There is no page at this address. It may have been moved or removed.', linkText: 'Go to the home page', linkLabel: 'Go to the home page' }
  }
}
const text = (code: string) => TEXT[code] || TEXT.en
const REPOSITORY = 'https://github.com/Barca0412/Introduction-to-Quantitative-Finance'
const HF_DATASET_REPO = (process.env.HF_DATASET_REPO || '').trim()
const HF_DATASET_URL = HF_DATASET_REPO ? `https://huggingface.co/datasets/${HF_DATASET_REPO}` : ''
// The radar's current numbers (null without site data).
const SNAPSHOT = radarSnapshot()
const FACTS = SNAPSHOT ? { total: SNAPSHOT.total, core: SNAPSHOT.core, english: SNAPSHOT.english, latest: SNAPSHOT.latest, origin: ORIGIN, hf: HF_DATASET_REPO } : null
// x-default (hreflang): the language a visitor from a country no language lists gets
// (FALLBACK_CODE), or the root language when the page has no version in it.
const X_DEFAULT_CODE = (versions: { code: string }[]) =>
  versions.some((l) => l.code === FALLBACK_CODE) ? FALLBACK_CODE : ROOT_LOCALE.code
// Site paths (inside a language) kept out of the sitemap.
const SITEMAP_SKIP = [/^\/(?:subscribe|account)\//, /^\/arxiv\/(author|institution|read)$/, /^\/weekly(\/|$)/, /^\/library\/(read|code|reports|session)$/]
// The PDF reader (/library/read?f=…), the code page (/library/code?d=…) and a conference session
// (/library/session?m=…&s=…) show one item picked
// by the address; /library/reports only sends readers on to /library/: noindex, out of the sitemap.
const isReaderPage = (inside: string) => /^\/?(library\/(read|code|reports|session)|arxiv\/read)$/.test(String(inside))
// The condensed weekly digest (/weekly/, Chinese only): the full issue at /news/<week>/ is the
// page for search, so the digest is noindex and left out of the sitemap (SITEMAP_SKIP).
const isWeeklyPage = (inside: string) => /^\/?weekly(\/|$)/.test(String(inside))

// slug -> { id, date, languages } of every static paper page. Pages are built in every
// language, but one without its own summary yet (an English page before tldr_en is written)
// is not offered to search engines: noindex, left out of the sitemap and of hreflang.
const PAPERS = paperIndex()
const paperPageOf = (inside: string) => {
  const slug = paperSlugOfPath(inside)
  return slug && PAPERS.has(slug) ? { slug, ...PAPERS.get(slug)! } : null
}
const paperIndexedIn = (code: string, inside: string) => Boolean(paperPageOf(inside)?.languages.includes(code))
// Its share image, when scripts/site/paper_images.mjs has drawn one (both languages share it).
const paperImageOf = (inside: string) => {
  const slug = paperPageOf(inside)?.slug
  return slug && existsSync(join(DOCS_DIR, 'public/og/paper', `${slug}.png`)) ? `${SITE}og/paper/${slug}.png` : ''
}
// The same rule for the pages of papers not on the radar: a language without a summary is noindex.
const LIBRARY_PAPERS = libraryIndex()
const libraryPageOf = (inside: string) => {
  const slug = librarySlugOfPath(inside)
  return slug && LIBRARY_PAPERS.has(slug) ? { slug, ...LIBRARY_PAPERS.get(slug)! } : null
}
const libraryIndexedIn = (code: string, inside: string) => Boolean(libraryPageOf(inside)?.languages.includes(code))
// And for the pages of journal papers (/library/paper/<slug>/, scripts/site/journal_pages.mjs).
const JOURNAL_PAPERS = journalIndex()
const journalPageOf = (inside: string) => {
  const slug = journalSlugOfPath(inside)
  return slug && JOURNAL_PAPERS.has(slug) ? { slug, ...JOURNAL_PAPERS.get(slug)! } : null
}
const journalIndexedIn = (code: string, inside: string) => Boolean(journalPageOf(inside)?.languages.includes(code))
// An author's page: one per author with enough papers (data/journals/authors.json), in every language.
const JOURNAL_AUTHORS = authorIndex()
const authorPageOf = (inside: string) => {
  const id = authorIdOfPath(inside)
  return id && JOURNAL_AUTHORS.has(id) ? { id, ...JOURNAL_AUTHORS.get(id)! } : null
}
const authorIndexedIn = (code: string, inside: string) => Boolean(authorPageOf(inside)?.languages.includes(code))
// Generated pages (paper pages, weekly digests, news, library): site path -> { h: fingerprint, d: last change }.
// The previous deployment's /page-dates.json comes in as PAGE_DATES_PREVIOUS (deploy-site.yml);
// SITE_BUILT_AT is one time for both site builds (build_dual.mjs).
const BUILT_AT = process.env.SITE_BUILT_AT || new Date().toISOString()
const LOCALE_CODES = LOCALES.map((l) => l.code)
const PAGE_DATES = pageDates(new Map([...pageContents(LOCALE_CODES), ...newsPageContents(LOCALE_CODES), ...libraryPageContents(LOCALE_CODES), ...journalPageContents(LOCALE_CODES), ...authorPageContents(LOCALE_CODES), ...topicPageContents(LOCALE_CODES)]), readPageDates(process.env.PAGE_DATES_PREVIOUS), BUILT_AT)
// Weekly digests (English only, docs/en/arxiv/weekly/[week]/): id -> summary. A week whose
// core papers have no English summary yet is built but noindex and left out of the sitemap.
const WEEKS = new Map(weekSummaries().map((w) => [w.id, w]))
// Papers by month (docs/<lang>/arxiv/archive/[month]/), in every language.
const ARCHIVE_MONTHS = new Set(archiveSummaries().map((m) => m.id))
const isArchiveMonth = (inside: string) => ARCHIVE_MONTHS.has(String(inside).match(/^\/?arxiv\/archive\/([^/]+)\/$/)?.[1] || '')
// News pages (/news/, /news/<week>/) inside a language: indexed only after the trial run.
const isNewsPage = (inside: string) => /^\/?news(\/|$)/.test(String(inside))
// Story ids merged into another story (scripts/news/site_data.py): their pages forward to it,
// carry its canonical address, are noindex and stay out of the sitemap. Site path -> story path.
const NEWS_REDIRECTS = new Set([...newsRedirectPaths(LOCALE_CODES).keys()].map((p) => p.replace(/\/$/, '')))
const weekOf = (inside: string) => WEEKS.get(String(inside).match(/^\/?arxiv\/weekly\/([^/]+)\/?(?:index(?:\.md)?)?$/)?.[1] || '') || null

// docs/wiki/factors/index.md -> 'wiki/factors/', docs/about.md -> 'about' (cleanUrls form)
const pagePath = (relativePath: string) =>
  relativePath.replace(/(^|\/)index\.md$/, '$1').replace(/\.md$/, '')

// Breadcrumb labels for the top-level sections.
// Lectures for the /tutorials/ sidebar, read from each lecture's frontmatter
// (same rule as tutorials.data.js: a `tutorial:` block and not draft).
const TUTORIALS_DIR = join(dirname(new URL(import.meta.url).pathname), '..', 'tutorials')
const LECTURES = (existsSync(TUTORIALS_DIR) ? readdirSync(TUTORIALS_DIR) : [])
  .filter((name) => existsSync(join(TUTORIALS_DIR, name, 'index.md')))
  .map((name) => {
    const fm = readFileSync(join(TUTORIALS_DIR, name, 'index.md'), 'utf8').match(/^---\n([\s\S]*?)\n---/)
    const data = fm ? parseYaml(fm[1]) ?? {} : {}
    return { name, title: data.title ?? name, t: data.tutorial }
  })
  .filter((l) => l.t && !l.t.draft)
  .sort((a, b) => (a.t.order ?? 999) - (b.t.order ?? 999) || a.name.localeCompare(b.name))

// Resource pages with at least one reviewed entry (same rule as gen_resources.mjs).
const REGISTRY = loadRegistry()
const RESOURCE_PAGES = publishedPages(REGISTRY)

// Pages of each language, as site paths inside that language ('/arxiv/', '/about'),
// for the header's language switch and for hreflang links (only pages that exist).
function listPages(dir: string, rel = ''): string[] {
  if (!existsSync(dir)) return []
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const relPath = rel ? `${rel}/${entry.name}` : entry.name
    if (entry.isDirectory()) {
      // [id] folders are page templates (dynamic routes), not pages.
      if (entry.name.includes('[')) continue
      if (entry.name.startsWith('.') || ['public', 'wiki', 'code', 'data', 'node_modules'].includes(entry.name)) continue
      if (!rel && LOCALES.some((l) => l.prefix && l.prefix === entry.name)) continue
      out.push(...listPages(join(dir, entry.name), relPath))
    } else if (entry.name.endsWith('.md')) {
      out.push(`/${pagePath(relPath)}`)
    }
  }
  return out
}
const LOCALE_PAGES: Record<string, string[]> = Object.fromEntries(
  LOCALES.map((l) => [l.code, listPages(l.prefix ? join(DOCS_DIR, l.prefix) : DOCS_DIR)])
)
const hasPage = (code: string, inside: string) =>
  paperIndexedIn(code, inside) || libraryIndexedIn(code, inside) || journalIndexedIn(code, inside) || authorIndexedIn(code, inside) || isArchiveMonth(inside) || (LOCALE_PAGES[code] || []).includes(inside.startsWith('/') ? inside : `/${inside}`)

/** Sidebar for one language; links are inside that language's folder. */
function sidebarFor(code: string) {
  const prefix = LOCALES.find((l) => l.code === code)?.prefix || ''
  const L = (path: string) => (prefix ? `/${prefix}${path}` : path)
  const x = text(code)
  const quickNav = {
    text: x.all,
    items: [
      { text: x.tutorials, link: L('/tutorials/') },
      { text: x.methods, link: L('/resources/method-framework') },
      { text: x.library, link: L('/library/') },
      { text: x.radar, link: L('/arxiv/') },
      { text: x.aboutCite, link: L('/about') }
    ]
  }
  // The library (资料库) and its parts; the open-source list joined it on 2026-12-18 (was /resources/).
  const library = {
    text: x.library,
    link: L('/library/'),
    collapsed: false,
    items: [
      { text: x.reports, link: L('/library/') },
      { text: x.overseas, link: L('/library/overseas') },
      { text: x.papers, link: L('/library/papers') },
      { text: x.conferences, link: L('/library/conferences') },
      { text: x.scholars, link: L('/library/scholars') },
      { text: x.opensource, link: L('/library/opensource') }
    ]
  }
  return {
    [L('/tutorials/')]: [
      {
        text: x.tutorials,
        link: L('/tutorials/'),
        collapsed: false,
        // Lectures exist in a language only once translated; until then link to the Chinese one.
        items: LECTURES.map((l) => ({
          text: (code !== 'zh' && l.t?.[`title_${code}`]) || l.title,
          link: hasPage(code, `/tutorials/${l.name}/`) ? L(`/tutorials/${l.name}/`) : `/tutorials/${l.name}/`
        }))
      },
      quickNav
    ],
    [L('/library/')]: [library, quickNav],
    [L('/arxiv/')]: [
      {
        text: 'FinPaperRadar',
        link: L('/arxiv/'),
        collapsed: false,
        items: [
          { text: x.overview, link: L('/arxiv/') },
          { text: x.radarPapers, link: L('/arxiv/papers') },
          { text: x.trends, link: L('/arxiv/trends') },
          { text: x.radarAbout, link: L('/arxiv/about') }
        ]
      },
      quickNav
    ],
    // /resources/ now holds the research-method notes (and any registry pages); /resources/ itself
    // redirects to /library/opensource (scripts/site/routes.mjs).
    [L('/resources/')]: [
      { text: x.methods, collapsed: false, items: methodNav(code, prefix) },
      {
        ...library,
        items: [
          ...library.items,
          ...RESOURCE_PAGES.map((p) => ({ text: p.title, link: L(`/resources/${p.key}`) })),
          ...(RESOURCE_PAGES.length && REGISTRY.options.credits_page ? [{ text: x.credits, link: L('/resources/credits') }] : [])
        ]
      }
    ],
    [L('/about')]: [quickNav]
  }
}

/** The language-specific part of themeConfig. */
function themeFor(code: string) {
  const x = text(code)
  return {
    sidebar: sidebarFor(code),
    ...x.labels,
    lastUpdated: { text: x.lastUpdated, formatOptions: { dateStyle: 'medium' } },
    docFooter: { prev: x.prev, next: x.next },
    // The 404 page is one file for every address; this text follows the address's language.
    notFound: { code: '404', ...x.notFound },
    outline: { level: [2, 3], label: x.outline }
  }
}
const searchTranslations = (code: string) => {
  const s = text(code).search
  return {
    button: { buttonText: s.button, buttonAriaLabel: s.button },
    modal: {
      displayDetails: s.details,
      resetButtonTitle: s.reset,
      backButtonTitle: s.back,
      noResultsText: s.none,
      footer: { selectText: s.select, navigateText: s.navigate, closeText: s.close }
    }
  }
}

// Search-console verification tokens come from repository variables at build time;
// unset means no tag. They are public by design (they end up in the HTML).
const siteVerification = [
  ['google-site-verification', process.env.GOOGLE_SITE_VERIFICATION],
  ['msvalidate.01', process.env.BING_SITE_VERIFICATION],
  ['baidu-site-verification', process.env.BAIDU_SITE_VERIFICATION]
]
  .filter(([, content]) => content && content.trim())
  .map(([name, content]) => ['meta', { name, content: (content as string).trim() }] as [string, Record<string, string>])

// Self-hosted Umami (https://analysis.hfthnu.com). Each deployment target gets its own
// website ID from build_dual.mjs; no ID (local dev, forks) means no tracker at all.
const UMAMI_WEBSITE_ID = (process.env.UMAMI_WEBSITE_ID || '').trim()
const UMAMI_SCRIPT_URL = (process.env.UMAMI_SCRIPT_URL || 'https://analysis.hfthnu.com/hft.js').trim()
const UMAMI_DOMAINS = (process.env.UMAMI_DOMAINS || '').trim()
const umamiTracker: [string, Record<string, string>][] = UMAMI_WEBSITE_ID
  ? [['script', {
      defer: '',
      src: UMAMI_SCRIPT_URL,
      'data-website-id': UMAMI_WEBSITE_ID,
      ...(UMAMI_DOMAINS ? { 'data-domains': UMAMI_DOMAINS } : {})
    }]]
  : []

// 主站打开真实登录（VITE_ACCOUNT=live）时才有登录墙：结构化标记写明哪几块要登录，并给 AI 访问者做截断版。
const LOGIN_WALL = process.env.VITE_ACCOUNT === 'live'
// Google 的「订阅和付费内容」标记：本站内容免费，但这几块要登录才能看。Google 规定登录墙也用这套标记，
// 字段名叫 isAccessibleForFree，在它的用法里 false 指「不登录看不到」，不是「要付费」；要登录的块按类名列出（只能用 .类名）。
const lockedParts = (...selectors: string[]) => LOGIN_WALL ? {
  isAccessibleForFree: false,
  hasPart: selectors.map((cssSelector) => ({ '@type': 'WebPageElement', isAccessibleForFree: false, cssSelector })),
} : {}

export default defineConfig({
  vite: {
    plugins: [{
      // Local design review only. Keep this page outside the production site.
      name: 'iqf-login-review',
      apply: 'serve',
      configureServer(server) {
        // Read only the two local study snapshots, never a path supplied by the browser.
        let studies: ReturnType<typeof loadStudy> | undefined
        server.middlewares.use(`${BASE}__preview/study`, (req, res, next) => {
          if (req.method !== 'GET' || !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host || '')) return next()
          const query = new URL(req.url || '/', 'http://localhost').searchParams
          const id = query.get('id') || ''
          const language = query.get('language') === 'en' ? 'en' : 'zh'
          studies ??= loadStudy(['study.json', 'study_doi.json'].map(name => resolve(DOCS_DIR, '../.site-build/local-study', name)))
          const entry = studies.get(id) || studies.get(studyKey(id))
          res.setHeader('Content-Type', 'application/json; charset=utf-8')
          res.setHeader('Cache-Control', 'no-store')
          res.end(JSON.stringify(studyView(entry, language, tex)))
        })
        server.middlewares.use(`${BASE}login-preview.html`, (req, res, next) => {
          if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host || '')) return next()
          res.setHeader('Content-Type', 'text/html; charset=utf-8')
          res.setHeader('Cache-Control', 'no-store')
          res.end(readFileSync(resolve(DOCS_DIR, '../scripts/site/login-preview.html')))
        })
      },
    }, {
      // 登录墙样稿，只在本机预览用：PDF 第一页的图（/pdf-covers/…）从 .site-build/pdf-covers 读，
      // 先跑 node scripts/site/pdf_covers.mjs --files . --out .site-build/pdf-covers。没有图时回 404，阅读页就照旧加载 PDF。
      name: 'iqf-dev-pdf-covers',
      configureServer(server) {
        const root = resolve(DOCS_DIR, '..', '.site-build/pdf-covers')
        server.middlewares.use(`${BASE}pdf-covers/`, (req, res) => {
          let rel = ''
          try { rel = decodeURIComponent((req.url || '').split('?')[0]).replace(/^\/+/, '') } catch { rel = '' }
          const file = resolve(root, rel)
          if (!rel || !file.startsWith(root + sep) || !/\.jpg$/i.test(file) || !existsSync(file)) { res.statusCode = 404; res.end(); return }
          res.setHeader('Content-Type', 'image/jpeg')
          res.setHeader('Cache-Control', 'no-cache')
          createReadStream(file).pipe(res)
        })
      },
    }, {
      // 本机试真实登录（VITE_ACCOUNT=live）时，没登录读的代码预览：从线上取这个文件，交给 file_previews.py 截出预览，
      // 和服务器上生成的一样。服务器上是静态文件（/code-previews/，见 scripts/site/account/README.md）。
      name: 'iqf-dev-code-previews',
      configureServer(server) {
        server.middlewares.use(`${BASE}code-previews/`, async (req, res) => {
          let rel = ''
          try { rel = decodeURIComponent((req.url || '').split('?')[0]).replace(/^\/+/, '') } catch { rel = '' }
          if (!/^资料\/研报复现代码\/.+\.(ipynb|py|ya?ml|json)\.json$/i.test(rel) || rel.split('/').some((x) => x === '..')) { res.statusCode = 404; res.end(); return }
          const name = rel.slice(0, -'.json'.length)
          try {
            const live = await fetch('https://quant.hfthnu.com/files/' + name.split('/').map(encodeURIComponent).join('/'))
            if (!live.ok) { res.statusCode = live.status; res.end(); return }
            const text = await live.text()
            const { spawnSync } = await import('node:child_process')
            const out = spawnSync('python3', [resolve(DOCS_DIR, '../scripts/site/account/file_previews.py'), '--stdin', name], { input: text, maxBuffer: 64 << 20 })
            if (out.status !== 0) { res.statusCode = 500; res.end(); return }
            res.setHeader('Content-Type', 'application/json; charset=utf-8')
            res.setHeader('Cache-Control', 'no-store')
            res.end(out.stdout)
          } catch { res.statusCode = 502; res.end() }
        })
      },
    }, {
      // 本机试真实登录时，替服务器上的 nginx 做一件事：先问账号服务这个 Cookie 是谁，
      // 再带着 X-Account-Id / X-Account-Email 转给本机的订阅服务（IQF_SUBSCRIBE_PORT，默认 8731）。
      name: 'iqf-dev-weekly-account',
      configureServer(server) {
        server.middlewares.use(`${BASE}api/subscribe/account`, async (req, res) => {
          const send = (status, body) => { res.statusCode = status; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(body)) }
          try {
            const me = await fetch('http://127.0.0.1:' + (process.env.IQF_ACCOUNT_PORT || '8734') + '/account/api/me', { headers: { cookie: req.headers.cookie || '' } }).then((r) => r.json())
            if (!me.user?.id || !me.user.email) return send(401, { ok: false, error: 'signed-out' })
            const chunks = []
            for await (const chunk of req) chunks.push(chunk)
            const answer = await fetch('http://127.0.0.1:' + (process.env.IQF_SUBSCRIBE_PORT || '8731') + '/api/subscribe/account', {
              method: req.method, body: req.method === 'POST' ? Buffer.concat(chunks) : undefined,
              headers: { 'Content-Type': req.headers['content-type'] || '', 'X-Account-Id': me.user.id, 'X-Account-Email': me.user.email },
            })
            res.statusCode = answer.status
            res.setHeader('Content-Type', 'application/json')
            res.end(await answer.text())
          } catch { send(502, { ok: false }) }
        })
      },
    }, {
      // Local preview only: the server's /api/geo (scripts/site/geo/) does not exist here.
      // Start the preview with IQF_DEV_COUNTRY=US (or CN, or - for "unknown") to try the
      // first-visit language; without it the lookup fails and nothing switches.
      name: 'iqf-dev-geo',
      configureServer(server) {
        server.middlewares.use(`${BASE}api/geo`, (req, res) => {
          const country = process.env.IQF_DEV_COUNTRY
          if (!country) { res.statusCode = 404; res.end(); return }
          res.setHeader('Content-Type', 'application/json')
          res.setHeader('Cache-Control', 'no-store')
          res.end(JSON.stringify({ country: country === '-' ? '' : country }))
        })
      },
    }],
    // Local preview only (npm run docs:dev): the home page's visitor counts come from the
    // live site, which does not allow localhost to read them directly. The build ignores this.
    // agent/skill-preview.mjs 只在本机预览里用（SkillLab.vue 的 import.meta.env.DEV 分支），它依赖的 MCP SDK 装在 agent/ 下面，
    // 发布流程不装那一份。构建时不去解析它，否则「找不到模块」会让整个构建失败（12-29 #183 合并后的第一次部署）。
    build: { rollupOptions: { external: [/^@modelcontextprotocol\/sdk\//] } },
    server: {
      proxy: {
        [`${BASE}site-stats.json`]: { target: 'https://quant.hfthnu.com', changeOrigin: true, rewrite: () => '/site-stats.json' },
        // The PDFs and reproduction code (/files/) live on the server only: start the preview with
        // SITE_FILES=1 to read them from the live site.
        [`${BASE}files/`]: { target: 'https://quant.hfthnu.com', changeOrigin: true, rewrite: (p) => p.slice(BASE.length - 1) },
        // 本机试真实登录（VITE_ACCOUNT=live）：账号服务 agent/account.mjs 在 8734（见 scripts/site/account/README.md「本机试」）
        [`${BASE}account/api`]: { target: 'http://127.0.0.1:' + (process.env.IQF_ACCOUNT_PORT || '8734'), rewrite: (p) => p.slice(BASE.length - 1) },
      },
    },
    define: {
      __SITE_GITHUB_STARS__: JSON.stringify(stars),
      // Pages of each language, for the header's language switch (LangSwitch.vue).
      __LOCALE_PAGES__: JSON.stringify(LOCALE_PAGES),
      // Full-dataset location for the FinPaperRadar pages, read at build time.
      // Empty (the default) hides the Hugging Face link.
      __HF_DATASET_REPO__: JSON.stringify(HF_DATASET_REPO),
      // ICP / public-security filing numbers in the footer: only the main-site build (build_dual.mjs).
      __SITE_FILING__: JSON.stringify(process.env.SITE_FILING === 'cn'),
      // When this build was made, for the countdown of what is not open yet (theme/components/auth/skillsSoon.mjs).
      __SITE_BUILT_AT__: JSON.stringify(BUILT_AT),
      __RADAR_RELEASE_URL__: JSON.stringify(
        `https://github.com/${process.env.GITHUB_REPOSITORY || 'Barca0412/Introduction-to-Quantitative-Finance'}/releases/tag/${process.env.RADAR_RELEASE_TAG || 'radar-data'}`
      ),
    },
  },
  title: TEXT.zh.siteName,
  titleTemplate: `:title | ${TEXT.zh.siteName}`,
  description: TEXT.zh.description,
  // Chinese at the root, other languages under /<prefix>/ (locales.mjs).
  locales: Object.fromEntries(LOCALES.map((l) => [l.prefix ? l.prefix : 'root', {
    label: l.label,
    lang: l.lang,
    dir: l.dir,
    ...(l.prefix ? { link: `/${l.prefix}/` } : {}),
    title: text(l.code).siteName,
    titleTemplate: `:title | ${text(l.code).siteName}`,
    description: text(l.code).description,
    themeConfig: themeFor(l.code)
  }])),
  // LaTeX in markdown ($…$ and $$…$$), rendered at build time by markdown-it-mathjax3.
  markdown: {
    math: true,
    headers: { level: [2, 3] },
    config(md) {
      // Links to library PDFs on GitHub (the papers index, lectures) open the reader page on the
      // server build, which serves the PDFs itself; see scripts/site/library_files.mjs.
      const blobPrefix = `https://github.com/${process.env.GITHUB_REPOSITORY || 'Barca0412/Introduction-to-Quantitative-Finance'}/blob/${process.env.LIBRARY_BRANCH || 'main'}/`
      const renderLinkOpen = md.renderer.rules.link_open
      md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
        const href = tokens[idx].attrGet('href') || ''
        // GitHub pages of committed PDFs, and the main site's reader for PDFs kept outside Git.
        const readerPrefix = `${ORIGIN}/library/read?f=`
        const prefix = href.startsWith(blobPrefix) ? blobPrefix : href.startsWith(readerPrefix) ? readerPrefix : ''
        if (prefix) {
          let path = ''
          try { path = decodeURIComponent(href.slice(prefix.length).split('#')[0]) } catch { path = '' }
          const local = path && hostingFiles() && isHosted(path)
            ? `${BASE}${localizePath('/library/read', splitLocale(`/${env.relativePath || ''}`).locale.code).slice(1)}${readerQuery(path)}`
            : href
          if (local !== href) {
            tokens[idx].attrSet('href', local)
            tokens[idx].attrSet('target', '_blank')
            tokens[idx].attrSet('rel', 'noopener')
          }
        }
        return renderLinkOpen ? renderLinkOpen(tokens, idx, options, env, self) : self.renderToken(tokens, idx, options)
      }
      const renderText = md.renderer.rules.text
      md.renderer.rules.text = (tokens, idx, options, env, self) => {
        const text = renderText ? renderText(tokens, idx, options, env, self) : md.utils.escapeHtml(tokens[idx].content)
        if (!String(env.path || env.relativePath || '').includes('tutorials/')) return text
        return text.replace(/\*\*([^*]+?)\*\*/g, '<strong>$1</strong>').replace(/\*\*/g, '')
      }
    }
  },
  // URLs without .html; canonical, og:url and the sitemap all use this form.
  cleanUrls: true,
  // The table of every page's script (about 1,000 entries with the paper pages) goes into
  // one cached file instead of being repeated in each page's HTML.
  metaChunk: true,
  // Per-page "last updated" from git history; also feeds <lastmod> in the sitemap.
  // CI checks out full history (fetch-depth: 0) so these are real edit dates.
  lastUpdated: true,
  lang: 'zh-CN',
  ignoreDeadLinks: true,
  base: BASE,
  // Lecture code/ and data/ folders hold notebooks and sample data, not pages.
  srcExclude: ['public/**', 'tutorials/*/code/**', 'tutorials/*/data/**', 'wiki/**', ...LOCALES.filter((l) => l.prefix).flatMap((l) => [`${l.prefix}/tutorials/*/code/**`, `${l.prefix}/tutorials/*/data/**`])],

  // Old URL -> new URL. Both 'old.html' and 'old/index.html' are written so the
  // redirect also works once cleanUrls is turned on.
  buildEnd({ outDir }) {
    // Reuse the exact records that have public pages, including archived months.
    // With them, the full-text breakdowns of radar papers, which get_paper returns one paper at a time.
    const datasets = publicDatasets(BUILT_AT, ORIGIN)
    writeSnapshot(join(outDir, 'data/v1'), datasets, publicExtras(), publicStudies(datasets.papers))
    // Each direction and question page again as Markdown and JSON, next to the page.
    writeTopicFiles(outDir, LOCALE_CODES, ORIGIN)
    writeSeoFiles(outDir, BASE, ORIGIN, { facts: FACTS })
    if (PAGE_DATES.size) writeFileSync(join(outDir, PAGE_DATES_FILE), pageDatesJson(PAGE_DATES, BUILT_AT))
    // RSS of the newest papers, one per language (links to the main site's paper pages).
    for (const l of LOCALES) {
      const feed = feedXml(l.code, ORIGIN)
      if (!feed) continue
      const file = join(outDir, feedPath(l.code))
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, feed)
    }
    // RSS of the newest news stories, one per language. Always written, with no items when there
    // is no news data yet: the news pages link to it (and check_links.py fails on a missing file).
    for (const l of LOCALES) {
      const feed = newsFeedXml(l.code, ORIGIN)
      const file = join(outDir, newsFeedPath(l.code))
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, feed)
    }
    // 会议、征稿与竞赛的日历订阅文件（/events/calendar.ics、/en/events/calendar.ics），只含官方已公布的日期。
    writeCalendars(outDir, LOCALE_CODES)
    // 打开真实登录的构建：给 AI 访问者的截断版，放在 __ai/ 下，nginx 按 User-Agent 送（scripts/site/ai_copies.mjs）
    if (LOGIN_WALL) console.log(`[ai copies] ${writeAiCopies(outDir, { localePrefixes: LOCALES.map((l) => l.prefix).filter(Boolean) })} pages`)
  },
  sitemap: {
    hostname: ORIGIN,
    // Each page lists its versions in every language that has it (hreflang).
    // Left out: pages marked noindex (subscription receipts) and the author/institution
    // templates, which only show something with ?id= and canonicalize to the bare page.
    transformItems: (items) => items.filter((item) => {
      const { locale, rest } = splitLocale(`/${item.url.replace(/^\//, '')}`)
      if (paperPageOf(rest) && !paperIndexedIn(locale.code, rest)) return false
      if (libraryPageOf(rest) && !libraryIndexedIn(locale.code, rest)) return false
      if (journalPageOf(rest) && !journalIndexedIn(locale.code, rest)) return false
      if (weekOf(rest) && !weekOf(rest)!.indexable) return false
      if (isNewsPage(rest) && !newsIndexed(locale.code)) return false
      if (NEWS_REDIRECTS.has(`/${item.url.replace(/^\//, '')}`.replace(/(\.html)?\/?$/, ''))) return false
      return !SITEMAP_SKIP.some((re) => re.test(rest))
    }).map((item) => {
      const url = item.url.replace(/^\//, '')
      const { rest } = splitLocale(`/${url}`)
      const versions = isNewsPage(rest) ? LOCALES.filter((l) => newsIndexed(l.code)) : LOCALES.filter((l) => hasPage(l.code, rest))
      const inLang = (code: string) => { const l = localeByCode(code); return `${l.prefix ? `${l.prefix}/` : ''}${rest.replace(/^\//, '')}` }
      // Generated pages (paper pages, weekly digests, news, library) have no usable git history:
      // their date is when their content last changed (PAGE_DATES); Markdown pages keep their git date.
      const generated = PAGE_DATES.get(`/${url}`)
      return {
        ...item,
        url,
        ...(generated ? { lastmod: generated.d } : {}),
        // Replace VitePress' own alternates: it pairs every built language, including a
        // paper page that is noindex for now; one indexable version means no hreflang at all.
        links: versions.length > 1 ? [
          ...versions.map((l) => ({ lang: l.lang, url: inLang(l.code) })),
          { lang: 'x-default', url: inLang(X_DEFAULT_CODE(versions)) }
        ] : undefined
      }
    })
  },
  // Search titles and descriptions, separate from what the page shows:
  //   seoTitle    the whole <title> (no site-name suffix); `title` stays the page's heading
  //   description the search-result summary (aim for 155 characters or fewer)
  //   lead        the intro shown under the heading (falls back to description)
  // Paper pages: title and description come from the paper (scripts/site/paper_pages.mjs).
  transformPageData(pageData) {
    const seoTitle = pageData.frontmatter.seoTitle
    if (seoTitle) {
      pageData.title = String(seoTitle)
      pageData.titleTemplate = false
    }
    // The English home and radar-about pages: the five points, with this build's numbers.
    if (FACTS && pageData.relativePath === 'en/index.md') pageData.description = homeMeta(FACTS)
    if (FACTS && pageData.relativePath === 'en/arxiv/about.md') pageData.description = aboutMeta(FACTS)
    // One news story (/news/item/<id>/): the title is our summary, cut where a search result cuts it.
    const story = pageData.params?.newsItem
    if (story) {
      const code = splitLocale(pageData.relativePath).locale.code
      const max = code === 'zh' ? 40 : 90
      const short = story.text.length > max ? `${story.text.slice(0, max - 1).trimEnd()}…` : story.text.replace(/[。.]$/, '')
      pageData.title = code === 'zh' ? `${short} | AI × 金融资讯` : `${short} | AI in Finance News`
      pageData.description = pageData.params!.description
      pageData.titleTemplate = false
      return
    }
    // One regulatory document (/regulation/<id>/): its title, then the section name.
    const regDoc = pageData.params?.regDoc
    if (regDoc) {
      const code = splitLocale(pageData.relativePath).locale.code
      pageData.title = code === 'zh' ? `${regDoc.title} | 金融业 AI 监管原文` : `${regDoc.title} | AI in Finance Regulation`
      pageData.description = pageData.params!.description
      pageData.titleTemplate = false
      return
    }
    if (pageData.params?.newsRedirect) {
      const code = splitLocale(pageData.relativePath).locale.code
      pageData.title = code === 'zh' ? 'AI × 金融资讯' : 'AI in Finance News'
      pageData.titleTemplate = false
      return
    }
    const issue = pageData.params?.news
    if (issue) {
      const code = splitLocale(pageData.relativePath).locale.code
      pageData.title = issue.title
      pageData.description = newsWeekDescription(code, issue)
      pageData.titleTemplate = false
      return
    }
    const weekly = pageData.params?.weekly
    if (weekly) {
      pageData.title = weekly.title
      pageData.description = weeklyDescription(weekly)
      pageData.titleTemplate = false
      return
    }
    const digest = pageData.params?.digest
    if (digest) {
      pageData.title = weekTitle(digest)
      pageData.description = weekDescription(digest)
      pageData.titleTemplate = false
      return
    }
    const archive = pageData.params?.archive
    if (archive) {
      const code = splitLocale(pageData.relativePath).locale.code
      pageData.title = archiveTitle(code, archive)
      pageData.description = archiveDescription(code, archive)
      return
    }
    const topic = pageData.params?.topic
    if (topic) {
      const code = splitLocale(pageData.relativePath).locale.code
      const seo = topicSeo(code, topic)
      pageData.title = seo.title
      pageData.description = seo.description
      if (!seo.suffix) pageData.titleTemplate = false
      return
    }
    const libraryPaper = pageData.params?.libraryPaper
    if (libraryPaper) {
      pageData.title = libraryPaper.title
      pageData.description = pageData.params!.description
      return
    }
    const journalPaper = pageData.params?.journalPaper
    if (journalPaper) {
      pageData.title = journalPaper.title
      pageData.description = pageData.params!.description
      return
    }
    if (pageData.params?.journalAuthor) {
      pageData.title = pageData.params.title
      pageData.description = pageData.params.description
      return
    }
    const paper = pageData.params?.paper
    if (!paper) return
    pageData.title = paper.title
    pageData.description = pageData.params!.description
  },
  // One 404.html serves every language (the server has a single error page): name it in both.
  transformHtml(code, id, { pageData }) {
    if (pageData.isNotFound) return code.replace(/<title>[^<]*<\/title>/, '<title>404 · Page not found · 页面不存在</title>')
  },
  transformHead: ({ pageData, title, description }) => {
    if (pageData.isNotFound) return []
    // A merged-away story id: forward to the story it joined, which is the canonical page.
    const moved = pageData.params?.newsRedirect
    if (moved) {
      const target = `${SITE}${moved.path.replace(/^\//, '')}`
      return [['link', { rel: 'canonical', href: target }], ['meta', { name: 'robots', content: 'noindex, follow' }], ['meta', { 'http-equiv': 'refresh', content: `0; url=${target}` }]]
    }
    const path = pagePath(pageData.relativePath)
    const url = `${SITE}${path}`
    const { locale, rest } = splitLocale(pageData.relativePath)
    const x = text(locale.code)
    const inside = pagePath(rest)
    const home = `${SITE}${locale.prefix ? `${locale.prefix}/` : ''}`
    const isHome = inside === ''
    // A paper page shows its own image (scripts/site/paper_images.mjs, built before the site).
    const paperImage = paperImageOf(inside)
    const image = paperImage || OG_IMAGE
    const imageAlt = paperImage ? pageData.title : x.ogAlt
    const head: [string, Record<string, string>, string?][] = [
      ['link', { rel: 'canonical', href: url }],
      ['meta', { property: 'og:type', content: isHome ? 'website' : authorPageOf(inside) ? 'profile' : 'article' }],
      ['meta', { property: 'og:site_name', content: x.siteName }],
      ['meta', { property: 'og:title', content: title }],
      ['meta', { property: 'og:description', content: description }],
      ['meta', { property: 'og:url', content: url }],
      ['meta', { property: 'og:image', content: image }],
      ['meta', { property: 'og:image:width', content: '1200' }],
      ['meta', { property: 'og:image:height', content: '630' }],
      ['meta', { property: 'og:image:alt', content: imageAlt }],
      ['meta', { property: 'og:locale', content: locale.og }],
      ['meta', { name: 'twitter:card', content: 'summary_large_image' }],
      ['meta', { name: 'twitter:title', content: title }],
      ['meta', { name: 'twitter:description', content: description }],
      ['meta', { name: 'twitter:image', content: image }]
    ]
    // hreflang: this page in every language that has it. x-default is the language a
    // visitor from an unlisted country gets (FALLBACK_CODE, English), as the site does.
    const paperPage = paperPageOf(inside)
    const newsPage = isNewsPage(inside)
    const libraryPage = libraryPageOf(inside)
    const journalPage = journalPageOf(inside)
    const versions = paperPage ? LOCALES.filter((l) => paperIndexedIn(l.code, inside)) : libraryPage ? LOCALES.filter((l) => libraryIndexedIn(l.code, inside)) : journalPage ? LOCALES.filter((l) => journalIndexedIn(l.code, inside)) : authorPageOf(inside) ? LOCALES.filter((l) => authorIndexedIn(l.code, inside)) : newsPage ? LOCALES.filter((l) => newsIndexed(l.code)) : isArchiveMonth(inside) ? LOCALES : LOCALES.filter((l) => existsSync(join(DOCS_DIR, localizeRelativePath(pageData.relativePath, l.code))))
    if (newsPage && !newsIndexed(locale.code)) head.push(['meta', { name: 'robots', content: 'noindex, follow' }])
    if (isWeeklyPage(inside)) head.push(['meta', { name: 'robots', content: 'noindex, follow' }])
    if (isReaderPage(inside)) head.push(['meta', { name: 'robots', content: 'noindex, follow' }])
    if (newsPage) head.push(['link', { rel: 'alternate', type: 'application/rss+xml', title: locale.code === 'zh' ? 'AI × 金融资讯' : 'AI in finance news', href: `${ORIGIN}${newsFeedPath(locale.code)}` }])
    if (paperPage && !paperIndexedIn(locale.code, inside)) head.push(['meta', { name: 'robots', content: 'noindex, follow' }])
    if (libraryPage && !libraryIndexedIn(locale.code, inside)) head.push(['meta', { name: 'robots', content: 'noindex, follow' }])
    if (journalPage && !journalIndexedIn(locale.code, inside)) head.push(['meta', { name: 'robots', content: 'noindex, follow' }])
    const digest = pageData.params?.digest
    if (digest && !digest.indexable) head.push(['meta', { name: 'robots', content: 'noindex, follow' }])
    // Large image previews (Google Discover shows a page only with them). A page with a robots rule of its
    // own (noindex here or in its front matter) keeps that rule alone: VitePress keeps one meta per name.
    const robotsSet = (tags: unknown) => Array.isArray(tags) && tags.some((t) => Array.isArray(t) && t[0] === 'meta' && t[1]?.name === 'robots')
    if (!robotsSet(head) && !robotsSet(pageData.frontmatter?.head)) head.push(['meta', { name: 'robots', content: 'max-image-preview:large' }])
    // RSS of the newest papers in this page's language.
    if (SNAPSHOT) head.push(['link', { rel: 'alternate', type: 'application/rss+xml', title: locale.code === 'zh' ? 'FinPaperRadar 最新论文' : 'FinPaperRadar: new AI in finance papers', href: `${ORIGIN}${feedPath(locale.code)}` }])
    if (versions.length > 1) {
      for (const l of versions) {
        if (l.code !== locale.code) head.push(['meta', { property: 'og:locale:alternate', content: l.og }])
        head.push(['link', { rel: 'alternate', hreflang: l.lang, href: `${SITE}${pagePath(localizeRelativePath(pageData.relativePath, l.code))}` }])
      }
      head.push(['link', { rel: 'alternate', hreflang: 'x-default', href: `${SITE}${pagePath(localizeRelativePath(pageData.relativePath, X_DEFAULT_CODE(versions)))}` }])
    }

    head.push(['meta', { name: 'author', content: x.org }])
    const graph: Record<string, unknown>[] = [
      {
        '@type': 'Organization',
        '@id': `${SITE}#org`,
        name: x.org,
        alternateName: LOCALES.filter((l) => l.code !== locale.code).map((l) => text(l.code).org),
        url: SITE,
        sameAs: [REPOSITORY, ...(HF_DATASET_URL ? [HF_DATASET_URL] : [])]
      },
      {
        '@type': 'WebSite',
        '@id': `${home}#website`,
        name: x.siteName,
        alternateName: [...(x.formerNames || []), ...LOCALES.filter((l) => l.code !== locale.code).map((l) => text(l.code).siteName)],
        url: home,
        inLanguage: locale.lang,
        description: x.description,
        publisher: { '@id': `${SITE}#org` }
      }
    ]
    // Breadcrumb: home > section > page (section pages stop at the section).
    const section = inside.split('/')[0]
    if (!isHome && x.sections[section]) {
      // /resources/ is a redirect now: its section (研究方法) starts at the first method note.
      const sectionUrl = section === 'resources' ? `${home}resources/method-framework` : `${home}${section}${section === 'about' ? '' : '/'}`
      const crumbs = [{ name: x.siteName, url: home }, { name: x.sections[section], url: sectionUrl }]
      if (inside !== section && inside !== `${section}/`) crumbs.push({ name: pageData.title || title, url })
      graph.push({
        '@type': 'BreadcrumbList',
        itemListElement: crumbs.map((c, k) => ({ '@type': 'ListItem', position: k + 1, name: c.name, item: c.url }))
      })
    }
    // Knowledge-base concept pages with a `wiki:` block are TechArticles too.
    const wiki = pageData.frontmatter.wiki
    if (wiki && inside.startsWith('resources/method-')) {
      graph.push({
        '@type': 'TechArticle',
        headline: pageData.title,
        description,
        url,
        inLanguage: locale.lang,
        author: { '@type': 'Organization', name: x.org },
        license: 'https://creativecommons.org/licenses/by/4.0/',
        ...(wiki.level ? { proficiencyLevel: wiki.level } : {}),
        ...(pageData.lastUpdated ? { dateModified: new Date(pageData.lastUpdated).toISOString() } : {}),
        isPartOf: { '@type': 'WebSite', name: x.siteName, url: home }
      })
    }
    // Lectures are TechArticles with their author, level and dates.
    const tutorial = pageData.frontmatter.tutorial
    if (tutorial && !tutorial.draft) {
      graph.push({
        '@type': 'TechArticle',
        headline: pageData.title,
        description,
        url,
        inLanguage: locale.lang,
        author: { '@type': 'Organization', name: tutorial.author || x.org },
        ...(tutorial.level ? { proficiencyLevel: tutorial.level } : {}),
        ...(pageData.lastUpdated ? { dateModified: new Date(pageData.lastUpdated).toISOString() } : {}),
        isPartOf: { '@type': 'WebSite', name: x.siteName, url: home }
      })
    }
    // The radar's about page describes the dataset (download links and license are on it).
    if (inside === 'arxiv/about') {
      graph.push({
        '@type': 'Dataset',
        '@id': `${SITE}arxiv/about#dataset`,
        name: 'FinPaperRadar',
        alternateName: locale.code === 'zh' ? 'AI × 金融论文雷达' : 'FinPaperRadar: AI-in-finance paper radar',
        description: locale.code === 'zh'
          ? '每天从 arXiv、NBER 工作论文和顶会录用名单里挑出的 AI × 金融论文，附大模型写的总结，并按金融领域、任务和方法分类。'
          : FACTS ? fivePoints(FACTS) : 'A daily selection of AI-in-finance papers from arXiv, NBER working papers and conference acceptance lists, with model-written summaries and classification by finance domain, task and method.',
        ...(FACTS ? { dateModified: FACTS.latest } : {}),
        url,
        inLanguage: LOCALES.map((l) => l.lang),
        license: 'https://creativecommons.org/licenses/by/4.0/',
        isAccessibleForFree: true,
        creator: { '@id': `${SITE}#org` },
        keywords: ['AI in finance', 'quantitative finance', 'arXiv', 'machine learning', 'large language models'],
        ...(HF_DATASET_URL ? { sameAs: [HF_DATASET_URL] } : {}),
        // The site's own JSON (the full history is on Hugging Face, sameAs above).
        distribution: [
          { '@type': 'DataDownload', encodingFormat: 'application/json', contentUrl: `${SITE}arxiv-data/manifest.json` },
          ...LOCALES.map((l) => ({ '@type': 'DataDownload', encodingFormat: 'application/rss+xml', contentUrl: `${ORIGIN}${feedPath(l.code)}`, inLanguage: l.lang }))
        ]
      })
    }
    // The FAQ page: its visible questions and answers (radarFacts.mjs faqEn), as FAQPage data.
    if (FACTS && inside === 'arxiv/faq' && locale.code === 'en') {
      graph.push({
        '@type': 'FAQPage',
        mainEntity: faqEn(FACTS).map((item) => ({ '@type': 'Question', name: item.q, acceptedAnswer: { '@type': 'Answer', text: item.a } }))
      })
    }
    // A paper page is our introduction to a paper, not the paper: the page is a WebPage by
    // this site (its description is our summary), and the paper it is about is a
    // ScholarlyArticle with its own address (arXiv or the publisher), authors and date.
    const paper = pageData.params?.paper
    if (paper && paperPage) {
      const topics = [...paper.domains, ...paper.tasks, ...paper.methods]
      graph.push({
        '@type': 'WebPage',
        '@id': url,
        url,
        name: title,
        description,
        inLanguage: locale.lang,
        isPartOf: { '@id': `${home}#website` },
        publisher: { '@id': `${SITE}#org` },
        ...lockedParts('.iqf-locked', ...(paper.abstract ? ['.iqf-locked-open'] : [])),
        ...(paperImage ? { primaryImageOfPage: { '@type': 'ImageObject', url: paperImage, width: 1200, height: 630 } } : {}),
        ...(topics.length ? { keywords: topics.join(', ') } : {}),
        about: {
          '@type': 'ScholarlyArticle',
          ...(paper.abs ? { '@id': paper.abs, url: paper.abs } : {}),
          headline: paper.title.length > 110 ? `${paper.title.slice(0, 109)}…` : paper.title,
          name: paper.title,
          inLanguage: 'en',
          ...(paper.date ? { datePublished: paper.date } : {}),
          author: paper.authors.map((name: string) => ({ '@type': 'Person', name })),
          // The authors' own abstract, where the page shows it (English pages without a summary yet).
          ...(paper.abstract ? { abstract: paper.abstract } : {}),
          ...(paper.pdf ? { sameAs: [paper.pdf] } : {}),
          identifier: paper.isArxiv ? `arXiv:${paper.id}` : paper.id,
          ...(paper.venue?.name ? { publisher: { '@type': 'Organization', name: paper.venue.name } } : {}),
        },
      })
      // The authors' code, as written in their arXiv comment or abstract (GitHub/GitLab only;
      // Hugging Face models and datasets are not source code): SoftwareSourceCode based on the paper.
      for (const link of (paper.code || []).filter((c: { source: boolean }) => c.source)) {
        graph.push({
          '@type': 'SoftwareSourceCode',
          '@id': link.url,
          url: link.url,
          codeRepository: link.url,
          name: link.label.split('/').slice(-1)[0],
          isBasedOn: paper.abs ? { '@id': paper.abs } : { '@type': 'ScholarlyArticle', name: paper.title },
        })
      }
    }
    // A paper not on the radar: the same shape, the paper's address being its DOI or link.
    const libraryPaper = pageData.params?.libraryPaper
    if (libraryPaper && libraryPage) {
      graph.push({
        '@type': 'WebPage',
        '@id': url,
        url,
        name: title,
        description,
        inLanguage: locale.lang,
        isPartOf: { '@id': `${home}#website` },
        publisher: { '@id': `${SITE}#org` },
        about: {
          '@type': 'ScholarlyArticle',
          ...(libraryPaper.original ? { '@id': libraryPaper.original, url: libraryPaper.original } : {}),
          headline: libraryPaper.title.length > 110 ? `${libraryPaper.title.slice(0, 109)}…` : libraryPaper.title,
          name: libraryPaper.title,
          ...(libraryPaper.titleOriginal ? { alternateName: libraryPaper.titleOriginal } : {}),
          ...(libraryPaper.year ? { datePublished: String(libraryPaper.year) } : {}),
          author: libraryPaper.authors.map((name: string) => ({ '@type': 'Person', name })),
          ...(libraryPaper.doi ? { identifier: `doi:${libraryPaper.doi}` } : {}),
          ...(libraryPaper.venue ? { publisher: { '@type': 'Organization', name: libraryPaper.venue } } : {}),
        },
      })
    }
    // A journal paper: the same shape again, with the journal as what it is part of.
    const journalPaper = pageData.params?.journalPaper
    if (journalPaper && journalPage) {
      graph.push({
        '@type': 'WebPage',
        '@id': url,
        url,
        name: title,
        description,
        inLanguage: locale.lang,
        isPartOf: { '@id': `${home}#website` },
        publisher: { '@id': `${SITE}#org` },
        ...(journalPaper.study || journalPaper.data ? lockedParts('.iqf-locked') : {}),
        about: {
          '@type': 'ScholarlyArticle',
          ...(journalPaper.url ? { '@id': journalPaper.url, url: journalPaper.url } : {}),
          headline: journalPaper.rawTitle.length > 110 ? `${journalPaper.rawTitle.slice(0, 109)}…` : journalPaper.rawTitle,
          name: journalPaper.rawTitle,
          datePublished: journalPaper.date,
          author: journalPaper.authors.map((name: string, i: number) => ({ '@type': 'Person', name, ...(journalPaper.people[i]?.org ? { affiliation: { '@type': 'Organization', name: journalPaper.people[i].org } } : {}) })),
          ...(journalPaper.doi ? { identifier: `doi:${journalPaper.doi}` } : {}),
          isPartOf: { '@type': 'Periodical', name: journalPaper.journalEn || journalPaper.journal },
        },
      })
    }
    // A news story page is our one-line summary of a story, not the story: a WebPage by this site
    // about a NewsArticle, the most original report we link (isBasedOn), with the other reports.
    const story = pageData.params?.newsItem
    if (story && newsPage) {
      const report = (r: { url: string, title: string, name: string, published: string }) => ({
        '@type': 'NewsArticle', '@id': r.url, url: r.url, headline: r.title.length > 110 ? `${r.title.slice(0, 109)}…` : r.title,
        publisher: { '@type': 'Organization', name: r.name }, ...(r.published ? { datePublished: r.published } : {}),
      })
      graph.push({
        '@type': 'WebPage',
        '@id': url,
        url,
        name: title,
        description,
        inLanguage: locale.lang,
        datePublished: story.day,
        isPartOf: { '@id': `${home}#website` },
        publisher: { '@id': `${SITE}#org` },
        isBasedOn: report(story.origin),
        ...(story.reports.length ? { citation: story.reports.map(report) } : {}),
        ...lockedParts('.iqf-locked'),
      })
    }
    // An author's page: a profile page about a person, with the institutions the papers name.
    const journalAuthor = pageData.params?.journalAuthor
    if (journalAuthor && authorPageOf(inside)) {
      const org = (o: { name: string, university: string, universityEn: string }) => ({ '@type': 'Organization', name: locale.code === 'zh' ? o.university : o.universityEn || o.university })
      graph.push({
        '@type': 'ProfilePage',
        '@id': url,
        url,
        name: title,
        description,
        inLanguage: locale.lang,
        isPartOf: { '@id': `${home}#website` },
        publisher: { '@id': `${SITE}#org` },
        mainEntity: {
          '@type': 'Person',
          '@id': `${SITE}${authorSitePath(journalAuthor.id).replace(/^\//, '')}#person`,
          name: journalAuthor.name,
          ...(journalAuthor.other ? { alternateName: journalAuthor.other } : {}),
          ...(journalAuthor.orgs.length ? { affiliation: journalAuthor.orgs.map(org) } : {}),
        },
      })
    }
    if (graph.length) {
      head.push(['script', { type: 'application/ld+json' }, JSON.stringify({ '@context': 'https://schema.org', '@graph': graph })])
    }
    return head
  },

  head: [
    ['link', { rel: 'icon', href: `${BASE}favicon.ico`, sizes: '48x48' }],
    ['link', { rel: 'icon', type: 'image/png', href: `${BASE}favicon-48.png` }],
    ['link', { rel: 'apple-touch-icon', href: `${BASE}apple-touch-icon.png` }],
    ...umamiTracker,
    ...siteVerification,
    // author and the Organization / WebSite data are per language: transformHead.
  ],

  // Shared by every language; the language-specific part is themeFor() in `locales` above.
  themeConfig: {
    ...themeFor(ROOT_LOCALE.code),
    // VitePress' own language menu (hidden with its navbar, but still in the HTML) would
    // link every page to a same-path page in each language, which may not exist. Our
    // header switch (LangSwitch.vue) checks first; this one goes to the language's home.
    i18nRouting: false,

    socialLinks: [
      { icon: 'github', link: REPOSITORY }
    ],

    search: {
      provider: 'local',
      options: {
        locales: Object.fromEntries(LOCALES.map((l) => [l.prefix ? l.prefix : 'root', { translations: searchTranslations(l.code) }]))
      }
    }
  }
})
