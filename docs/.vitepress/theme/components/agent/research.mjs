// Browser and MCP share the same literal search, date rules and pagination.
// Keep this module free of framework and Node imports.
export const datasets = ['papers', 'meetings', 'reports', 'news']
export const recordDate = (name, row) => (name === 'meetings' ? row.meeting_date : row.date) || ''
export const fold = value => String(value || '').normalize('NFKC').toLowerCase()
export const contains = (value, term) => !term || fold(value).includes(fold(term))
export const during = (date, args) => (!args.from && !args.to)
  || Boolean(date && (!args.from || date >= args.from) && (!args.to || date <= args.to))

export function matches(q, fields) {
  if (!q) return true
  const haystack = fold(fields.flat().join(' '))
  return fold(q).split(/\s+/).every(term => haystack.includes(term))
}

export function page(rows, { offset, limit }) {
  const items = rows.slice(offset, offset + limit)
  return { total: rows.length, offset, next_offset: offset + items.length < rows.length ? offset + items.length : null, items }
}

export function matchesRecord(name, row, args) {
  if (!during(recordDate(name, row), args)) return false
  const common = [row.id, row.title, row.summary?.zh, row.summary?.en]
  switch (name) {
    case 'papers':
      return matches(args.q, [...common, row.authors, row.keywords, row.venue?.name, row.methods, row.domains, row.sources])
    case 'meetings':
      return matches(args.q, [...common, row.title_zh, row.authors_display, row.session, row.name, row.conference])
    case 'reports':
      return contains(row.broker, args.broker)
        && (args.has_code === undefined || Boolean(row.code_urls.length) === args.has_code)
        && matches(args.q, [...common, row.broker, row.collection, row.series])
    case 'news':
      return (!args.kind || row.kind === args.kind)
        && row.links.some(l => (!args.official_only || l.official) && contains([l.name, l.name_en].join(' '), args.provider))
        && matches(args.q, [...common, row.kind, row.links.flatMap(l => [l.name, l.name_en, l.title])])
  }
}

// Each group has its own offset. A future conference must not displace reports
// or news from the first page. Full notes and citations are available by ID.
export function searchRecords(name, records, args) {
  const result = page(records.filter(row => matchesRecord(name, row, args)), args)
  result.items = result.items.map(row => {
    const { points, links, code_urls, ...brief } = row
    if (links) {
      const link = links.find(l => (!args.official_only || l.official) && contains([l.name, l.name_en].join(' '), args.provider))
      return { ...brief, title: link.title || row.title, url: link.url, provider: link.name, official: link.official, paywall: link.paywall, link_count: links.length }
    }
    return code_urls ? { ...brief, has_code: Boolean(code_urls.length) } : brief
  })
  return result
}
