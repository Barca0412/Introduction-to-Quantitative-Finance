// The site's other sections as public datasets for the Agent (MCP and /api/v1), next to the
// first four in public_data.mjs. Each builder takes what the section's own page is built from, so
// the records are the ones the page shows, and returns { generated_at, source, records }.
// scripts/site/agent_data.mjs loads the files and calls these; AGENT_COVERAGE there says which
// data folder and which page each dataset comes from.
//
// Never put in:
//   abstracts as the journals published them (copyright): a journal paper carries our own summary,
//     the structured fields the site wrote from it and the link to the original, as its page does;
//   the text of PDFs or the code of the replication folders: only their titles and the site's links;
//   where the replication code was collected from.
import { basename } from 'node:path'
import { authorsOf, journalSitePath, STEP_ORDER } from '../../docs/.vitepress/theme/components/library/journalPaper.mjs'
import { libraryPaperPath, paperSitePath } from '../../docs/.vitepress/theme/components/radar/paperLinks.mjs'
import { codeQuery, isHosted, readerQuery } from './library_files.mjs'
import { SITE, sha256 } from './public_data.mjs'
import * as capitalNames from '../../docs/.vitepress/theme/components/capital/capital.mjs'
import * as regulationNames from '../../docs/.vitepress/theme/components/regulation/regulation.mjs'
import * as eventNames from '../../docs/.vitepress/theme/components/events/events.mjs'
import * as industryNames from '../../docs/.vitepress/theme/components/industry/industry.mjs'

const hash = (...parts) => sha256(JSON.stringify(parts)).slice(0, 24)
/** Both languages, or null when the site has neither. */
const pair = (zh, en) => (zh || en ? { zh: zh || null, en: en || null } : null)
const both = value => (Array.isArray(value) ? pair(value[0], value[1]) : typeof value === 'string' ? pair(value, null) : null)
/** An ID with its names from one of the pages' tables of [zh, en]. */
const label = (table, id) => (id ? { id, zh: table[id]?.[0] ?? null, en: table[id]?.[1] ?? null } : null)

// ---- 顶刊论文: 研报库 → 学术论文 → 顶刊新论文 and /library/paper/<slug>/ ---------------------

/** What the paper's page shows of what was read from its full text (fullData, studyOf), unformatted. */
function fullText(d) {
  if (!d?.sample_zh) return null
  const variable = v => ({
    ...(v.role && { role: v.role }), name_zh: v.name_zh || null, name_en: v.name_en || null, symbol: v.symbol || null,
    measure_zh: v.measure_zh || null, measure_en: v.measure_en || null, page: v.page || null,
    // The paper gives only a symbol or a definition; the Chinese name is the site's own.
    ...(v.named === 'model' && { name_by_site: true }),
  })
  const study = d.study?.methods?.length ? d.study : null
  return {
    sample: pair(d.sample_zh, d.sample_en), period: pair(d.period_zh, d.period_en),
    selection: { zh: d.filters_zh || [], en: d.filters_en || [] },
    variables: (d.variables || []).map(variable), controls: (d.controls || []).map(variable),
    sources: (d.sources || []).map(s => ({ name: s.name, provides_zh: s.provides_zh || null, provides_en: s.provides_en || null, page: s.page || null })),
    ...(study && {
      question: pair(study.question_zh, study.question_en), object: pair(study.object_zh, study.object_en),
      theories: (study.theories || []).map(t => ({ name_zh: t.name_zh || null, name_en: t.name_en || null, use_zh: t.use_zh || null, use_en: t.use_en || null, page: t.page || null,
        ...(t.named === 'model' && { name_by_site: true }) })),
      model: pair(study.model_zh, study.model_en),
      // The paper's own sentence in its language, with our translation.
      hypotheses: (study.hypotheses || []).map(h => ({ label: h.label || null, zh: h.zh || null, en: h.en || null, page: h.page || null })),
      contributions: { zh: study.contributions_zh || [], en: study.contributions_en || [] },
      // Estimation, baseline, identification, robustness, mechanism, heterogeneity, further: STEP_ORDER.
      methods: study.methods.map(m => ({ step: STEP_ORDER.includes(m.step) ? m.step : 'other', name_zh: m.name_zh || null, name_en: m.name_en || null,
        how_zh: m.how_zh || null, how_en: m.how_en || null })),
    }),
  }
}

/**
 * data/journals/site.json (the list) and detail.json (each paper's page). `detail` without the
 * abstracts is everything a paper's page shows; the abstracts (ab, abz, abe) are left out.
 */
export function journalDataset(site, detail = {}, origin = SITE) {
  const journals = new Map((site.sources || []).map(s => [s.id, s]))
  const vocab = key => new Map((site.tags?.[key] || []).map(t => [t.id, t]))
  const names = { f: vocab('f'), m: vocab('m'), dt: vocab('dt'), r: vocab('r') }
  const tag = (key, ids) => (ids || []).map(id => ({ id, zh: names[key].get(id)?.zh ?? null, en: names[key].get(id)?.en ?? null }))
  const tagged = Boolean(site.tags?.tagged)
  return {
    generated_at: site.generated, source: origin + '/library/papers',
    records: (site.items || []).filter(it => it.p).map(it => {
      const journal = journals.get(it.s) || { id: it.s, name: it.s, name_en: it.s }
      return {
        id: 'journal:' + it.p, title: it.t, title_zh: it.tz || null, title_en: it.te || null, date: it.d,
        journal: { id: journal.id, name: journal.name, name_en: journal.name_en || journal.name },
        authors: authorsOf(it), affiliations: it.ao?.some(Boolean) ? it.ao : [],
        url: it.u || null, doi: /^https:\/\/doi\.org\//.test(it.u || '') ? it.u.slice('https://doi.org/'.length) : null,
        // A journal whose site keeps only the current issue: where the paper was printed.
        ...(it.ci && { printed: { year: it.ci[0], issue: it.ci[1], pages: it.ci[2] || null } }),
        site_url: origin + journalSitePath(it.p),
        summary: pair(it.z, it.e), uses_ai: Boolean(it.ai),
        tags: tagged && it.f ? { field: tag('f', it.f), method: tag('m', it.m), data: tag('dt', it.dt), region: tag('r', it.r) } : null,
        data_note: pair(it.dz, it.de), named_datasets: it.ds || [], new_data: Boolean(it.nd), theory: pair(it.th, it.the),
        full_text: fullText(detail[it.p]),
      }
    }),
  }
}

// ---- 论文库: the AI × finance papers with a page of their own (/paper/<slug>/) -----------------

/**
 * data/papers/papers.json. `radarIds` are the radar papers in this export, for the links to them.
 * `authorsNow` (meetingAuthors in paper_library.mjs) gives a finance meeting's paper the authors and
 * session its page shows: papers.json keeps those of the day it was built, some with the discussants.
 */
export function libraryPaperDataset(library, radarIds = new Set(), origin = SITE, authorsNow = () => null) {
  const slugs = new Set(library.papers.map(p => p.s))
  const similar = id => {
    if (id.startsWith('r:')) return radarIds.has(id.slice(2)) ? { dataset: 'papers', id: id.slice(2), title: library.radar?.[id.slice(2)]?.[0] || null } : null
    return slugs.has(id) ? { dataset: 'library_papers', id: 'library:' + id } : null
  }
  return {
    generated_at: library.built, source: origin + '/atlas/',
    records: library.papers.map(p => [p, authorsNow(p)]).map(([p, now]) => ({
      id: 'library:' + p.s, title: p.t, title_zh: p.tz || null, date: null, year: p.y, meeting_year: p.my || null,
      venue: { id: p.v, name: p.vn }, kind: p.src === 'meeting' ? 'finance-meeting' : 'venue', workshop: p.tr === 'workshop',
      authors: now?.a ? now.a.split(', ') : p.a || [], session: now?.se || p.se || null, summary: pair(p.zh, p.en),
      business_stage: p.st || null, business_segment: p.sg || null, assets: p.as || [],
      citations: p.c ?? null, citations_from: library.cites_from || null,
      doi: p.doi || null, arxiv: p.ax || null,
      url: p.u || (p.doi ? 'https://doi.org/' + p.doi : p.ax ? 'https://arxiv.org/abs/' + p.ax : null),
      site_url: origin + libraryPaperPath(p.s), on_research_map: p.map === 1,
      similar: (p.near || []).map(similar).filter(Boolean),
    })),
  }
}

// ---- 会议论文 → 计算机会议 -----------------------------------------------------------------------

// Authors whose given and family names the proceedings run together. The list itself is the weekly
// research pipeline's (scripts/research/release.py), so the site corrects its own copies.
const CS_NAMES = { HaitaoYang: 'Haitao Yang', HaonanChen: 'Haonan Chen', XudongNiu: 'Xudong Niu', YuechenLi: 'Yuechen Li' }
export const csAuthors = names => (names || []).map(name => CS_NAMES[name] || name)

/** data/research/cs-conferences.json. `pageOf(row)` is the slug of the paper's /paper/ page, or ''. */
export function csPaperDataset(cs, pageOf = () => '', origin = SITE) {
  return {
    generated_at: cs.date, source: origin + '/library/conferences?kind=cs',
    records: cs.rows.map(r => {
      const slug = r.radar ? '' : pageOf(r)
      return {
        id: 'cs:' + r.id, title: r.t, authors: csAuthors(r.a), date: null, year: r.year,
        venue: { id: r.venue, name: cs.venues?.[r.venue] || r.venue }, track: r.track || null, url: r.u || null,
        // yes: an AI × finance paper; no: read and found not to be; pending: not read yet.
        ai_finance: r.ai, checked: r.checked || null,
        ...(r.radar && { radar_id: r.radar }),
        site_url: r.radar ? origin + paperSitePath(r.radar) : slug ? origin + libraryPaperPath(slug) : null,
      }
    }),
  }
}

// ---- 学者名录 ------------------------------------------------------------------------------------

export function scholarDataset(data, origin = SITE) {
  return {
    generated_at: data.date, source: origin + '/library/scholars',
    records: data.people.map(p => ({
      id: 'scholar:' + p.id, title: p.name, name_zh: p.zh || null, date: null,
      institution: p.org || null, role: p.role || null, field: p.field || null, programs: p.programs || [],
      finance: Boolean(p.fin), ai_finance: Boolean(p.ai), ai_finance_topics: p.xt || [],
      homepage: p.home || null, url: p.url || null, site_url: origin + '/library/scholars?person=' + encodeURIComponent(p.id),
      papers: p.n ?? null, finance_papers: p.nf ?? null, ai_finance_papers: p.nx ?? null, reviewed: p.reviewed || null,
    })),
  }
}

/** data/research/scholar-works.json: the papers the directory lists under each scholar. */
export function scholarPaperDataset(data, origin = SITE) {
  return {
    generated_at: data.date, source: origin + '/library/scholars?view=paper',
    records: data.works.map(w => ({
      id: 'scholar-paper:' + w.id, title: w.t, date: w.d || null, url: w.u || null, kind: w.k,
      authors: w.a || [], scholars: (w.p || []).map(id => 'scholar:' + id), finance: Boolean(w.f), ai_finance: Boolean(w.x),
      ...(w.v?.length && { versions: w.v.map(v => ({ name: v.n, url: v.u, date: v.d || null })) }),
      ...(w.m?.length && { meetings: w.m.map(m => ({ meeting: m.m, url: m.u || null, date: m.d || null })) }),
    })),
  }
}

// ---- 海外机构研究 --------------------------------------------------------------------------------

/** data/overseas/site.json (the articles) and data/library/overseas.yaml (the institutions' pages). */
export function overseasDataset(research, links = { categories: [], items: [] }, origin = SITE) {
  const sources = new Map((research.sources || []).map(s => [s.id, s]))
  const categories = new Map(links.categories.map(c => [c.id, c]))
  return {
    generated_at: research.generated || null, source: origin + '/library/overseas',
    records: [
      ...(research.items || []).map(it => {
        const s = sources.get(it.s) || { id: it.s, name: it.s, name_en: it.s }
        return {
          id: 'overseas:' + hash(it.s, it.u), date: it.d, kind: it.k, title: it.t, title_zh: it.tz || null,
          institution: { id: s.id, name: s.name, name_en: s.name_en || s.name, home: s.home || null },
          summary: pair(it.z, it.e), url: it.u,
        }
      }),
      // The institutions the page links to, with the site's note on each.
      ...links.items.map(it => ({
        id: 'overseas-source:' + hash(it.n, it.u), date: null, kind: 'institution', title: it.n, title_en: it.ne !== it.n ? it.ne : null,
        category: { id: it.k, zh: categories.get(it.k)?.zh ?? null, en: categories.get(it.k)?.en ?? null },
        summary: pair(it.x, it.xe !== it.x ? it.xe : null), url: it.u,
      })),
    ],
  }
}

// ---- 资本：融资与交易 ----------------------------------------------------------------------------

/** loadCapital() (scripts/site/capital.mjs): checked deals, the companies, the exchange rates and the news links. */
export function capitalDataset(cap, origin = SITE) {
  const { tasks, dealTypes, stages, levels, regions, usd } = capitalNames
  const companies = new Map((cap.companies || []).map(c => [c.id, c]))
  const rates = cap.fx?.rates || {}
  const story = d => {
    const linked = Object.values(cap.newsLinks || {}).map(links => links[d.id]).find(Boolean)
    return linked ? 'news:' + linked.week + ':' + linked.key : null
  }
  return {
    generated_at: cap.checked, source: origin + '/capital/',
    records: (cap.deals || []).map(d => {
      const c = companies.get(d.company) || { id: d.company, name: [d.company, d.company] }
      const what = (code) => d.round || dealTypes[d.type]?.[code] || d.type
      return {
        id: 'capital:' + d.id, date: d.date, title: c.name[0] + ' ' + what(0), title_en: c.name[1] + ' ' + what(1),
        company: { id: c.id, name_zh: c.name[0], name_en: c.name[1], region: label(regions, c.region), business: label(tasks, c.task), summary: both(c.summary), site: c.site || null },
        type: label(dealTypes, d.type), round: d.round || null, stage: label(stages, d.stage),
        amount: d.amount, currency: d.currency, amount_usd: usd(d.amount, d.currency, d.date, rates),
        valuation: d.valuation, valuation_usd: usd(d.valuation, d.currency, d.date, rates),
        investors: d.investors || [], lead: d.lead || [], ...(d.acquirer && { acquirer: d.acquirer }),
        note: both(d.note), url: d.source, source_level: label(levels, d.level), checked: d.checked,
        news_id: story(d), site_url: origin + '/capital/#d-' + d.id,
      }
    }),
  }
}

// ---- 监管原文与时间线 ----------------------------------------------------------------------------

/** loadRegulation() (scripts/site/regulation.mjs). */
export function regulationDataset(reg, origin = SITE) {
  const { regions, topics, types, statuses, bindings } = regulationNames
  const story = r => {
    const linked = Object.values(reg.newsLinks || {}).map(links => links[r.id]).find(Boolean)
    return linked ? 'news:' + linked.week + ':' + linked.key : null
  }
  return {
    generated_at: reg.checked, source: origin + '/regulation/',
    records: (reg.rows || []).map(r => {
      const chain = reg.chains?.[r.chain]
      return {
        id: 'regulation:' + r.id, date: r.date, title: r.title[0], title_en: r.title[1], summary: both(r.summary),
        issuer: { id: r.issuer, ...both(reg.issuers?.[r.issuer]) }, region: label(regions, r.region),
        type: label(types, r.type), binding: label(bindings, types[r.type]?.[2]), status: label(statuses, r.status),
        topic: label(topics, chain?.topic), chain: { id: r.chain, ...both(chain?.title) },
        ref: r.ref || null, lang: r.lang, effective: r.effective || null, comment_until: r.comment_until || null,
        milestones: (r.milestones || []).map(m => ({ date: m.date, note: both(m.note) })),
        note: both(r.note), url: r.source, checked: r.checked, news_id: story(r), site_url: origin + '/regulation/#rg-' + r.chain,
      }
    }),
  }
}

// ---- 会议、征稿与竞赛 ----------------------------------------------------------------------------

/** loadEvents() (scripts/site/events.mjs). date is when the event is held, else its first date. */
export function eventDataset(ev, origin = SITE) {
  const { fields, types, moments, statuses } = eventNames
  return {
    generated_at: ev.checked, source: origin + '/events/',
    records: (ev.rows || []).map(r => {
      const held = r.dates.find(d => d.kind === 'meeting') || [...r.dates].sort((a, b) => a.when.localeCompare(b.when))[0]
      return {
        id: 'event:' + r.id, date: held ? held.when.slice(0, 10) : null, title: r.title[0], title_en: r.title[1], short: r.short,
        field: label(fields, r.field), type: label(types, r.type), host: r.host, location: r.location || null, part_of: r.parent || null,
        // when is in the organiser's time zone (zone; AoE = anywhere on earth); estimate = from last year's dates (basis).
        dates: r.dates.map(d => ({ kind: label(moments, d.kind), when: d.when, ...(d.end && { end: d.end }), ...(d.zone && { zone: d.zone }),
          status: label(statuses, d.status), ...(d.basis && { basis: d.basis }) })),
        not_yet_known: (r.pending || []).map(p => ({ kind: label(moments, p.kind), note: both(p.note) })),
        url: r.source, call_for_papers: r.call || null, registration: r.registration || null, checked: r.checked,
        site_url: origin + '/events/',
      }
    }),
  }
}

// ---- 产业专题 ------------------------------------------------------------------------------------

/** data/industry/industry.json: companies, labs, applications, agentic-commerce protocols and deals. */
export function industryDataset(data, origin = SITE) {
  const { sectors, tech, regions, roles, labTypes, evidence, steps } = industryNames
  const page = view => origin + industryNames.route(view)
  const company = new Map((data.companies || []).map(c => [c.id, c]))
  const companyIds = ids => (ids || []).filter(id => company.has(id)).map(id => 'industry:company:' + id)
  return {
    generated_at: data.checked, source: page('home'),
    records: [
      ...(data.companies || []).map(c => ({
        id: 'industry:company:' + c.id, type: 'company', date: null, title: c.zh, title_en: c.en !== c.zh ? c.en : null,
        role: label(roles, c.role), region: label(regions, c.region), business: label(sectors, c.task), technology: label(tech, c.tech),
        summary: both(c.summary), url: c.source, site_url: page('companies'),
      })),
      ...(data.labs || []).map(l => ({
        id: 'industry:lab:' + l.id, type: 'lab', date: null, title: l.name, owner: l.owner || null, kind: label(labTypes, l.kind),
        business: label(sectors, l.task), person: l.person || null, person_role: both(l.role), url: l.source, site_url: page('labs'),
      })),
      ...(data.applications || []).map(a => ({
        id: 'industry:application:' + a.id, type: 'application', date: null, title: a.title[0], title_en: a.title[1],
        business: label(sectors, a.task), evidence: label(evidence, a.level), companies: companyIds(a.companies),
        summary: both(a.summary), url: a.source, site_url: page('applications'),
      })),
      ...(data.protocols || []).map(p => ({
        id: 'industry:protocol:' + p.id, type: 'protocol', date: null, title: p.name, evidence: label(evidence, p.kind),
        companies: companyIds(p.companies), steps: (p.steps || []).map(s => label(steps, s)), summary: both(p.summary),
        url: p.source, more: p.more || [], site_url: page('agentic-commerce'),
      })),
      ...(data.deals || []).map(d => {
        const c = company.get(d.company)
        return {
          id: 'industry:deal:' + d.id, type: 'deal', date: d.announced, title: (c?.zh || d.company) + (d.round ? ' ' + d.round : ''),
          company: companyIds([d.company])[0] || null, deal_type: d.type, round: d.round || null, stage: d.stage, closed: d.closed || null,
          amount: d.amount ?? null, currency: d.currency || null, valuation: d.valuation ?? null, lead: d.lead || [],
          url: d.source, site_url: page('indicators'),
        }
      }),
    ],
  }
}

// ---- 研报复现代码: the list only -----------------------------------------------------------------

/**
 * data/library/repro.yaml (reproList()) with the reports' titles from the report catalog
 * (reportCatalog()). Each strategy: its name, its section, the reports and papers it reproduces and
 * the site's code page. The code itself, and where it was collected from, are not in it.
 */
export function replicationDataset(list, reports, origin = SITE) {
  const titles = new Map((reports?.items || []).map(r => [r.p, r]))
  const reader = path => (isHosted(path) ? origin + '/library/read' + readerQuery(path) : null)
  return {
    generated_at: null, source: origin + '/library/',
    records: list.filter(it => it.code).map(it => ({
      id: 'replication:' + hash(it.code), title: it.strategy, section: it.section || null, date: null,
      code_url: origin + '/library/code' + codeQuery(it.code),
      reports: it.reports.map(path => ({ id: 'report:' + sha256(path).slice(0, 24), title: titles.get(path)?.t || basename(path, '.pdf'),
        date: titles.get(path)?.d || null, broker: titles.get(path)?.b || null, url: reader(path) })),
      papers: it.papers.map(path => ({ title: basename(path, '.pdf').replace(/_+/g, ' ').trim(), url: reader(path) })),
    })),
  }
}

// ---- 开源项目 ------------------------------------------------------------------------------------

/** opensourceCatalog() (docs/.vitepress/theme/library.data.js). */
export function openSourceDataset(catalog, origin = SITE) {
  const categories = new Map(catalog.categories.map(c => [c.id, c]))
  return {
    generated_at: null, source: origin + '/library/opensource',
    records: catalog.items.map(it => ({
      id: 'open-source:' + hash(it.n, it.u), title: it.n, title_en: it.ne !== it.n ? it.ne : null, date: null, url: it.u,
      category: { id: it.k, zh: categories.get(it.k)?.zh ?? null, en: categories.get(it.k)?.en ?? null },
      summary: pair(it.x, it.xe !== it.x ? it.xe : null), site_url: origin + '/library/opensource',
    })),
  }
}

// ---- 资源页（研究方法 → 数据接口、回测框架…）: data/registry/ --------------------------------------

/** loadRegistry() (scripts/site/registry.mjs): the reviewed entries of the pages the site publishes. */
export function resourceDataset(registry, { published, isPublished, effectiveStatus }, origin = SITE) {
  const pages = new Map(published.map(p => [p.key, p]))
  return {
    generated_at: null, source: origin + '/resources/',
    records: registry.items.filter(it => pages.has(it.page) && isPublished(it)).map(it => {
      const page = pages.get(it.page)
      return {
        id: 'resource:' + it.id, title: it.name, date: null, kind: it.kind,
        page: { key: page.key, title: page.title }, section: page.subs.find(s => s.key === it.sub)?.title || null,
        url: it.url || null, why: it.why_zh || null, tier: it.tier, pricing: it.pricing || null, repo: it.repo || null,
        authors: it.authors || null, provider: it.provider || null, tags: it.tags, status: effectiveStatus(it, registry.stats),
        reviewed: it.reviewed, site_url: origin + '/resources/' + page.key,
      }
    }),
  }
}

// ---- 全景图的里程碑 -------------------------------------------------------------------------------

/** loadAtlas() (scripts/site/atlas.mjs): the milestones the /atlas/ page draws (CC BY 4.0). date is a month. */
export function milestoneDataset(atlas, origin = SITE) {
  return {
    generated_at: atlas.updated, source: origin + '/atlas/',
    records: atlas.entries.map(e => ({
      id: 'milestone:' + e.id, title: e.title || e.name, name: e.name, name_en: e.name_en || null, date: e.date,
      venue: e.venue || null, lane: e.lane, kind: e.kind, organisations: e.org, organisations_en: e.org_en, sector: e.sector, open: e.open,
      summary: pair(e.zh, e.en), finance_domains: e.fd, tasks: e.tt, business_stage: e.stage, business_segment: e.segment, assets: e.assets,
      builds_on: e.from.map(f => ({ id: 'milestone:' + f.id, evidence: f.evidence })), builds_on_outside: e.base,
      url: e.paper || e.source || null, code: e.github || null, huggingface: e.hf || null, checked_against: e.source || null,
      github_stars: e.stars, citations: e.cites, site_url: origin + '/atlas/',
    })),
  }
}
