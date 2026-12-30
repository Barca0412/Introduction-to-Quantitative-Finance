// What readers ask us to build (RequestForm.vue): their own requests, from the account service
// (agent/account.mjs, /account/api/requests) or, in the local preview, from this tab's storage.
import { api, auth, failed, previewEnabled, previewRead, previewWrite } from '../../auth.js'
import { track } from '../../analytics.js'

export const KINDS = [
  ['pack', '一个研究方向的整套技能', 'A full set of skills for a research area'],
  ['method', '一个具体方法', 'One method'],
  ['data', '一类数据', 'A kind of data'],
  ['other', '其他', 'Something else'],
]
// Two more kinds, offered only on the personal page's "意见与需求" (RequestForm.vue, inline): about the site itself.
export const SITE_KINDS = [
  ['issue', '网站问题', 'A problem with the site'],
  ['idea', '改进建议', 'A suggestion'],
]
export const STATUSES = {
  received: ['已收到', 'Received'], reviewing: ['评估中', 'In review'], scheduled: ['已排期', 'Scheduled'],
  live: ['已上线', 'Live'], declined: ['暂不做', 'Not planned'],
}
export const TEXT_MAX = 300
export const REF_MAX = 500
export const SHOWN = 5

/** The day of a request as the list shows it: 今天, 1 月 26 日, or with the year when it is another year. */
export function requestDay(iso, lang, now = Date.now()) {
  const at = new Date(iso), today = new Date(now)
  if (Number.isNaN(at.getTime())) return ''
  const same = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
  if (same(at, today)) return lang === 'zh' ? '今天' : 'Today'
  const year = at.getFullYear() !== today.getFullYear()
  if (lang === 'zh') return (year ? at.getFullYear() + ' 年 ' : '') + (at.getMonth() + 1) + ' 月 ' + at.getDate() + ' 日'
  return at.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(year && { year: 'numeric' }) })
}

// ---- local preview: the same rules, kept in this tab ----
const key = () => 'requests:' + String(auth.user?.email || '').toLowerCase()
const clean = (value, limit) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, limit)
const demo = {
  list: () => previewRead(key()) || [],
  save: (list) => previewWrite(key(), list),
  create({ text, kind, ref }) {
    const list = demo.list(), now = new Date().toISOString()
    const twin = list.find((r) => r.text === clean(text, TEXT_MAX))
    if (twin) return { ok: true, request: twin, duplicate: true }
    if (list.filter((r) => r.created_at.slice(0, 10) === now.slice(0, 10)).length >= 5) return { ok: false, error: 'requestDaily' }
    const request = { id: 'rq_' + Math.random().toString(16).slice(2, 10), created_at: now, updated_at: now, text: clean(text, TEXT_MAX), kind: kind || 'other', ref: clean(ref, REF_MAX),
      status: 'received', reason: '', reply: '', skill_ids: [], skill_name: '', live_url: '' }
    demo.save([request, ...list])
    return { ok: true, request }
  },
  update({ id, text, kind, ref }) {
    const list = demo.list(), at = list.find((r) => r.id === id)
    if (!at || at.status !== 'received') return { ok: false, error: 'requestLocked' }
    Object.assign(at, { text: clean(text, TEXT_MAX), kind: kind || 'other', ref: clean(ref, REF_MAX), updated_at: new Date().toISOString() })
    demo.save(list)
    return { ok: true, request: at }
  },
  withdraw(id) {
    const list = demo.list(), at = list.find((r) => r.id === id)
    if (!at || at.status !== 'received') return { ok: false, error: 'requestLocked' }
    demo.save(list.filter((r) => r.id !== id))
    return { ok: true }
  },
}

async function call(path, body) {
  try {
    const answer = await api(path, body)
    return answer.status === 200 ? { ok: true, ...answer } : failed(answer)
  } catch { return { ok: false, error: 'serviceDown' } }
}
/** { ok, requests } newest first. */
export async function listRequests() { return previewEnabled ? { ok: true, requests: demo.list() } : call('/requests') }
/** { ok, request, duplicate? }: `duplicate` when the same words were sent within a day and that request is returned instead. */
export async function createRequest(fields) {
  const answer = previewEnabled ? demo.create(fields) : await call('/requests', fields)
  if (answer.ok && !answer.duplicate) track('request-sent', { kind: String(fields.kind || 'other').slice(0, 20) })
  return answer
}
export async function updateRequest(fields) { return previewEnabled ? demo.update(fields) : call('/requests/update', fields) }
export async function withdrawRequest(id) { return previewEnabled ? demo.withdraw(id) : call('/requests/withdraw', { id }) }
