// What FinPaperRadar is, in plain sentences with its current numbers, for the places a
// reader does not see while reading: the English home and radar-about meta descriptions,
// the Dataset structured data, llms.txt, and the FAQ page (whose visible text and FAQPage
// data are the same). No vitepress or node imports: used by config.ts, scripts/site and the
// theme. Numbers come from the build's manifest (scripts/site/paper_pages.mjs radarSnapshot);
// nothing here is a fixed count.
//
// facts = { total, core, english, latest: 'YYYY-MM-DD', origin: 'https://…', hf: 'owner/name' or '' }

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** '2026-11-30' -> '30 Nov 2026' */
export const dayEn = (iso) => (iso ? `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}` : '')

export const feedPath = (code) => (code === 'zh' ? '/arxiv/feed.xml' : `/${code}/arxiv/feed.xml`)

/** "English summaries for 300 of 485 so far" or "in English" once all have one. */
function englishPart(f) {
  return f.english >= f.total ? 'in English' : `in English for ${f.english} of ${f.total} papers so far, with the rest added by the daily update`
}

/** The five points in one paragraph (Dataset description, llms.txt, FAQ). */
export function fivePoints(f) {
  const data = ['an RSS feed', 'JSON files', ...(f.hf ? ['a Hugging Face dataset'] : [])]
  return [
    `FinPaperRadar covers AI-in-finance research only: papers that use AI methods to study finance problems, from arXiv, NBER working papers and the accepted-paper lists of top conferences.`,
    `It is updated daily from arXiv's announcements; the latest data is from ${dayEn(f.latest)}.`,
    `Each paper gets a structured summary written by a language model from its title and abstract (one sentence plus problem, method, result and limitation), ${englishPart(f)}.`,
    `The archive of ${f.total} papers (${f.core} core) is searchable by keyword, by meaning and by finance domain, task and method.`,
    `The data is available as ${data.slice(0, -1).join(', ')}${data.length > 1 ? ' and ' : ''}${data.at(-1)}.`,
  ].join(' ')
}

/** "300 with English summaries" or "all with English summaries". */
const englishShort = (f) => (f.english >= f.total ? 'all' : f.english)

/** Search-result description for the English home page (155 characters or fewer). */
export const homeMeta = (f) =>
  `Open-source quant tools, notes and FinPaperRadar: ${f.total} AI-in-finance papers (${englishShort(f)} with English summaries), updated daily, with RSS and JSON.`

/** Search-result description for /en/arxiv/about (155 characters or fewer). */
export const aboutMeta = (f) =>
  `FinPaperRadar: AI-in-finance papers only, updated daily (data to ${dayEn(f.latest)}); ${f.total} papers, ${englishShort(f)} with English summaries; RSS, JSON${f.hf ? ' and Hugging Face' : ''}.`

/**
 * Questions people ask, with answers that match the rest of the site. `links` are shown under
 * each answer on the page; the answer text alone goes into the FAQPage data.
 */
export function faqEn(f) {
  const o = f.origin
  return [
    {
      q: 'Is there a daily digest of AI in finance papers from arXiv?',
      a: `Yes. FinPaperRadar checks arXiv every day and lists the new papers that use AI methods to study finance problems, together with NBER working papers and accepted papers from top conferences. It holds ${f.total} papers (${f.core} of them core), with data through ${dayEn(f.latest)}. Each week's core papers are also collected on a weekly digest page.`,
      links: [['Paper list', `${o}/en/arxiv/papers`], ['Weekly digests', `${o}/en/arxiv/weekly/`]],
    },
    {
      q: 'How are papers selected?',
      a: 'A language model scores each candidate paper from 0 to 3 for how closely it relates to finance. The radar shows papers scored 3 (core: the research question is itself a finance question and AI is the method) or 2 (finance-focused application: a general method whose main or first test setting is finance, with design made for finance) that use an AI or machine-learning method. Withdrawn papers are left out.',
      links: [['Selection criteria', `${o}/en/arxiv/about`]],
    },
    {
      q: 'How often is FinPaperRadar updated?',
      a: `Once a day. arXiv announces new papers Sunday to Thursday evenings (US Eastern time) and not on its holidays, so some days bring no new arXiv papers. The latest data is from ${dayEn(f.latest)}.`,
      links: [],
    },
    {
      q: 'What does each paper entry include?',
      a: `Title, authors, institutions, date, links to arXiv or the publisher, its finance domain, task and method, and a summary written by a language model from the title and abstract: one sentence plus four short points on the problem, method, result and limitation. Chinese summaries exist for every paper; English summaries ${f.english >= f.total ? 'too' : `for ${f.english} of ${f.total} so far, with the rest added by the daily update`}. Each paper has its own page.`,
      links: [],
    },
    {
      q: 'Can I get it by RSS or download the data?',
      a: `Yes. There is an RSS feed of the newest papers in English and one in Chinese. The site's data is published as JSON files listed in a manifest${f.hf ? ', and the full dataset is on Hugging Face, with a mirror on GitHub Releases' : ', mirrored on GitHub Releases'}.`,
      links: [['RSS (English)', `${o}${feedPath('en')}`], ['RSS (Chinese)', `${o}${feedPath('zh')}`], ['JSON manifest', `${o}/arxiv-data/manifest.json`], ...(f.hf ? [['Hugging Face dataset', `https://huggingface.co/datasets/${f.hf}`]] : [])],
    },
    {
      q: 'Is it free, and what is the license?',
      a: 'It is free. The classifications, summaries and compiled data are licensed under CC BY 4.0; arXiv metadata is CC0; the papers themselves remain under their authors’ licenses.',
      links: [],
    },
    {
      q: 'How do I cite FinPaperRadar?',
      a: 'Cite it as "FinPaperRadar: AI × Finance Paper Radar" by the Hunan University FinTech Association, Quant Group; the about page has a BibTeX entry. When you use a specific paper, cite the original paper, not the summary.',
      links: [['Citation', `${o}/en/arxiv/about#cite-h`]],
    },
    {
      q: 'Who maintains FinPaperRadar?',
      a: 'The Hunan University FinTech Association, Quant Group, as part of the open-source site AI + Finance & Quant Research Resources. The code and the data pipeline are on GitHub.',
      links: [['GitHub repository', 'https://github.com/Barca0412/Introduction-to-Quantitative-Finance']],
    },
  ]
}
