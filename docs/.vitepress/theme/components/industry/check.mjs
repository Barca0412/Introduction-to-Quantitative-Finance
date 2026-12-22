// 产业数据的校验：编号不重复、分类在 industry.mjs 里有名字、引用的机构存在、每条都有 http(s) 原始出处。
// 构建和测试共用；有一条不对就报错，不让带错的数据上线。
import { sectors, tech, regions, roles, labTypes, evidence, steps } from './industry.mjs'

const isUrl = (s) => typeof s === 'string' && /^https?:\/\//.test(s)
const isPair = (p) => Array.isArray(p) && p.length === 2 && p.every((x) => typeof x === 'string' && x)

export function checkIndustry(d) {
  const fail = (what) => { throw new Error('Check industry data: ' + what) }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.checked || '')) fail('checked date')
  const ids = new Set()
  const seen = (id) => { if (!/^[a-z0-9-]+$/.test(id) || ids.has(id)) fail('id ' + id); ids.add(id) }
  const companies = new Set(d.companies.map((c) => c.id))
  for (const c of d.companies) {
    seen(c.id)
    if (!c.zh || !c.en || !roles[c.role] || !regions[c.region] || !sectors[c.task] || !tech[c.tech] || !isPair(c.summary) || !isUrl(c.source)) fail('company ' + c.id)
  }
  for (const l of d.labs) {
    seen(l.id)
    if (!l.name || !l.owner || !l.person || !labTypes[l.kind] || !sectors[l.task] || !isPair(l.role) || !isUrl(l.source)
      || (l.company && !companies.has(l.company)) || (l.projectURL && !isUrl(l.projectURL))) fail('lab ' + l.id)
  }
  for (const a of d.applications) {
    seen(a.id)
    if (!isPair(a.title) || !sectors[a.task] || !evidence[a.level] || !isPair(a.summary) || !isUrl(a.source)
      || !a.companies.every((id) => companies.has(id))) fail('application ' + a.id)
  }
  for (const p of d.protocols) {
    seen('p-' + p.id)
    if (!p.name || !evidence[p.kind] || !isPair(p.summary) || !isUrl(p.source) || !p.companies.every((id) => companies.has(id))
      || !p.steps.length || !p.steps.every((s) => steps[s]) || !(p.more || []).every(isUrl)) fail('protocol ' + p.id)
  }
  for (const x of d.deals) {
    seen(x.id)
    if (!companies.has(x.company) || !/^\d{4}-\d{2}-\d{2}$/.test(x.announced) || !/^[A-Z]{3}$/.test(x.currency) || !isUrl(x.source)) fail('deal ' + x.id)
  }
  return d
}
