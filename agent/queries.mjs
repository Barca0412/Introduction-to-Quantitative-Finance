import { z } from 'zod'
import { datasets, recordDate, matchesRecord, contains, fold, page, searchRecords } from '../docs/.vitepress/theme/components/agent/research.mjs'
import { sources, statuses, VERSION } from '../scripts/site/public_data.mjs'

const text = z.string().trim().min(1).max(160)
const common = {
  q: text.optional().describe('All whitespace-separated terms, in Chinese or English. Literal, case-insensitive.'),
  from: z.iso.date().optional().describe('First date, inclusive (YYYY-MM-DD)'),
  to: z.iso.date().optional().describe('Last date, inclusive (YYYY-MM-DD)'),
}
const paging = {
  limit: z.number().int().min(1).max(20).default(5),
  offset: z.number().int().nonnegative().default(0),
}
const filters = {
  ...common,
  source: z.enum(sources).optional().describe('One of the paper’s sources. Workshops count as conference.'),
  status: z.enum(statuses).optional().describe('Radar status. Acceptance alone does not imply publication.'),
  author: text.optional(), venue: text.optional(),
  domain: text.optional().describe('Exact finance domain ID from list_datasets'),
  method: text.optional().describe('Exact method ID from list_datasets'),
  core: z.boolean().optional().describe('True selects relevance level 3'),
}

function metadata(name, data) {
  return { version: VERSION, dataset: name, generated_at: data.generated_at, source_url: data.source, count: data.records.length }
}

function papers(data, args) {
  return data.records.filter(p => matchesRecord('papers', p, args)
    && (!args.source || p.sources.includes(args.source)) && (!args.status || p.status === args.status)
    && (args.core === undefined || p.core === args.core)
    && (!args.domain || p.domains.includes(args.domain)) && (!args.method || p.methods.includes(args.method))
    && contains(p.authors.join(' '), args.author) && contains(p.venue?.name, args.venue))
}

function aggregate(rows, field) {
  const counts = new Map()
  for (const p of rows) {
    const values = { source: p.sources, status: [p.status], month: [p.date.slice(0, 7)], method: p.methods, domain: p.domains }[field]
    for (const value of new Set(values.length ? values : ['unknown'])) counts.set(value, (counts.get(value) || 0) + 1)
  }
  return {
    total: rows.length, group_by: field, overlapping_groups: ['source', 'method', 'domain'].includes(field),
    groups: [...counts].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value)),
  }
}

async function forEachDataset(get, names, format) {
  const groups = await Promise.all(names.map(async name => {
    let data
    try { data = await get(name) } catch (error) { return { dataset: name, unavailable: error.message } }
    return { ...metadata(name, data), ...format(name, data.records) }
  }))
  if (groups.every(g => g.unavailable)) throw new Error(groups.map(g => g.unavailable).join('. '))
  return { partial: groups.some(g => g.unavailable), datasets: groups }
}

function describe(name, records) {
  const distinct = field => [...new Set(records.flatMap(r => r[field]).filter(Boolean))].sort()
  const dated = records.map(r => recordDate(name, r)).filter(Boolean).sort()
  const range = { first_date: dated[0] || null, last_date: dated.at(-1) || null, undated: records.length - dated.length }
  switch (name) {
    case 'papers': return { ...range, sources: distinct('sources'), statuses: distinct('status'), domains: distinct('domains'), methods: distinct('methods') }
    case 'meetings': return { ...range, conferences: distinct('conference') }
    case 'reports': return { ...range, brokers: distinct('broker'), with_code: records.filter(r => r.code_urls.length).length }
    case 'news': return { ...range, kinds: distinct('kind') }
  }
}

export const tools = {
  list_datasets: {
    description: 'Inspect coverage, filters, update times and provenance of papers, meeting programs, broker reports and news. Collections can overlap.',
    inputSchema: z.strictObject({}),
    async run(get) {
      return {
        ...await forEachDataset(get, datasets, describe),
        citation: 'Credit the site and original sources. Summaries are machine-generated. Meeting dates are not publication dates. Reports contain metadata only.',
      }
    },
  },
  search_research: {
    description: 'Search any or all collections at once. Each group is dated and paginated independently. Use get_record with dataset and id for full citations. Check partial and unavailable before reporting no results.',
    inputSchema: z.strictObject({
      ...common, ...paging, limit: z.number().int().min(1).max(10).default(3).describe('Results per dataset'),
      datasets: z.array(z.enum(datasets)).min(1).max(datasets.length).optional(),
      broker: text.optional().describe('Broker name substring, reports only'),
      has_code: z.boolean().optional().describe('Has a replication code link, reports only'),
      kind: z.enum(['regulation', 'institution', 'product', 'capital', 'research']).optional().describe('News category'),
      provider: text.optional().describe('News provider name substring in Chinese or English'),
      official_only: z.boolean().optional().describe('Return news with an official source and prefer its link'),
    }),
    async run(get, args) {
      const reports = args.broker || args.has_code !== undefined
      const news = args.kind || args.provider || args.official_only !== undefined
      if (reports && news) throw new Error('Use report and news filters in separate calls.')
      const only = reports ? 'reports' : news ? 'news' : null
      const names = [...new Set(args.datasets || (only ? [only] : datasets))]
      if (only && names.some(name => name !== only)) throw new Error('These filters only apply to ' + only)
      return forEachDataset(get, names, (name, rows) => searchRecords(name, rows, args))
    },
  },
  get_record: {
    description: 'Read a single search result by exact dataset and id. Includes public notes, replication links or all retained news sources where available. Does not fetch document contents.',
    inputSchema: z.strictObject({ dataset: z.enum(datasets), id: z.string().trim().min(1).max(512) }),
    async run(get, { dataset, id }) {
      const data = await get(dataset)
      const record = data.records.find(r => r.id === id)
      if (!record) throw new Error('Record not found in this dataset. Use search_research first.')
      return { ...metadata(dataset, data), record }
    },
  },
  search_papers: {
    description: 'Search public FinPaperRadar papers (including archived months) by topic, author, source and status. Newest radar dates first. Use get_paper for details.',
    inputSchema: z.strictObject({ ...filters, ...paging }),
    async run(get, args) {
      const data = await get('papers')
      const results = page(papers(data, args), args)
      results.items = results.items.map(({ points, ...brief }) => brief)
      return { ...metadata('papers', data), ...results }
    },
  },
  get_paper: {
    description: 'Look up a radar ID verbatim, e.g. nber:w34861. Returns bilingual generated points, limitations, venue evidence and original URL. Verify claims against the original.',
    inputSchema: z.strictObject({ id: z.string().trim().min(1).max(512) }),
    async run(get, { id }) {
      const data = await get('papers')
      const paper = data.records.find(p => p.id === id)
      if (!paper) throw new Error('Paper ID not found in this public snapshot. Use search_papers first.')
      return { ...metadata('papers', data), paper }
    },
  },
  aggregate_papers: {
    description: 'Count ALL filtered radar papers, independent of pagination. Each ID counts once per group. Sources, methods and domains may overlap.',
    inputSchema: z.strictObject({ ...filters, group_by: z.enum(['source', 'status', 'month', 'domain', 'method']) }),
    async run(get, args) {
      const data = await get('papers')
      return { ...metadata('papers', data), ...aggregate(papers(data, args), args.group_by) }
    },
  },
  search_meetings: {
    description: 'Search financial conference programs, including future sessions. Dates are scheduled presentations, not publication dates. Author displays may be truncated. Cite the program URL.',
    inputSchema: z.strictObject({ ...common, ...paging, conference: text.optional().describe('Exact series ID, e.g. afa or cicf') }),
    async run(get, args) {
      const data = await get('meetings')
      const rows = data.records.filter(m => matchesRecord('meetings', m, args)
        && (!args.conference || m.conference === fold(args.conference)))
      return { ...metadata('meetings', data), ...page(rows, args) }
    },
  },
}

export async function query(get, name, input) {
  if (!Object.hasOwn(tools, name)) throw new Error('Unknown tool')
  const tool = tools[name]
  const args = tool.inputSchema.parse(input)
  if (args.from && args.to && args.from > args.to) throw new Error('from must be on or before to')
  return tool.run(get, args)
}
