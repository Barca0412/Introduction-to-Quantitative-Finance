import { z } from 'zod'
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

const fold = value => String(value || '').normalize('NFKC').toLowerCase()
const contains = (value, term) => !term || fold(value).includes(fold(term))
function matches(q, fields) {
  if (!q) return true
  const haystack = fold(fields.flat().join(' '))
  return fold(q).split(/\s+/).every(term => haystack.includes(term))
}
const during = (date, args) => (!args.from || date >= args.from) && (!args.to || date <= args.to)
function papers(data, args) {
  return data.records.filter(p => during(p.date, args)
    && (!args.source || p.sources.includes(args.source)) && (!args.status || p.status === args.status)
    && (args.core === undefined || p.core === args.core)
    && (!args.domain || p.domains.includes(args.domain)) && (!args.method || p.methods.includes(args.method))
    && contains(p.authors.join(' '), args.author) && contains(p.venue?.name, args.venue)
    && matches(args.q, [p.id, p.title, p.authors, p.summary.zh, p.summary.en, p.keywords, p.venue?.name, p.methods, p.domains]))
}

function page(rows, { offset, limit }) {
  const items = rows.slice(offset, offset + limit)
  return { total: rows.length, offset, next_offset: offset + items.length < rows.length ? offset + items.length : null, items }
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

export const tools = {
  list_datasets: {
    description: 'Inspect coverage, timestamps, available filters and provenance. Radar papers and meeting entries may overlap. Never add their counts.',
    inputSchema: z.strictObject({}),
    async run(get) {
      const datasets = await Promise.all(['papers', 'meetings'].map(async name => {
        let data
        try { data = await get(name) } catch (error) { return { dataset: name, unavailable: error.message } }
        const distinct = field => [...new Set(data.records.flatMap(r => r[field]))].sort()
        const dates = distinct(name === 'papers' ? 'date' : 'meeting_date')
        return {
          ...metadata(name, data), first_date: dates[0], last_date: dates.at(-1),
          ...(name === 'papers' ? { sources: distinct('sources'), statuses: distinct('status'), domains: distinct('domains'), methods: distinct('methods') }
            : { conferences: distinct('conference') }),
        }
      }))
      if (datasets.every(d => d.unavailable)) throw new Error(datasets.map(d => d.unavailable).join('. '))
      return { datasets, citation: 'Credit FinPaperRadar and cite the original sources. Summaries are machine-generated. Meeting dates are not publication dates.' }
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
      const rows = data.records.filter(m => during(m.meeting_date, args)
        && (!args.conference || m.conference === fold(args.conference))
        && matches(args.q, [m.title, m.title_zh, m.authors_display, m.session, m.name, m.summary.zh, m.summary.en]))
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
