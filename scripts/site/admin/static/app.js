// The admin dashboard page. Everything comes from one snapshot (collect.py), fetched after login.
// Data is only ever put on the page as text (textContent), never as HTML: page titles, readers'
// feedback and referrers come from outside.
'use strict'

const $ = (sel) => document.querySelector(sel)
// real: show visitor figures without automated browsers and 1-second visitors (collect.py, real_visitors)
const S = { snap: null, tab: 'overview', period: '30', cardPeriod: '7d', real: localStore('admin-real') !== '0',
  site: localStore('admin-site') || 'all' } // which site the 栏目 and 热门页面 cards count: all, zh or en
const TABS = [
  ['overview', '概览'], ['subscribe', '订阅'], ['readers', '读者'], ['visitors', '访客'],
  ['paths', '停留与轨迹'], ['reading', '阅读'], ['ai', 'AI 与 Agent'], ['ops', '运维'],
]
// neutral lines, told apart by shade and by dash: black, light gray, mid-gray dashed
const COLORS = ['var(--s1)', 'var(--s2)', 'var(--s3)']
const DASH = [null, null, '5 4']

function localStore(key, value) {
  try {
    if (value === undefined) return localStorage.getItem(key)
    localStorage.setItem(key, value)
  } catch { /* storage blocked: the choice lasts until the page is reloaded */ }
  return null
}

// ---------------------------------------------------------------- tiny DOM helpers
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue
    if (k === 'class') el.className = v
    else if (k === 'text') el.textContent = v
    else if (k === 'style') el.style.cssText = v // CSSOM: allowed by the page's CSP, a style attribute is not
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v)
    else el.setAttribute(k, v === true ? '' : v)
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)))
  }
  return el
}
const svg = (tag, attrs) => {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, v)
  return el
}
const num = (n) => (n == null ? '—' : Number(n).toLocaleString('zh-CN'))
const pctText = (n) => (n == null ? '—' : `${n}%`)
const dur = (s) => {
  if (s == null) return '—'
  if (s < 60) return `${s} 秒`
  const m = Math.floor(s / 60)
  return m < 60 ? `${m} 分 ${s % 60} 秒` : `${Math.floor(m / 60)} 小时 ${m % 60} 分`
}
const bj = (iso, withDate = true) => {
  if (!iso) return '—'
  const d = new Date(iso)
  if (isNaN(d)) return iso
  const p = (x) => String(x).padStart(2, '0')
  const b = new Date(d.getTime() + 8 * 3600e3)
  const t = `${p(b.getUTCHours())}:${p(b.getUTCMinutes())}`
  return withDate ? `${p(b.getUTCMonth() + 1)}-${p(b.getUTCDate())} ${t}` : t
}
const ago = (iso) => {
  if (!iso) return '—'
  const m = Math.round((Date.now() - new Date(iso)) / 60000)
  if (m < 1) return '刚刚'
  if (m < 60) return `${m} 分钟前`
  if (m < 48 * 60) return `${Math.round(m / 60)} 小时前`
  return `${Math.round(m / 1440)} 天前`
}

// ---------------------------------------------------------------- building blocks
function card(title, opts, ...body) {
  const o = opts || {}
  return h('div', { class: 'card' + (o.full ? ' full' : '') },
    h('div', { class: 'head' }, h('h3', { text: title }), o.src ? h('span', { class: 'src', text: o.src }) : null),
    ...body,
    o.note ? h('p', { class: 'note', text: o.note }) : null,
    o.umami ? h('p', { class: 'note' }, h('a', { href: umamiLink(o.umami), target: '_blank', rel: 'noopener', text: '到 Umami 里看明细' })) : null)
}
function umamiLink(section) {
  const s = S.snap || {}
  return `${s.umami_url || 'https://analysis.hfthnu.com'}/websites/${s.website_id || ''}${section === true ? '' : '/' + section}`
}
function tile(label, value, opts) {
  const o = opts || {}
  const t = h('div', { class: 'tile' + (value == null && !o.text ? ' na' : '') + (o.cls ? ' ' + o.cls : '') },
    h('div', { class: 'k', text: label }),
    h('div', { class: 'v', text: o.text != null ? o.text : value == null ? (o.na || '拿不到') : o.fmt ? o.fmt(value) : num(value) }))
  if (o.before !== undefined) t.append(delta(value, o.before, o.lowerIsBetter, o.vs))
  else if (o.sub) t.append(h('div', { class: 'd', text: o.sub }))
  return t
}
// vs: what `before` is; for 今天 it is yesterday up to the same time
function delta(now, before, lowerIsBetter, vs) {
  const what = vs || '上一时段'
  const d = h('div', { class: 'd' })
  if (now == null || before == null) { d.textContent = `${what}：—`; return d }
  if (before === 0) { d.textContent = `${what} ${num(before)}`; return d }
  const ch = Math.round(((now - before) / before) * 100)
  const good = lowerIsBetter ? ch < 0 : ch > 0
  d.append(`比${what} `, h('span', { class: ch === 0 ? '' : good ? 'up' : 'down', text: `${ch > 0 ? '+' : ''}${ch}%` }))
  return d
}
function bars(rows, opts) {
  const o = opts || {}
  const limit = o.limit || 10
  if (!rows || !rows.length) return h('p', { class: 'empty', text: o.empty || '这段时间没有' })
  const max = Math.max(...rows.map((r) => r[1]), 1)
  const total = o.share ? rows.reduce((a, r) => a + r[1], 0) : 0
  const ul = h('ul', { class: 'bars' + (o.cls ? ' ' + o.cls : '') })
  const render = (n) => {
    ul.replaceChildren(...rows.slice(0, n).map((r) => h('li', { title: String(r[2] || r[0]) },
      h('span', { class: 'lab' }, o.label ? o.label(r) : String(r[0])),
      h('span', { class: 'num', text: num(r[1]) + (o.share ? `（${Math.round((100 * r[1]) / total)}%）` : '') + (o.suffix ? o.suffix(r) : '') }),
      h('span', { class: 'track' }, h('span', { class: 'fill', style: `width:${(100 * r[1]) / max}%` })))))
  }
  render(limit)
  const wrap = h('div', {}, ul)
  if (rows.length > limit) {
    let open = false
    const btn = h('button', { class: 'link more', text: `展开全部 ${rows.length} 项`, onclick: () => {
      open = !open; render(open ? rows.length : limit); btn.textContent = open ? '收起' : `展开全部 ${rows.length} 项`
    } })
    wrap.append(btn)
  }
  return wrap
}
function table(cols, rows, opts) {
  const o = opts || {}
  if (!rows || !rows.length) return h('p', { class: 'empty', text: o.empty || '没有' })
  return h('div', { class: 'scroll' }, h('table', {},
    h('thead', {}, h('tr', {}, ...cols.map((c) => h('th', { class: c.n ? 'n' : null, text: c.t })))),
    h('tbody', {}, ...rows.map((r) => h('tr', {}, ...cols.map((c) => {
      const v = c.f(r)
      return h('td', { class: [c.n ? 'n' : '', c.nw ? 'nw' : ''].join(' ').trim() || null }, v instanceof Node ? v : v == null ? '—' : String(v))
    }))))))
}
function seg(options, current, onPick) {
  return h('div', { class: 'seg', role: 'group' }, ...options.map(([k, label]) =>
    h('button', { 'aria-pressed': String(k === current), text: label, onclick: () => onPick(k) })))
}
function sourceNote(name) {
  const s = ((S.snap || {}).sources || {})[name]
  if (!s) return null
  if (s.error) return h('p', { class: 'err', text: `这部分数据这次没取到（${s.error}）` + (s.at ? `，下面是 ${bj(s.at)} 的结果` : '') })
  return null
}

// a search box with a magnifier, like the one in the ModelMust admin
function searchBox(placeholder, onInput, value) {
  const icon = svg('svg', { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'aria-hidden': 'true' })
  icon.append(svg('circle', { cx: 11, cy: 11, r: 7 }), svg('path', { d: 'm20 20-3.5-3.5' }))
  return h('label', { class: 'search' }, icon, h('input', { type: 'search', placeholder, 'aria-label': placeholder, value: value || null, oninput: (e) => onInput(e.target.value) }))
}

// A dropdown drawn by the page (a button and a list) instead of the browser's own select, so it
// looks the same everywhere. Keyboard: arrows move, Enter or Space picks, Escape closes.
function dropdown(label, options, value, onPick) {
  let current = value
  let active = 0
  const text = h('span', {})
  const chev = svg('svg', { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'aria-hidden': 'true' })
  chev.append(svg('path', { d: 'm6 9 6 6 6-6' }))
  const btn = h('button', { type: 'button', class: 'dd-btn', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-label': label }, text, chev)
  const list = h('ul', { role: 'listbox', 'aria-label': label })
  const wrap = h('div', { class: 'dd' }, btn, h('div', { class: 'dd-panel' }, list))
  const items = options.map(([k, t], i) => {
    const ck = svg('svg', { class: 'ck', width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'aria-hidden': 'true' })
    ck.append(svg('path', { d: 'M20 6 9 17l-5-5' }))
    return h('li', { role: 'option', onclick: () => pick(i), onmousemove: () => { active = i; paint() } }, ck, h('span', { text: t }))
  })
  list.replaceChildren(...items)
  const paint = () => {
    items.forEach((li, i) => {
      li.setAttribute('aria-selected', String(options[i][0] === current))
      li.classList.toggle('active', i === active)
    })
    text.textContent = (options.find(([k]) => k === current) || options[0])[1]
  }
  const open = (yes) => {
    wrap.classList.toggle('open', yes)
    btn.setAttribute('aria-expanded', String(yes))
    if (yes) { active = Math.max(0, options.findIndex(([k]) => k === current)); paint() }
  }
  const pick = (i) => { current = options[i][0]; open(false); paint(); btn.focus(); onPick(current) }
  btn.addEventListener('click', () => open(!wrap.classList.contains('open')))
  btn.addEventListener('keydown', (e) => {
    const isOpen = wrap.classList.contains('open')
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!isOpen) return open(true)
      active = (active + (e.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length
      paint()
    } else if ((e.key === 'Enter' || e.key === ' ') && isOpen) { e.preventDefault(); pick(active) }
    else if (e.key === 'Escape') open(false)
  })
  wrap.closeMenu = () => open(false)
  paint()
  return wrap
}

// one listener for every dropdown on the page: a click anywhere else closes it
document.addEventListener('click', (e) => {
  document.querySelectorAll('.dd.open').forEach((dd) => { if (!dd.contains(e.target) && dd.closeMenu) dd.closeMenu() })
})

// line chart with a crosshair and a tooltip; series = [{name, values}], one y-axis
// Line chart drawn at the width it is shown at, so the axis text stays 11px whatever the card's
// width; one y-axis; a crosshair and a tooltip on hover. series = [{name, values}].
function lineChart(labels, series, opts) {
  const o = opts || {}
  const legend = series.length > 1
    ? h('div', { class: 'legend' }, ...series.map((s, si) => h('span', {}, h('i', { style: `border-top-color:${s.color || COLORS[si]};border-top-style:${s.dash || DASH[si] ? 'dashed' : 'solid'}` }), s.name)))
    : null
  const box = h('div', {})
  const wrap = h('div', { class: 'chart' }, legend, box)
  let drawnAt = 0
  const draw = () => {
    const W = Math.round(box.clientWidth)
    if (!W || W === drawnAt) return
    drawnAt = W
    box.replaceChildren(plot(labels, series, W, o.height || (W < 500 ? 160 : 200), o.label, o))
  }
  CHARTS.push(draw)
  return wrap
}
const CHARTS = []
window.addEventListener('resize', () => { clearTimeout(window.__rs); window.__rs = setTimeout(() => CHARTS.forEach((d) => d()), 120) })

function plot(labels, series, W, H, label, o) {
  const L = 40, R = 12, T = 10, B = 22
  const all = series.flatMap((s) => s.values).filter((v) => v != null)
  const max = Math.max(1, ...all)
  const step = niceStep(max)
  const top = Math.ceil(max / step) * step
  const x = (i) => L + (labels.length < 2 ? 0 : (i * (W - L - R)) / (labels.length - 1))
  const y = (v) => T + (H - T - B) * (1 - v / top)
  const root = svg('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': label || series.map((s) => s.name).join('、') })
  for (let v = 0; v <= top; v += step) {
    root.append(svg('line', { class: 'grid-line', x1: L, x2: W - R, y1: y(v), y2: y(v) }))
    const t = svg('text', { class: 'axis', x: L - 8, y: y(v) + 4, 'text-anchor': 'end' }); t.textContent = num(v); root.append(t)
  }
  if (o && o.every) { // a label every few points (hours: 00:00, 03:00, ...), not spread evenly
    const every = o.every * (W < 500 ? 2 : 1)
    for (let i = 0; i < labels.length; i += every) {
      const t = svg('text', { class: 'axis', x: x(i), y: H - 4, 'text-anchor': i === 0 ? 'start' : 'middle' })
      t.textContent = labels[i]; root.append(t)
    }
  } else {
    const ticks = Math.min(W < 500 ? 4 : 7, labels.length)
    for (let k = 0; k < ticks; k++) {
      const i = Math.round((k * (labels.length - 1)) / Math.max(1, ticks - 1))
      const t = svg('text', { class: 'axis', x: x(i), y: H - 4, 'text-anchor': k === 0 ? 'start' : k === ticks - 1 ? 'end' : 'middle' })
      t.textContent = String(labels[i]).slice(5); root.append(t)
    }
  }
  series.forEach((s, si) => {
    // a missing value (no data counted yet that day) breaks the line instead of dropping to zero
    let d = '', pen = false
    s.values.forEach((v, i) => {
      if (v == null) { pen = false; return }
      d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`
      pen = true
    })
    const path = svg('path', { class: 'series', d, stroke: s.color || COLORS[si] })
    if (s.dash || DASH[si]) path.setAttribute('stroke-dasharray', s.dash || DASH[si])
    root.append(path)
  })
  const cross = svg('line', { class: 'cross', y1: T, y2: H - B, visibility: 'hidden' })
  const dots = series.map((s, si) => svg('circle', { r: 4, fill: s.color || COLORS[si], stroke: '#fff', 'stroke-width': 2, visibility: 'hidden' }))
  root.append(cross, ...dots)
  const hit = svg('rect', { x: L, y: 0, width: W - L - R, height: H, fill: 'transparent' })
  root.append(hit)
  const tip = $('#tip')
  hit.addEventListener('mousemove', (ev) => {
    const bb = root.getBoundingClientRect()
    const px = ((ev.clientX - bb.left) / bb.width) * W
    const i = Math.max(0, Math.min(labels.length - 1, Math.round(((px - L) / (W - L - R)) * (labels.length - 1))))
    cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); cross.setAttribute('visibility', 'visible')
    dots.forEach((dot, si) => {
      const v = series[si].values[i]
      if (v == null) return dot.setAttribute('visibility', 'hidden')
      dot.setAttribute('cx', x(i)); dot.setAttribute('cy', y(v)); dot.setAttribute('visibility', 'visible')
    })
    tip.replaceChildren(h('div', { text: labels[i] }), ...series.map((s) => h('div', { text: `${s.name}：${s.values[i] == null ? '没有数据' : num(s.values[i])}` })))
    tip.hidden = false
    tip.style.left = Math.min(window.innerWidth - 200, ev.clientX + 12) + 'px'
    tip.style.top = ev.clientY + 12 + 'px'
  })
  hit.addEventListener('mouseleave', () => {
    tip.hidden = true; cross.setAttribute('visibility', 'hidden'); dots.forEach((dot) => dot.setAttribute('visibility', 'hidden'))
  })
  return root
}
function niceStep(max) {
  const raw = max / 4
  const p = Math.pow(10, Math.floor(Math.log10(raw)))
  const m = raw / p
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p
}

// ---------------------------------------------------------------- pages
const V = () => { const v = (S.snap || {}).visitors; return S.real && v && v.real ? v.real : v }
const RT = () => { const r = (S.snap || {}).realtime; return S.real && r && r.real ? r.real : r }

// Which visitors the figures count: real ones (the default) or all of them.
function realSwitch() {
  const v = (S.snap || {}).visitors
  if (!v || !v.real) return null
  return seg([['real', '真实访客'], ['all', '全部访客']], S.real ? 'real' : 'all', (k) => { S.real = k === 'real'; localStore('admin-real', S.real ? '1' : '0'); render() })
}
function realNote() {
  const v = (S.snap || {}).visitors
  const f = v && v.real && v.real.filter
  if (!f) return null
  const text = S.real
    ? `真实访客：近 ${v.real.all_time.window_days} 天共 ${num(f.all)} 人，去掉 ${num(f.automated)} 个自动程序（${f.setups.join('；')}。这几种配置有几千个访客完全相同，几乎都不是人），再去掉每次访问都不超过 ${f.min_seconds} 秒的 ${num(f.short)} 人，剩 ${num(f.kept)} 人。只看一页、没有别的动作的访问算不出时长，也算作 ${f.min_seconds} 秒内，所以这个数偏少。`
    : `全部访客：只扣掉了 Exa 机器人，里面还有大量自动程序。切到「真实访客」看去掉它们以后的数。`
  return h('p', { class: 'note', text })
}
// S.period: '1' is today (Beijing, from 0:00), the others the last 7, 30 or 90 days
const T = () => { const v = V(); return v && v.tables ? v.tables[S.period] || (S.period === '1' ? null : v.tables['30']) : null }
const TODAY = () => S.period === '1'
const periodText = () => (TODAY() ? '今天' : `近 ${S.period} 天`)

function periodSwitch(visitors) {
  return [h('div', { class: 'row' }, h('span', { class: 'note', text: '统计时段' }),
    seg([['1', '今天'], ['7', '近 7 天'], ['30', '近 30 天'], ['90', '近 90 天']], S.period, (k) => { S.period = k; render() }), visitors ? realSwitch() : null),
  visitors ? realNote() : null]
}
// A page with no table for the period: a summary from before 今天 was added (up to 10 minutes after an update)
function noTable() {
  const v = V()
  if (TODAY() && v && v.tables) return [sourceNote('umami'), ...periodSwitch(true), h('p', { class: 'empty', text: '「今天」的数据要等下一次从 Umami 取数，最多 10 分钟。' })]
  return [sourceNote('umami') || h('p', { class: 'empty', text: 'Umami 的数据拿不到' })]
}
const hourTick = (hr) => `${String(hr).padStart(2, '0')}:00`
// Today by the hour, with yesterday's same hour as a dashed line
function hourlyChart(rows, series) {
  return lineChart(rows.map((r) => hourTick(r.hour)), series, { every: 3 })
}
const umamiSrc = () => (S.real && V() && V().filter ? 'Umami，真实访客' : 'Umami，扣掉 Exa')

function lightsBlock() {
  const ls = (S.snap || {}).lights || []
  const icon = { ok: '✓', warn: '!', bad: '✕', unknown: '?' }
  return h('div', { class: 'lights' }, ...ls.map((l) => h('div', { class: 'light ' + l.level },
    h('span', { class: 'dot', 'aria-hidden': 'true', text: icon[l.level] || '?' }),
    h('div', {}, h('b', { text: `${l.label}：${{ ok: '正常', warn: '注意', bad: '有问题', unknown: '查不到' }[l.level] || ''}` }), h('span', { text: l.text })))))
}

function pageOverview() {
  const s = S.snap
  const v = V()
  const p = S.cardPeriod
  const cards = v && v.cards ? v.cards[p] : null
  const ai = s.ai && s.ai.periods ? s.ai.periods[{ today: 'today', '7d': '7', '30d': '30' }[p]] : null
  const sub = s.subscribe && s.subscribe.periods ? s.subscribe.periods[p] : null
  const ag = s.agent && s.agent.totals ? s.agent.totals : null
  const acc = s.ops ? s.ops.accounts : null  // site sign-in (12-29): the account service's count
  const rt = RT()
  const out = [h('h2', { text: '现在' }), lightsBlock()]
  out.push(h('div', { class: 'tiles', style: 'margin-top:12px' },
    tile('此刻在看（5 分钟内）', rt ? rt.online : null, { sub: rt ? `近 30 分钟 ${num(rt.last_30_min)} 人` : '' }),
    tile(S.real && v && v.filter ? '累计真实访客' : '累计访客', v && v.all_time ? v.all_time.visitors : null, { sub: v && v.all_time ? (S.real && v.filter ? `近 ${v.all_time.window_days} 天，自 ${v.all_time.since} 起` : `自 ${v.all_time.since} 起，已扣掉 Exa 机器人`) : '' }),
    tile('订阅读者', s.subscribe ? s.subscribe.counts.subscribed : null, { sub: s.subscribe ? `另有 ${s.subscribe.counts.pending} 人待确认` : '' }),
    tile('注册账号', acc ? acc.accounts : null, { sub: acc && acc.new && acc.new.today != null ? `今天新增 ${num(acc.new.today)}` : '网站登录 12-29 上线；测试站的账号也算' }),
    tile('GitHub Star', s.ops && s.ops.github ? s.ops.github.stars : null)))
  if (rt && rt.people && rt.people.length) {
    out.push(card('最近 30 分钟有人在看', { src: 'Umami', umami: 'realtime' },
      table([{ t: '时间', nw: true, f: (r) => bj(r.at, false) }, { t: '页面', f: (r) => r.title || r.page }, { t: '地区', f: (r) => r.place }, { t: '设备', f: (r) => r.device }], rt.people.slice(0, 8))))
  }
  out.push(h('div', { class: 'row' }, h('h2', { text: '这段时间', style: 'margin:18px 12px 0 0' }),
    seg([['today', '今天'], ['7d', '近 7 天'], ['30d', '近 30 天']], p, (k) => { S.cardPeriod = k; render() }), realSwitch()), realNote())
  const now = cards ? cards.now : null, before = cards && cards.before ? cards.before : null
  const vs = p === 'today' ? '昨天同一时间' : undefined
  out.push(h('div', { class: 'tiles' },
    tile('访客', now && now.visitors, { vs, before: before && before.visitors }),
    tile('页面浏览', now && now.pageviews, { vs, before: before && before.pageviews }),
    tile('访问次数', now && now.visits, { vs, before: before && before.visits }),
    tile('只看一页就走', now && now.bounce_rate, { fmt: pctText, vs, before: before && before.bounce_rate, lowerIsBetter: true }),
    tile('AI 读取', ai && ai.requests, { vs, before: ai && ai.before }),
    tile('其中有人让 AI 来读', ai && ai.user_requests, { vs, before: ai && ai.before_user }),
    tile('新订阅', sub && sub.signups, { vs, before: sub && sub.before.signups }),
    tile('新确认', sub && sub.confirmed, { vs, before: sub && sub.before.confirmed }),
    tile('退订', sub && sub.unsubscribed, { vs, before: sub && sub.before.unsubscribed, lowerIsBetter: true }),
    tile('新注册账号', acc && acc.new ? acc.new[p] : null, { na: acc && acc.since ? '还没记满' : '拿不到',
      sub: acc && acc.new && acc.new[p] == null && acc.since ? `看板从 ${acc.since.slice(5)} 起每天记一次账号数` : '' }),
    tile('Agent 调用', ag && ag.calls, { na: '未接入', sub: ag ? `近 ${s.agent.period.days} 天` : '' })))
  const grid = h('div', { class: 'grid wide' })
  if (p === 'today' && v && v.hourly && v.hourly.length) {
    const hr = v.hourly
    grid.append(card('今天每小时的访客', { src: umamiSrc(), umami: true, note: '北京时间；虚线是昨天同一小时。' },
      hourlyChart(hr, [{ name: '访客', values: hr.map((r) => r.visitors) }, { name: '昨天同一小时', values: hr.map((r) => r.y_visitors), dash: '5 4' }])))
  } else if (v && v.daily) {
    const d = v.daily.slice(-30)
    grid.append(card('近 30 天的访客', { src: umamiSrc(), umami: true },
      lineChart(d.map((r) => r.day), [{ name: '访客', values: d.map((r) => r.visitors) }])))
  }
  if (p === 'today' && s.ai && s.ai.hourly && s.ai.hourly.length) {
    const hr = s.ai.hourly
    grid.append(card('今天每小时的 AI 读取', { src: 'nginx 日志', note: '北京时间；虚线是昨天同一小时的 AI 爬虫。' },
      hourlyChart(hr, [{ name: 'AI 爬虫', values: hr.map((r) => r.crawler) }, { name: '有人让 AI 来读', values: hr.map((r) => r.user) },
        { name: '昨天同一小时的 AI 爬虫', values: hr.map((r) => r.y_crawler) }])))
  } else if (s.ai && s.ai.daily) {
    const d = s.ai.daily.slice(-30)
    grid.append(card('近 30 天的 AI 读取', { src: 'nginx 日志' },
      lineChart(d.map((r) => r.day), [{ name: 'AI 爬虫', values: d.map((r) => r.crawler) }, { name: '有人让 AI 来读', values: d.map((r) => r.user) }])))
  }
  out.push(grid)
  return out
}

function pageSubscribe() {
  const s = S.snap.subscribe
  if (!s) return [sourceNote('subscribe') || h('p', { class: 'empty', text: '订阅数据拿不到' })]
  const out = [sourceNote('subscribe')]
  out.push(h('div', { class: 'tiles' },
    tile('已订阅', s.counts.subscribed), tile('待确认', s.counts.pending, { sub: `其中 ${s.waiting_for_mail} 人还没收到确认信` }),
    tile('已退订', s.counts.unsubscribed),
    tile('可以发提醒', s.can_remind, { sub: `确认信发出满 ${s.remind_after_days} 天、没提醒过` }),
    tile('今天的发信', s.mail_today.recipients, { sub: `个收件人，上限 ${s.mail_today.limit}；共 ${s.mail_today.mails} 封` })))

  // the reader list, filterable
  const filt = S.readerFilter || (S.readerFilter = { status: 'all', lang: 'all', q: '' }) // kept across the once-a-minute refresh
  if (!filt.lang) filt.lang = 'all'
  const holder = h('div', {})
  const draw = () => {
    const q = filt.q.trim().toLowerCase()
    const rows = s.readers.filter((r) => (filt.status === 'all' || r.status === filt.status) && (filt.lang === 'all' || r.lang === filt.lang) &&
      (!q || r.email.toLowerCase().includes(q) || r.school.toLowerCase().includes(q)))
    holder.replaceChildren(table([
      { t: '邮箱', f: (r) => r.email },
      { t: '学校', f: (r) => r.school },
      { t: '状态', f: (r) => h('span', { class: 'tag ' + r.status, text: { subscribed: '已订阅', pending: '待确认', unsubscribed: '已退订' }[r.status] }) },
      { t: '关心的方向', f: (r) => r.topics },
      { t: '周报语言', nw: true, f: (r) => ({ zh: '中文', en: '英文' }[r.lang] || r.lang) },
      { t: '订阅页面', nw: true, f: (r) => ({ zh: '中文站', en: '英文站' }[r.page_lang] || '—') },
      { t: '订阅时间', nw: true, f: (r) => bj(r.created_at) },
      { t: '确认信发出', nw: true, f: (r) => (r.waiting_for_mail ? '还没发' : bj(r.confirm_sent_at)) },
      { t: '确认时间', nw: true, f: (r) => bj(r.confirmed_at) },
      { t: '提醒', nw: true, f: (r) => (r.reminded_at ? bj(r.reminded_at) : r.can_remind ? '可以提醒' : '—') },
      { t: '待确认', n: true, f: (r) => (r.pending_days == null ? '' : `${r.pending_days} 天`) },
    ], rows, { empty: '没有符合条件的读者' }))
  }
  const search = searchBox('搜邮箱或学校', (q) => { filt.q = q; draw() }, filt.q)
  const cnt = (k) => s.readers.filter((r) => r.status === k).length
  const status = dropdown('状态', [['all', `全部（${s.readers.length}）`], ['subscribed', `已订阅（${cnt('subscribed')}）`],
    ['pending', `待确认（${cnt('pending')}）`], ['unsubscribed', `已退订（${cnt('unsubscribed')}）`]], filt.status, (k) => { filt.status = k; draw() })
  const lcnt = (k) => s.readers.filter((r) => r.lang === k).length
  const lang = dropdown('周报语言', [['all', '全部语言'], ['zh', `中文（${lcnt('zh')}）`], ['en', `英文（${lcnt('en')}）`]], filt.lang, (k) => { filt.lang = k; draw() })
  draw()
  // charts first; the list of addresses goes at the very end of the page
  const readerList = h('div', { class: 'grid' }, card(`读者（${s.readers.length} 个邮箱）`, { full: true, src: '订阅库', note: '发提醒信、补发确认信、发周报，仍然在服务器上用命令行做；看板只看不发。「订阅页面」从 12 月 22 日起才记，之前订阅的是「—」，周报语言都是中文。' }, h('div', { class: 'filters' }, search, status, lang), holder))

  const grid = h('div', { class: 'grid' })
  const g = s.growth.slice(-90)
  grid.append(card('人数变化', { full: true, src: '订阅库', note: '每天结束时的人数。' },
    lineChart(g.map((r) => r.day), [{ name: '已订阅', values: g.map((r) => r.subscribed) }, { name: '待确认', values: g.map((r) => r.pending) }, { name: '已退订', values: g.map((r) => r.unsubscribed) }])))
  if (s.langs) {
    grid.append(card('按周报语言', { src: '订阅库', note: '读者订阅时自己选的周报语言。' }, table([
      { t: '语言', f: (r) => r.lang }, { t: '已订阅', n: true, f: (r) => r.subscribed }, { t: '待确认', n: true, f: (r) => r.pending },
      { t: '已退订', n: true, f: (r) => r.unsubscribed }], s.langs, { empty: '还没有读者' })))
    grid.append(card('在哪个站订阅的', { src: '订阅库', note: '只算已订阅和待确认的读者；12 月 22 日以前订阅的没有记录。' }, bars(s.page_langs)))
  }
  if (s.source_pages) {
    grid.append(card('从哪个页面订阅的', { src: '订阅库', note: '订阅框所在的页面。只算已订阅和待确认的读者；12 月 23 日以前订阅的没有记录。' }, bars(s.source_pages)))
    grid.append(card('订阅框怎么打开的', { src: '订阅库', note: '读者点的是哪个按钮，或者订阅框自己弹出来。' }, bars(s.sources)))
  }
  grid.append(card('读者来自哪里', { src: '按邮箱后缀认学校' }, bars(s.schools)))
  grid.append(card('读者选的方向', { src: '订阅库', note: '只算已订阅和待确认的读者。' }, bars(s.topics)))
  const t = T()
  const fun = t ? t.funnels.find((f) => f.name === '订阅框') : null
  const db = (s.signup_funnel || {})[String(S.period)]
  if (db) {
    // the first two steps are Umami events (visitors, no addresses); the rest are rows in the readers' database
    const steps = [...(fun ? fun.steps.slice(0, 2).map((st) => [st.step, st.n]) : []),
      ['新的订阅记录', db.signups], ['确认信发出', db.confirm_sent], ['点了确认', db.confirmed]]
    grid.append(card(`订阅漏斗（${periodText()}）`, { full: true, src: 'Umami 事件 + 订阅库', note: '前两步是 Umami 里的访客数，只计数、不记个人信息；后三步是订阅库里这段时间发生的数，同一个人可能跨了时段（例如上周提交、这周确认）。' },
      bars(steps, { cls: 'funnel' })))
  }
  if (fun) grid.append(card(`订阅框转化（${periodText()}）`, { src: 'Umami 事件', umami: 'events', note: '同一位访客在这段时间里先后做到哪一步。最后一步只算在订阅框上等到确认的人；在别的设备点确认的不在这里，看上面的「新确认」。' }, funnel(fun.steps)))
  for (const site of ['中文站', '英文站']) {
    const f = t ? t.funnels.find((x) => x.name === `订阅框（${site}）`) : null
    if (f) grid.append(card(`订阅框转化 · ${site}（${periodText()}）`, { src: 'Umami 事件', umami: 'events', note: site === '英文站' ? '订阅框出现在 /en/ 开头的页面上。' : '订阅框出现在中文页面上。' }, funnel(f.steps)))
  }
  out.push(grid)

  out.push(h('h2', { text: '每期周报' }))
  out.push(h('div', { class: 'grid wide' }, ...(s.issues.length ? s.issues.map((i) => card(i.week, { src: i.first_sent_at ? `第一封 ${bj(i.first_sent_at)}` : '' },
    h('div', { class: 'tiles' }, tile('发出', i.sent), tile('被拒', i.failed), tile('不确定', i.unknown),
      tile('打开的读者', i.readers_opened == null ? null : i.readers_opened, { sub: i.sent ? `占 ${Math.round((100 * (i.readers_opened || 0)) / i.sent)}%；其中 ${i.readers_opened_own || 0} 人有自己邮件程序的打开` : '' }),
      tile('打开次数', i.opens == null ? null : i.opens),
      tile('点了链接的读者', i.readers_clicked, { sub: i.sent ? `占 ${Math.round((100 * i.readers_clicked) / i.sent)}%` : '' }),
      tile('点击次数', i.clicks)),
    i.open_proxies && i.open_proxies.length ? h('p', { class: 'note', text: `邮箱服务代取图片的读者：${i.open_proxies.map((r) => `${r[0]} ${r[1]} 人`).join('，')}。苹果邮件会在收信时预先加载图片，不管有没有打开；Gmail 打开时经它自己的服务器取图，IP 是 Google 的。QQ、163 等邮箱常默认不显示外部图片，这些读者打开了也记不到。` }) : null,
    bars(i.links.map((l) => [l.text, l.readers, l.url]), { label: (r) => r[0], suffix: () => ' 人', empty: '还没有人点' }),
    i.by_reader.length ? h('details', {}, h('summary', { text: `每位读者点了什么（${i.by_reader.length} 人）` }),
      table([{ t: '读者', f: (r) => r.email }, { t: '点了', f: (r) => r.links.map((l) => `${bj(l.at)} ${l.text}`).join('\n') }], i.by_reader)) : null,
    i.opened_by && i.opened_by.length ? h('details', {}, h('summary', { text: `谁打开了（${i.opened_by.length} 人）` }),
      table([{ t: '读者', f: (r) => r.email }, { t: '第一次', nw: true, f: (r) => bj(r.first_at) }, { t: '最近一次', nw: true, f: (r) => bj(r.last_at) },
        { t: '次数', n: true, f: (r) => r.n }], i.opened_by)) : null,
    i.gateway_checks ? h('p', { class: 'note', text: `另有 ${i.gateway_checks} 次像是邮箱安全检查在逐条打开链接，没算进去。` }) : null))
    : [h('p', { class: 'empty', text: '还没发过周报' })])))

  const fm = t && t.from_mail
  if (fm) {
    out.push(h('h2', { text: `从周报点进网站（${periodText()}）` }))
    out.push(h('div', { class: 'tiles' }, tile('访问', fm.visits), tile('访客', fm.visitors), tile('每次看了几页', fm.pages_per_visit)))
    out.push(h('div', { class: 'grid' },
      card('按期', { src: 'Umami，utm_campaign', note: '链接里带 utm_source=weekly-mail 的访问，按周报期号分。' }, bars(fm.issues, { empty: '这段时间没有' })),
      card('落在哪一页', { src: 'Umami，每次访问的第一页' }, bars(fm.landing, { empty: '这段时间没有' }))))
  }

  if (s.leaving) {
    out.push(h('h2', { text: '退订原因' }))
    out.push(h('div', { class: 'grid' },
      card('选了哪一项', { src: '订阅库', note: '退订后的页面上一道选填题，不选的不在这里。' }, bars(s.leaving.reasons, { empty: '还没有人填' })),
      card('写了什么', { src: '订阅库' }, s.leaving.recent.filter((x) => x.text).length
        ? h('ul', { class: 'feedback' }, ...s.leaving.recent.filter((x) => x.text).map((x) => h('li', {},
          h('div', { class: 'note', text: `${bj(x.at)} · ${x.email}` }), h('div', { text: x.text }))))
        : h('p', { class: 'empty', text: '还没有' }))))
  }

  out.push(h('h2', { text: '读者反馈' }))
  out.push(s.feedback.length ? h('ul', { class: 'feedback' }, ...s.feedback.map((f) => h('li', {},
    h('div', { class: 'note', text: `${bj(f.at)} · ${f.email}` }), h('div', { text: f.text }))))
    : h('p', { class: 'empty', text: '还没有' }))

  out.push(h('h2', { text: '读者名单' }))
  out.push(readerList)
  return out
}

function funnel(steps) {
  return bars(steps.map((st) => [st.step, st.n]), { cls: 'funnel', suffix: (r) => {
    const st = steps.find((x) => x.step === r[0])
    return st && st.of_prev != null ? `，上一步的 ${st.of_prev}%` : ''
  } })
}

function pageVisitors() {
  const t = T()
  const v = V()
  if (!t) return noTable()
  const sm = t.summary
  const out = [sourceNote('umami'), ...periodSwitch(true)]
  out.push(h('div', { class: 'tiles' },
    tile('访客', sm.visitors), tile('访问次数', sm.visits), tile('页面浏览', sm.pageviews),
    tile('只看一页就走', sm.bounce_rate, { fmt: pctText }), tile('平均访问时长', sm.avg_duration, { fmt: dur, sub: `中位数 ${dur(sm.median_duration)}` }),
    tile('每次访问看几页', sm.pages_per_visit),
    TODAY() ? null : tile('只来过一天', t.returning.new), TODAY() ? null : tile('回访访客', t.returning.returning, { sub: '这段时间里有两天以上来过' })))
  const grid = h('div', { class: 'grid' })
  if (TODAY()) {
    const hr = v.hourly || []
    grid.append(card('今天每小时的访客和浏览', { full: true, src: umamiSrc(), umami: true, note: '北京时间，到现在这一小时为止；虚线是昨天同一小时，用来比较。一位访客在几个小时都来过，每个小时都算一次，所以各小时加起来比今天的访客数多。' },
      hr.length ? hourlyChart(hr, [{ name: '访客', values: hr.map((r) => r.visitors) }, { name: '页面浏览', values: hr.map((r) => r.pageviews) },
        { name: '昨天同一小时的访客', values: hr.map((r) => r.y_visitors) }])
        : h('p', { class: 'empty', text: '要等下一次从 Umami 取数，最多 10 分钟。' })))
  } else {
    const d = v.daily.slice(-Number(S.period))
    grid.append(card('每天的访客和浏览', { full: true, src: umamiSrc(), umami: true },
      lineChart(d.map((r) => r.day), [{ name: '访客', values: d.map((r) => r.visitors) }, { name: '页面浏览', values: d.map((r) => r.pageviews) }])))
  }
  grid.append(sectionsCard(t))
  const hot = S.site !== 'all' && t.pages_by_site ? t.pages_by_site[S.site] : t.pages
  grid.append(card(`热门页面${t.pages_by_site ? ' · ' + SITE_NAMES[S.site] : ''}`, { src: '浏览量', umami: 'pages' }, bars(hot.map((r) => [r.title || r.path, r.views, r.path]), { limit: 12 })))
  if (t.unsorted_pages && t.unsorted_pages.length) {
    grid.append(card('没归进栏目的页面', { src: '浏览量', note: '网站加了新页面、看板还没给它分栏目时，地址会出现在这里，在上面的表里算作「其他页面」。归类规则在 collect.py 的 SECTIONS。' },
      bars(t.unsorted_pages.map((r) => [r.path, r.views, r.title || r.path]))))
  }
  grid.append(card('热门研报', { src: '阅读页打开次数' }, bars(t.reports.map((r) => [r.name, r.views, r.file]), { empty: '这段时间没人打开研报' })))
  grid.append(card('热门复现代码', { src: '代码页打开次数' }, bars(t.codes.map((r) => [r.name, r.views]))))
  grid.append(card('热门论文页', { src: '单篇论文页浏览：雷达、期刊、会议' }, bars(t.papers.map((r) => [r.title || r.path, r.views, r.path]))))
  grid.append(card('从哪来', { src: '每次访问的第一页', umami: 'referrers', note: '「站内」以外都按第一页的来源算；周报邮件按链接里的 utm_source=weekly-mail 认。' }, bars(t.channels, { share: true })))
  grid.append(card('来源网站', { src: '来源网站', umami: 'referrers' }, bars(t.referrers)))
  grid.append(card('UTM 参数', { src: 'source / medium / campaign' }, bars(t.utm, { empty: '这段时间没有带 UTM 的访问' })))
  grid.append(card('国家和地区', { src: '访客数', umami: 'locations' }, bars(t.countries, { share: true })))
  grid.append(card('省份', { src: '访客数', umami: 'locations' }, bars(t.regions)))
  grid.append(card('城市', { src: '访客数', umami: 'locations' }, bars(t.cities)))
  grid.append(card('设备', { src: '访客数', umami: 'environment' }, bars(t.devices, { share: true })))
  grid.append(card('屏幕宽度', { src: '访客数', umami: 'environment', note: '查「笔记本上排版乱掉」这类问题时看这里。' }, bars(t.screens, { share: true })))
  grid.append(card('屏幕尺寸', { src: '访客数' }, bars(t.screen_sizes)))
  grid.append(card('操作系统', { src: '访客数', umami: 'environment' }, bars(t.os)))
  grid.append(card('浏览器', { src: '访客数', umami: 'environment' }, bars(t.browsers)))
  grid.append(card('浏览器语言', { src: '访客数' }, bars(t.languages, { share: true })))
  grid.append(card('读者做了什么', { src: '自定义事件：次数（人数）', umami: 'events' },
    bars(t.events.map((e) => [eventName(e.name), e.n, e.name]), { limit: 14, suffix: (r) => `（${num((t.events.find((e) => eventName(e.name) === r[0]) || {}).visitors)} 人）` })))
  const depth = t.read_depth
  grid.append(card('页面读到哪', { src: '滚动到页面的 50% / 90%', note: '只在讲义和知识库页面上记，论文页、研报页不记。' }, bars([['读到一半', depth['50']], ['读到 90%', depth['90']]])))
  for (const [key, rows] of Object.entries(t.event_props || {})) {
    const [ev, prop] = key.split('|')
    if (ev.startsWith('reader-')) continue // the 阅读 tab shows these
    grid.append(card(`${eventName(ev)}：${propName(prop)}`, { src: '事件属性' }, bars(rows)))
  }
  const ret = v.retention
  grid.append(card('回访', { full: true, src: '按第一次来的那一周分组', note: ret.note },
    table([{ t: '第一次来的那周', f: (r) => r.week }, { t: '人数', n: true, f: (r) => num(r.visitors) },
      { t: '1 周后还来', n: true, f: (r) => (r.w1 == null ? '还没到' : `${r.w1}%`) },
      { t: '2 周后', n: true, f: (r) => (r.w2 == null ? '还没到' : `${r.w2}%`) },
      { t: '4 周后', n: true, f: (r) => (r.w4 == null ? '还没到' : `${r.w4}%`) }], ret.cohorts.slice().reverse())))
  out.push(grid)
  return out
}
const SITE_NAMES = { all: '两站合计', zh: '中文站', en: '英文站' }

// 各栏目: the site header's sections and their parts, for both sites or one of them (collect.py, SITE_SECTIONS)
function sectionsCard(t) {
  if (!t.section_tree) {
    // an Umami summary kept from before 12-24: the old flat list, until the next query (at most 10 minutes)
    return card('各栏目', { src: '浏览量（访客数）', umami: 'pages', note: '这份数据是改版前的格式，下一次从 Umami 取数（最多 10 分钟）后会按新栏目分。' },
      bars(t.sections.map((r) => [r.name, r.views]), { suffix: (r) => `（${num((t.sections.find((x) => x.name === r[0]) || {}).visitors)} 人）` }))
  }
  const rows = t.section_tree[S.site] || t.section_tree.all
  const total = rows.reduce((a, r) => a + r.views, 0)
  const sites = t.sites || {}
  const siteLine = ['zh', 'en'].map((k) => `${SITE_NAMES[k]} ${num((sites[k] || {}).views)} 次浏览、${num((sites[k] || {}).visitors)} 人`).join('；')
  const pick = seg(Object.entries(SITE_NAMES), S.site, (k) => { S.site = k; localStore('admin-site', k); render() })
  let showEmpty = false
  const holder = h('div', {})
  const hidden = rows.reduce((a, r) => a + (r.children.length > 1 ? r.children.filter((x) => !x.views).length : 0), 0)
  const share = (v) => (total ? `${Math.round((1000 * v) / total) / 10}%` : '—')
  const draw = () => {
    const list = []
    for (const r of rows) {
      list.push({ ...r, top: true })
      if (r.children.length > 1) for (const x of r.children) if (showEmpty || x.views) list.push(x)
    }
    holder.replaceChildren(h('div', { class: 'scroll' }, h('table', { class: 'tree' },
      h('thead', {}, h('tr', {}, h('th', { text: '栏目' }), h('th', { class: 'n', text: '浏览' }), h('th', { class: 'n', text: '访客' }), h('th', { class: 'n', text: '占浏览' }))),
      h('tbody', {}, ...list.map((r) => h('tr', { class: [r.top ? 'sec' : 'sub', r.views ? '' : 'zero'].join(' ').trim() },
        h('td', { text: r.name }), h('td', { class: 'n', text: num(r.views) }), h('td', { class: 'n', text: num(r.visitors) }), h('td', { class: 'n', text: share(r.views) })))))))
  }
  draw()
  const more = hidden ? h('button', { class: 'link more', text: `显示没人看过的 ${hidden} 个子栏目`, onclick: () => {
    showEmpty = !showEmpty; draw(); more.textContent = showEmpty ? '收起没人看过的子栏目' : `显示没人看过的 ${hidden} 个子栏目`
  } }) : null
  return card('各栏目', { full: true, src: '按网站页头的栏目分', umami: 'pages',
    note: '一级栏目是网站页头的六栏，加上首页、账号订阅与关于页（个人主页、订阅、关于、联系、更新日志、隐私政策与用户协议）、其他页面；子栏目是下拉菜单里的各项和它们的详情页。英文站是 /en/ 开头的页面，栏目划分和中文站一样。改版前的旧地址（如 /resources/、/wiki/、/library/reports）按它们现在跳转到的栏目算，所以历史数据也按新栏目分。一个访客看了同一栏目的几个子栏目，在一级栏目里只算一次。' },
  h('div', { class: 'row' }, pick, h('span', { class: 'note', style: 'margin:0', text: siteLine })), holder, more)
}
const EVENT_NAMES = {
  'pdf-open': '打开 PDF', 'code-open': '打开教程代码', 'dataset-open': '打开数据集', 'github-click': '点 GitHub',
  outbound: '跳到别的网站', 'radar-search': '雷达里搜索', 'radar-filter': '雷达里筛选', 
  'read-50': '读到一半', 'read-90': '读到 90%', 'subscribe-shown': '看到订阅框',
  'subscribe-submit': '提交订阅', 'subscribe-close': '关掉订阅框', 'subscribe-confirmed-live': '订阅框上看到已确认',
  'subscribe-topics-saved': '改了关注方向', 'subscribe-feedback-sent': '提交反馈', engaged: '停留时间',
  'agent-pick': '接入页：选了工具', 'agent-way': '接入页：切换接入方式', 'agent-copy': '接入页：点复制',
  'agent-open': '接入页：点打开', 'agent-local': '接入页：本地安装选项', 'agent-section': '接入页：展开一栏',
  'agent-try': '接入页：试搜', 'agent-tab': '接入页：切换结果', 'agent-result': '接入页：点开试搜结果',
  'reader-ready': '阅读器：PDF 显示出来', 'reader-error': '阅读器：PDF 打不开', 'reader-abandon': '阅读器：没加载完就走了',
  'reader-progress': '阅读器：读到某处', 'reader-time': '阅读器：读满某个时长', 'reader-exit': '阅读器：离开', 'reader-pages': '阅读器：逐页停留',
}
const eventName = (n) => EVENT_NAMES[n] || n
const propName = (p) => ({ file: '文件', host: '去了哪个网站', target: '目标', lecture: '哪一讲', page: '页面',
  tool: '工具', way: '接入方式', button: '哪个按钮', what: '复制的是什么', result: '复制结果', client: '客户端', mode: '用途',
  section: '哪一栏', from: '怎么搜的', dataset: '哪个库' }[p] || p)

function pageAiAgent() {
  const s = S.snap
  const ai = s.ai
  const out = [sourceNote('ai')]
  if (ai) {
    const pp = ai.periods[TODAY() ? 'today' : S.period] || ai.periods['30']
    const vs = TODAY() ? '昨天同一时间' : undefined
    out.push(...periodSwitch())
    out.push(h('div', { class: 'tiles' },
      tile('AI 读取', pp.requests, { vs, before: pp.before }), tile('有人让 AI 来读', pp.user_requests, { vs, before: pp.before_user }),
      tile('搜索引擎抓取', pp.search_requests)))
    const d = ai.daily.slice(-Number(S.period))
    const hr = ai.hourly || []
    const grid = h('div', { class: 'grid' })
    const sinceHour = ai.hours_since ? `从 ${ai.hours_since.slice(5, 10)} ${ai.hours_since.slice(11)}:00 起按小时记，之前的小时没有数。` : '这个版本上线后才开始按小时记。'
    if (TODAY()) {
      grid.append(card('今天每小时的 AI 读取', { full: true, src: 'nginx 日志', note: `北京时间，到现在这一小时为止；虚线是昨天同一小时。${sinceHour}一个请求算一次，脚本、样式、图片不算。` },
        hr.length ? hourlyChart(hr, [{ name: 'AI 爬虫', values: hr.map((r) => r.crawler) }, { name: '有人让 AI 来读', values: hr.map((r) => r.user) },
          { name: '昨天同一小时的 AI 爬虫', values: hr.map((r) => r.y_crawler) }])
          : h('p', { class: 'empty', text: '要等新版采集程序跑一次（每分钟一次）。' })))
    } else {
      grid.append(card('每天的 AI 读取', { full: true, src: 'nginx 日志', note: `从 ${ai.counted_since || '—'} 起有数（之前的日志已经轮转删掉了）。一个请求算一次，脚本、样式、图片不算。/mcp 和 /api/v1 的调用另记在下面。` },
        lineChart(d.map((r) => r.day), [{ name: 'AI 爬虫', values: d.map((r) => r.crawler) }, { name: '有人让 AI 来读', values: d.map((r) => r.user) }])))
    }
    grid.append(card('各家 AI', { src: '请求数' }, bars(pp.agents.map((a) => [a.name, a.n, a.kind]), { limit: 14,
      label: (r) => h('span', {}, r[0] + ' ', r[2] === 'user' ? h('span', { class: 'tag user', text: '有人让它来读' }) : null) })))
    grid.append(card('搜索引擎', { src: '抓取次数' }, bars(pp.search.map((a) => [a.name, a.n]))))
    grid.append(card('AI 读了哪些页面', { note: '还没接上：要等「AI 按页面统计」那部分代码上线（第二期）。' }, h('p', { class: 'empty', text: '第二期' })))
    grid.append(TODAY()
      ? card('今天每小时的搜索引擎抓取', { full: true, src: 'nginx 日志', note: '虚线是昨天同一小时。' }, hr.length
        ? hourlyChart(hr, [{ name: '搜索引擎', values: hr.map((r) => r.search) }, { name: '昨天同一小时', values: hr.map((r) => r.y_search), dash: '5 4' }])
        : h('p', { class: 'empty', text: '要等新版采集程序跑一次（每分钟一次）。' }))
      : card('每天的搜索引擎抓取', { full: true, src: 'nginx 日志' }, lineChart(d.map((r) => r.day), [{ name: '搜索引擎', values: d.map((r) => r.search) }])))
    out.push(grid)
  }
  out.push(h('h2', { text: 'Agent / MCP 调用' }))
  const ag = s.agent
  if (!ag || !ag.totals) {
    out.push(sourceNote('agent') || h('p', { class: 'empty', text: '还没接入' }))
    return out
  }
  const t = ag.totals
  out.push(h('p', { class: 'note', text: `${ag.period.from} 至 ${ag.period.to}，报告文件 ${ag.file_age_minutes} 分钟前导出。问题原文只在这里给你看，不公开。` }))
  const cloud = t.claude_cloud
  out.push(h('div', { class: 'tiles' }, tile('独立调用者', t.callers, { na: '还没有', sub: t.callers == null ? '新版服务上线后才有' : `新来 ${t.new_callers} · 来过不止一天 ${t.returning_callers}` + (cloud && (cloud.calls || cloud.connects) ? ` · 另有 Claude 云端（分不出人数）` : '') }),
    tile('调用', t.calls), tile('带研究问题', t.questions), tile('没搜到', t.zero_results, { sub: `占 ${t.zero_share}%` }),
    tile('只搜到近似结果', t.near_misses), tile('出错', t.errors), tile('客户端连接', t.connections)))
  const grid = h('div', { class: 'grid' })
  const byDay = new Map((ag.callers_by_day || []).map((r) => [r.date, r.n]))
  grid.append(card('各工具的质量', { full: true, note: '人数：登录的按账号，没登录的按 IP（Claude 云端不算）。耗时是服务器处理的时间，不含网络。零结果占比高的工具，先看下面「没搜到的问题」。' }, toolQuality(ag.tool_quality)))
  out.push(grid)
  out.push(...agentAccounts(ag))
  const grid2 = h('div', { class: 'grid' })
  grid2.append(card('每天的调用', { full: true, note: '独立调用者按 IP 算：同一网络后面的几个人算一个；关闭记录的调用不算；Claude 网页版的连接器都从 Claude 自己的服务器来，分不出是谁，也不算。' }, lineChart(ag.calls_by_day.map((r) => r.date),
    [{ name: '调用', values: ag.calls_by_day.map((r) => r.n) }, { name: '独立调用者', values: ag.calls_by_day.map((r) => byDay.get(r.date) || 0) }])))
  grid2.append(card('调用者', { full: true, note: '按 IP 汇总，调用多的在前。时间是北京时间。Claude 网页版用户都从 Claude 自己的服务器连过来，合成一行「Claude 云端」，' + (cloud && cloud.addresses ? `这段时间用过 ${cloud.addresses} 个服务器地址，` : '') + '不算进人数。登录上线后才能分清是谁。' }, callers(ag.callers)))
  grid2.append(card('用了哪些工具', {}, bars(ag.tools.map((r) => [r.tool, r.n]))))
  grid2.append(card('从哪个客户端来', {}, bars((ag.connected_programs || []).map((r) => [r.client, r.n]))))
  grid2.append(card('站里缺的关键词', { note: '读者问到、站里没有的词。' }, bars((ag.missing_keywords || []).map((r) => [r.keyword, r.n]))))
  grid2.append(card('没搜到的问题', { full: true, note: '最值得看：这就是站里缺的内容。' }, questions(ag.zero_result_questions)))
  grid2.append(card('站里缺的论文', { full: true, note: paperGapNote(ag.paper_gaps) }, paperGaps(ag.paper_gaps)))
  grid2.append(card('最近的问题', { full: true }, questions(ag.recent_questions)))
  out.push(grid2)
  out.push(...agentPageClicks())
  return out
}
// ---- signed-in use (sign-in service): accounts, the way in, institutions, plans
const at16 = (v) => (v ? bj(v.replace(' ', 'T') + ':00Z') : '')
function agentAccounts(ag) {
  const a = ag.accounts
  const out = [h('h2', { text: 'MCP 登录用户' })]
  if (!a) { out.push(h('p', { class: 'empty', text: '这份报告是旧版服务导出的，还没有账号数据。' })); return out }
  const t = a.totals
  if (!t.accounts && !a.funnel.some((st) => st.n)) {
    out.push(h('p', { class: 'empty', text: '还没有人登录：登录上线（Agent 开到「可选」或「必须」）以后才有。' }))
    return out
  }
  out.push(h('div', { class: 'tiles' },
    tile('登录用户', t.accounts, { sub: `新用户 ${num(t.new_accounts)} · 来过不止一天 ${num(t.returning)}` }),
    tile('近 7 天活跃', t.weekly_active),
    tile('登录后的调用', t.signed_calls, { sub: `占全部调用 ${t.signed_share}%` }),
    tile('要看一下的账号', (t.bulk_accounts || 0) + (t.shared_accounts || 0), { sub: `批量取数 ${num(t.bulk_accounts || 0)} · 可能共用 ${num(t.shared_accounts || 0)}` })))
  const grid = h('div', { class: 'grid' })
  const steps = a.funnel.map((st, i) => ({ step: st.label, n: st.n, of_prev: i && a.funnel[i - 1].n ? Math.round((100 * st.n) / a.funnel[i - 1].n) : null }))
  grid.append(card('登录漏斗', { note: '前两步按 IP 数（还没登录，分不出是谁），后三步按账号数，只算这段时间里新来的人；每一步都是上一步的一部分。最近几天才来的人还没满 7 天，最后一步会偏低。登录墙上线后，重点看第二步到第三步掉了多少。' }, funnel(steps)))
  grid.append(card('每天的登录用户', { note: '一个账号一天里调多少次都算一个。' }, lineChart(a.by_day.map((r) => r.date),
    [{ name: '登录用户', values: a.by_day.map((r) => r.n) }, { name: '新用户', values: a.by_day.map((r) => r.new) }])))
  grid.append(card('按单位（邮箱域名）', { note: '用同一个邮箱后缀登录的人算一个单位，例如 @hnu.edu.cn。机构版的第一批潜在客户从这里找。' },
    orgBars(ag.orgs)))
  grid.append(card('客户端（按账号）', { src: '人数' }, bars(a.clients.map((c) => [c.name, c.accounts]))))
  grid.append(card('方案分布', { src: '人数', note: '现在所有人都是免费；收费上线后，权益表里有记录的才算付费。' }, bars(a.plans.map((p) => [PLAN_NAMES[p.plan] || p.plan, p.n]), { share: true })))
  grid.append(card('撞到限速的', { src: '次数', note: '每分钟调用超过上限、被要求稍后再来的。登录的按账号，没登录的按 IP。收费以后用来看谁该升档。' },
    bars(a.rate_limited.map((r) => [accountLabel(ag, r.who), r.n]))))
  grid.append(card('可能被多人共用的账号', { note: '同一个账号 10 分钟内从 5 个以上地址调用。经 Claude 网页版来的调用，Claude 服务器的地址只算一个。只是标出来，不会自动封号；人工看过再决定。' },
    misuseTable(ag.misuse_shared, [{ t: '同时的地址', n: true, f: (r) => h('span', { class: 'bad-n', text: num(r.addresses) }) },
      { t: '开始时间', nw: true, f: (r) => at16(r.at) }, { t: '这段时间共几个地址', n: true, f: (r) => num(r.all_addresses) }])))
  grid.append(card('批量取数的账号', { note: '某天一共取走 1,000 条以上，或翻页翻过第 100 条（每次最多 20 条，相当于翻到第 6 页以后）。收费以后，翻过第 100 条的调用按批量扣点。' },
    misuseTable(ag.misuse_bulk, [{ t: '日期', nw: true, f: (r) => r.date }, { t: '取走条数', n: true, f: (r) => h('span', { class: r.rows >= 1000 ? 'bad-n' : '', text: num(r.rows) }) },
      { t: '翻页次数', n: true, f: (r) => num(r.paged) }, { t: '批量调用', n: true, f: (r) => num(r.bulk_calls) }])))
  grid.append(card('登录用户明细', { full: true, note: '点表头排序。邮箱、身份、单位要接上登录服务的管理接口才有，之前是空的。时间是北京时间。' }, accountsTable(ag.accounts_list)))
  out.push(grid)
  return out
}
function orgBars(orgs) {
  const rows = (orgs || []).map((o) => ({ label: o.name && o.name !== o.domain ? `${o.name}（${o.domain}）` : o.domain, ...o }))
  const calls = new Map(rows.map((o) => [o.label, o.calls]))
  return bars(rows.map((o) => [o.label, o.accounts]), { suffix: (r) => ` 人，调用 ${num(calls.get(r[0]))} 次` })
}
const PLAN_NAMES = { free: '免费', pro: '个人付费', lab: '机构版' }
function accountLabel(ag, who) {
  const row = (ag.accounts_list || []).find((r) => r.account === who)
  return row && row.email ? row.email : who
}
const ACCOUNT_COLS = [
  { t: '邮箱', k: 'email', nw: true, f: (r) => (r.email || r.account) + (r.new ? ' 新' : '') },
  { t: '身份', k: 'role', nw: true, f: (r) => r.role || '' },
  { t: '单位', k: 'affiliation', nw: true, f: (r) => r.affiliation || (r.affiliation_guess ? r.affiliation_guess + '（按邮箱猜）' : '') },
  { t: '方案', k: 'plan', nw: true, f: (r) => PLAN_NAMES[r.plan] || r.plan },
  { t: '第一次', k: 'first_seen', nw: true, f: (r) => at16(r.first_seen) },
  { t: '最近', k: 'last', nw: true, f: (r) => at16(r.last) },
  { t: '天数', k: 'days', n: true, f: (r) => r.days },
  { t: '调用', k: 'calls', n: true, f: (r) => r.calls },
  { t: '没搜到', k: 'zero', n: true, f: (r) => r.zero },
  { t: '客户端', k: 'clients', nw: true, f: (r) => r.clients },
  { t: '常用工具', k: 'tools', nw: true, f: (r) => String(r.tools || '').split(', ').slice(0, 2).join('，') },
  { t: '最近问的或搜的', k: 'last_question', nw: true, f: (r) => r.last_question || '' },
  { t: '要看一下', k: 'flags', nw: true, f: (r) => (r.flags ? h('span', { class: 'bad-n', text: r.flags }) : '') },
]
function misuseTable(rows, cols) {
  if (!rows) return h('p', { class: 'empty', text: '新版服务上线后才有' })
  if (!rows.length) return h('p', { class: 'empty', text: '没有' })
  return table([{ t: '账号', nw: true, f: (r) => r.email || r.account }, ...cols], rows)
}
function accountsTable(rows) {
  if (!rows || !rows.length) return h('p', { class: 'empty', text: '没有' })
  let key = 'calls', desc = true
  const wrap = h('div', {})
  const draw = () => {
    const sorted = [...rows].sort((x, y) => {
      const a = x[key] ?? '', b = y[key] ?? ''
      const c = typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), 'zh-CN')
      return desc ? -c : c
    })
    const t = table(ACCOUNT_COLS, sorted)
    t.querySelectorAll('th').forEach((th, i) => {
      const col = ACCOUNT_COLS[i]
      th.classList.add('sort')
      if (col.k === key) th.textContent = col.t + (desc ? ' ↓' : ' ↑')
      th.onclick = () => { if (key === col.k) desc = !desc; else { key = col.k; desc = ACCOUNT_COLS[i].n === true }; draw() }
    })
    wrap.replaceChildren(t)
  }
  draw()
  return wrap
}
function toolQuality(rows) {
  if (!rows || !rows.length) return h('p', { class: 'empty', text: '新版服务上线后才有' })
  const warn = (v, lim) => (v != null && v >= lim ? h('span', { class: 'bad-n', text: pctText(v) }) : pctText(v))
  return table([{ t: '工具', f: (r) => r.tool }, { t: '调用', n: true, f: (r) => num(r.calls) }, { t: '人数', n: true, f: (r) => num(r.users) },
    { t: '耗时中位', n: true, f: (r) => (r.p50_ms == null ? '—' : r.p50_ms + ' ms') }, { t: '耗时 P95', n: true, f: (r) => (r.p95_ms == null ? '—' : r.p95_ms + ' ms') },
    { t: '出错', n: true, f: (r) => warn(r.error_share, 5) }, { t: '零结果', n: true, f: (r) => warn(r.zero_share, 30) }], rows)
}
function callers(rows) {
  if (!rows || !rows.length) return h('p', { class: 'empty', text: '新版服务上线后才有' })
  const at = (v) => (v ? bj(v.replace(' ', 'T') + ':00Z') : '')
  return table([{ t: 'IP', nw: true, f: (r) => r.ip + (r.cloud ? '（不计人数）' : r.new ? ' 新' : '') }, { t: '第一次', nw: true, f: (r) => at(r.first) }, { t: '最近', nw: true, f: (r) => at(r.last) },
    { t: '天数', n: true, f: (r) => r.days }, { t: '调用', n: true, f: (r) => r.calls }, { t: '连接', n: true, f: (r) => r.connects }, { t: '提问', n: true, f: (r) => r.questions },
    { t: '客户端', f: (r) => r.clients }, { t: '常用工具', f: (r) => r.tools }, { t: '最近问的或搜的', f: (r) => r.last_question || '' }, { t: '语言', f: (r) => r.lang || '' }], rows)
}
const AGENT_VALUES = { copied: '复制成功', manual: '浏览器没让复制，手动复制', command: '安装命令', address: '接入地址', message: '发给 AI 的一段话',
  question: '示例问题', local: '装在自己电脑上', setup: '接入 MCP', ask: '直接提问', trial: '先在本站试搜', coverage: '覆盖范围', api: '用网址直接查', record: '我们记录什么' }
const agentValue = (k) => AGENT_VALUES[k] || (/^ask\d+$/.test(k) ? `示例问题 ${Number(k.slice(3)) + 1}` : k)
// What readers did on the Agent page itself, from the Umami events the page sends.
function agentPageClicks() {
  const t = T()
  if (!t) return []
  const evs = (t.events || []).filter((e) => e.name.startsWith('agent-'))
  const grid = h('div', { class: 'grid' })
  grid.append(card('各项操作', { src: `Umami 自定义事件，${periodText()}：次数（人数）` }, evs.length
    ? bars([...evs].sort((x, y) => y.n - x.n).map((e) => [eventName(e.name).replace('接入页：', ''), e.n]), { suffix: (r) => `（${num((evs.find((e) => eventName(e.name).replace('接入页：', '') === r[0]) || {}).visitors)} 人）` })
    : h('p', { class: 'empty', text: '还没有：新版接入页上线后才开始记' })))
  for (const key of ['agent-copy|button', 'agent-copy|what', 'agent-copy|result', 'agent-pick|tool', 'agent-open|tool', 'agent-section|section']) {
    const rows = (t.event_props || {})[key]
    if (rows && rows.length) {
      const [ev, prop] = key.split('|')
      grid.append(card(`${eventName(ev).replace('接入页：', '')}：${propName(prop)}`, { src: '次数' }, bars(rows.map(([k, n]) => [agentValue(k), n]))))
    }
  }
  return [h('h2', { text: '接入页上的操作' }), grid]
}
// Papers AIs looked up with check_papers or reported with report_gap that the paper index still lacks.
function paperGapNote(g) {
  if (!g) return 'AI 查了本站没有的论文、或在别处找到后报上来的，都列在这里；已经补进本站的会自动消失。'
  return `近 ${g.period ? g.period.days : ''} 天：AI 核对论文 ${num(g.checks)} 次、报来缺口 ${num(g.reports)} 次，还缺 ${num(g.total)} 篇。报上来的排在前面，其次按被问到的次数。` + (g.index_loaded ? '' : ' 论文总目录没加载，下面没有去掉本站已有的。')
}
function paperGaps(g) {
  if (!g) return h('p', { class: 'empty', text: '还没接入：在 config.env 里填 AGENT_GAPS' })
  if (!g.rows.length) return h('p', { class: 'empty', text: '没有' })
  const at = (v) => (v ? bj(v) : '')
  return table([{ t: '论文', f: (r) => r.title }, { t: '出处', f: (r) => [r.venue, r.year].filter(Boolean).join(' ') },
    { t: '次数', n: true, f: (r) => r.times }, { t: 'AI 报来', n: true, f: (r) => r.reported }, { t: '最近', nw: true, f: (r) => at(r.last) },
    { t: '为什么相关', f: (r) => r.why || '' }, { t: '问题', f: (r) => (r.questions || [])[0] || '' }, { t: '链接', f: (r) => (r.urls || [])[0] || '' }], g.rows)
}
function questions(rows) {
  if (!rows || !rows.length) return h('p', { class: 'empty', text: '没有' })
  return table([{ t: '时间', nw: true, f: (r) => bj(r.at ? r.at.replace(' ', 'T') + ':00Z' : r.ts) }, { t: '问题', f: (r) => r.question || r.q || '' }, { t: '客户端', f: (r) => r.client || '' }, { t: '结果', n: true, f: (r) => r.results ?? r.n ?? '' }], rows)
}

function pagePaths() {
  const t = T()
  const v = V()
  if (!t) return noTable()
  const out = [sourceNote('umami'), ...periodSwitch(true)]
  out.push(h('p', { class: 'note', text: '访问时长按一次访问里第一个和最后一个动作的时间差算；只看了一页就走的访问算不出时长。每个页面真正停留多久，要等第二期加的埋点。' }))
  const ppv = t.pages_per_visit
  const sm = t.summary
  out.push(h('div', { class: 'tiles' },
    tile('平均访问时长', sm.avg_duration, { fmt: dur }), tile('访问时长中位数', sm.median_duration, { fmt: dur }),
    tile('算得出时长的访问', sm.timed_visits, { sub: sm.visits ? `占全部访问的 ${Math.round((100 * sm.timed_visits) / sm.visits)}%` : '' })))
  const grid = h('div', { class: 'grid' })
  grid.append(card('一次访问看了几页', { src: '访问次数' }, bars(Object.entries(ppv).filter(([k]) => k !== '0').map(([k, n]) => [k === '6' ? '6 页及以上' : `${k} 页`, n]), { share: true })))
  for (const f of t.funnels.filter((f) => !f.name.startsWith('订阅框') && !['网站注册', '需求表单'].includes(f.name))) {
    grid.append(card(`${f.name}漏斗`, { src: '访客在这段时间里先后做到哪一步', umami: 'funnels' }, funnel(f.steps)))
  }
  grid.append(card('最常见的浏览路径', { full: true, src: '每次访问的前三步', umami: 'journeys' }, bars(t.journeys, { limit: 20 })))
  out.push(grid)
  out.push(h('div', { class: 'grid two' },
    card('从哪一页进来', { src: '访问次数' }, bars(t.entries, { limit: 12 })),
    card('在哪一页离开', { src: '访问次数' }, bars(t.exits, { limit: 12 }))))
  out.push(h('h2', { text: '最近 50 次访问' }))
  out.push(h('p', { class: 'note', text: '每一次访问按时间列出看了哪些页面、点了什么。只有地区、设备和页面，没有 IP。' }))
  out.push(h('div', { class: 'card' }, ...(v.recent_visits || []).map((r) => h('details', { class: 'visit' },
    h('summary', {}, h('span', { class: 't', text: bj(r.start) }), h('span', { text: r.place || '地区不明' }),
      h('span', { text: [r.device, r.os, r.screen].filter(Boolean).join(' · ') }), h('span', { class: 'tag', text: r.channel }),
      h('span', { class: 't', text: `${r.steps.filter((x) => x.kind === 'page').length} 页 · ${dur(r.seconds)}` })),
    h('ul', { class: 'steps' }, ...r.steps.map((st) => h('li', {}, h('span', { class: 't', text: bj(st.t, false) }),
      st.kind === 'page' ? h('span', { text: st.title ? `${st.title}（${st.what}）` : st.what })
        : h('span', { class: 'ev', text: `· ${eventName(st.what)}${st.title ? '：' + st.title : ''}` }))))))))
  return out
}

// ---- 运维: the servers' load and the sign-in codes (12-30)
const REASON_NAMES = { email_minute: '同一邮箱一分钟内又要', email_hour: '同一邮箱一小时超过 5 封', address_hour: '同一网络一小时超过上限',
  requests_minute: '同一网络一分钟请求太多', day_full: '今天发满了', login_service: '登录服务自己限流', mail_busy: '同时要的人太多，排队超时' }
// '' (fine), 'warn' or 'bad': the colour of a number past its thresholds
const level = (v, warn, bad) => (v == null ? '' : v >= bad ? 'bad' : v >= warn ? 'warn' : '')
const gb = (mb) => (mb / 1024).toFixed(1) + ' GB'

function loadCard(o, err) {
  const g = o.load, sg = (o.singapore || {}).server
  const cap = g && g.capacity && g.capacity.limit
  const gz = g ? [
    tile('广州 连接数', g.connections, { text: num(g.connections) + (cap ? ' / ' + num(cap) : ''), cls: cap ? level(g.connections / cap, 0.7, 0.9) : '',
      sub: cap ? `nginx 上限 = ${g.capacity.workers} 个进程 × ${num(g.capacity.worker_connections)}` : 'nginx 上限读不到' }),
    tile('广州 负载', g.load[0], { text: String(g.load[0]), cls: level(g.load[0] / g.cpus, 1, 2), sub: `${g.cpus} 核；5 分钟 ${g.load[1]}，15 分钟 ${g.load[2]}` }),
    bwTile(g.bandwidth || {}),
    tile('广州 近 5 分钟出错', null, { text: `${num(g.last5.s5xx)} 次`, cls: g.last5.not_enough ? 'bad' : level(g.last5.s5xx, 6, 31),
      sub: `其中 504 ${num(g.last5.s504)} 次；「连接不够」${num(g.last5.not_enough)} 次；读者等不及走了 ${num(g.last5.s499)} 次` }),
  ] : [h('p', { class: 'err', text: `广州的负载查不到（${err.load || ''}）` })]
  const gzMem = g ? [tile('广州 可用内存', null, { text: gb(g.mem.available_mb), cls: g.mem.total_mb ? level(1 - g.mem.available_mb / g.mem.total_mb, 0.85, 0.95) : '', sub: `共 ${gb(g.mem.total_mb)}` })] : []
  const sgTiles = sg ? [
    tile('新加坡 负载', sg.load[0], { text: String(sg.load[0]), cls: level(sg.load[0] / sg.cpus, 1, 2), sub: `${sg.cpus} 核；5 分钟 ${sg.load[1]}，15 分钟 ${sg.load[2]}` }),
    tile('新加坡 可用内存', null, { text: gb(sg.mem_free / 2 ** 20), cls: level(1 - sg.mem_free / sg.mem_total, 0.85, 0.95), sub: `共 ${gb(sg.mem_total / 2 ** 20)}` }),
    tile('账号服务占内存', null, { text: gb(sg.rss / 2 ** 20), sub: `已连续运行 ${dur(sg.uptime)}` }),
  ] : [h('p', { class: 'err', text: `新加坡的负载查不到（${err.singapore || ''}）` })]
  const body = [h('div', { class: 'tiles' }, ...gz), h('div', { class: 'tiles' }, ...gzMem, ...sgTiles)]
  if (g && g.series) {
    const labels = g.series.map((p) => bj(p.at))
    // the limit as a line only once the connections come near it: drawn always, it flattens a quiet day into the floor
    const peak = Math.max(0, ...g.series.map((p) => p.conn || 0))
    const near = cap && peak >= 0.4 * cap
    body.push(h('p', { class: 'note', text: '广州近 24 小时，每 5 分钟一个点：连接数取这 5 分钟里最高的一次' + (cap && !near ? `；最高 ${num(peak)}，离上限 ${num(cap)} 还远，所以不画上限线` : '') }),
      lineChart(labels, [{ name: '连接数', values: g.series.map((p) => p.conn) }].concat(near ? [{ name: 'nginx 上限', values: g.series.map(() => cap), dash: '5 4' }] : []), { every: 36 }),
      h('p', { class: 'note', text: '广州近 24 小时出错次数（每 5 分钟合计）' }),
      lineChart(labels, [{ name: '服务器错误 5xx', values: g.series.map((p) => p.s5xx) }, { name: '「连接数不够」', values: g.series.map((p) => p.not_enough) },
        { name: '读者等不及走了（499）', values: g.series.map((p) => p.s499) }], { every: 36 }))
    const bwCap = (g.bandwidth || {}).limit
    const bwPeak = Math.max(0, ...g.series.map((p) => p.mbps || 0))
    const bwNear = bwCap && bwPeak >= 0.4 * bwCap
    body.push(h('p', { class: 'note', text: '广州近 24 小时出网带宽（Mbit/s，每 5 分钟取最高的一分钟）' + (bwCap ? (bwNear ? '' : `；最高 ${bwPeak}，离上限 ${bwCap} 还远，所以不画上限线`) : '；上限还没填，只看走势') }),
      lineChart(labels, [{ name: '出网带宽', values: g.series.map((p) => p.mbps) }].concat(bwNear ? [{ name: '带宽上限', values: g.series.map(() => bwCap), dash: '5 4' }] : []), { every: 36 }))
  }
  if (g && g.errors && g.errors.error_log) body.push(h('p', { class: 'err', text: 'nginx 错误日志读不到：' + g.errors.error_log }))
  if (g && g.errors && g.errors.bandwidth) body.push(h('p', { class: 'err', text: '出网带宽读不到：' + g.errors.bandwidth }))
  return card('服务器负载', { full: true, src: '广州每分钟采一次；新加坡由账号服务报', note: '连接数数的是网站 80、443 端口上和读者之间的连接，不含 nginx 连去新加坡的那一段，所以比 nginx 自己算的略少。超过上限的七成标黄、九成标红；负载超过核数标黄、两倍标红。出网带宽是每分钟的平均值，填了上限（看板 config.env 的 BANDWIDTH_MBPS，数在腾讯云控制台）才标颜色。连接数过七成、出现「连接数不够」、5 分钟内 5xx 超过 30 次、负载超过核数两倍、出网带宽到上限九成，都会往意见群发提醒，同一类一小时最多一条。' }, ...body)
}

function bwTile(bw) {
  const peak = bw.peak60 == null ? '' : `近 1 小时最高 ${bw.peak60}`
  return tile('广州 出网带宽', bw.mbps, { text: bw.mbps == null ? '—' : `${bw.mbps} Mbit/s`, cls: bw.limit && bw.mbps != null ? level(bw.mbps / bw.limit, 0.7, 0.9) : '',
    sub: bw.limit ? `上限 ${bw.limit} Mbit/s` + (peak ? '；' + peak : '') : (peak ? peak + '；' : '') + '上限还没填' })
}

function codesCard(o, err) {
  const m = (o.singapore || {}).mail, lim = (o.singapore || {}).limits
  if (!m) return card('验证码发送', { full: true }, h('p', { class: 'err', text: `查不到（${err.singapore || ''}）` }))
  const hours = m.hours || []
  const sum = (key, list = hours) => list.reduce((a, x) => a + (x[key] || 0), 0)
  // waiting too long to be mailed is the crowd, not one of our limits: shown apart
  const limitedOf = (x) => Object.entries(x.limited || {}).reduce((a, [k, n]) => a + (k === 'mail_busy' ? 0 : n), 0)
  const busyOf = (x) => (x.limited || {}).mail_busy || 0
  const lp = m.logto_page || null, q = (o.singapore || {}).sending
  const last = hours.slice(-1)
  const limitedNow = last.reduce((a, x) => a + limitedOf(x), 0)
  const reasons = {}
  hours.forEach((x) => Object.entries(x.limited || {}).forEach(([k, v]) => { reasons[k] = (reasons[k] || 0) + v }))
  const tiles = h('div', { class: 'tiles' },
    tile('今天已发给', m.recipients, { text: `${num(m.recipients)} / ${num(m.limit)} 个邮箱`, cls: level(m.recipients / m.limit, 0.8, 1),
      sub: (m.site != null ? `网站 ${num(m.site)}、Logto 登录页 ${lp ? num(lp.n) : '—'}` + (lp && !lp.ok ? '（Logto 日志这次没读到，用的是上次的数）' : '') + '；' : '')
        + `北京时间 ${bj(m.resets_at, false)} 清零；同一邮箱一天只算一个` }),
    tile('这一小时被限额挡住', limitedNow, { text: `${num(limitedNow)} 次`, cls: level(limitedNow, 10, 50),
      sub: `发出 ${num(sum('sent', last) + sum('resent', last))} 封；没发成 ${num(sum('rejected', last) + sum('failed', last))} 次；排队超时 ${num(last.reduce((a, x) => a + busyOf(x), 0))} 次` }),
    tile('近 48 小时', null, { text: `新注册 ${num(sum('signup'))} 人`, sub: `验证码对了 ${num(sum('verified'))} 次，填错 ${num(sum('wrong'))} 次` }),
    tile('发信邮箱', null, { text: m.mailer && m.mailer.suspect ? '疑似发不出去' : '正常', cls: m.mailer && m.mailer.suspect ? 'bad' : '',
      sub: (m.mailer && m.mailer.suspect ? `从 ${bj(m.mailer.since)} 起接连几个邮箱都没发成` : '没有接连发不出去的情况')
        + (q && lim ? `；正在发 ${q.running}、排队 ${q.waiting}（同时最多 ${lim.send_concurrency} 封）` : '') }))
  const labels = hours.map((x) => bj(x.hour))
  return card('验证码发送', { full: true, src: '新加坡账号服务', note: `一天按飞书发信邮箱的算法：UTC 0 点（北京时间早上 8 点）清零。现在的限额：同一邮箱一分钟 1 封、一小时 5 封；同一网络一小时 ${lim ? num(lim.per_address_hour) : '—'} 封；全站一天 ${num(m.limit)} 个邮箱（改新加坡账号服务的 FPR_ACCOUNT_MAILS_PER_DAY），Logto 登录页（AI 客户端连接时登录用）发的码也算在里面；同时最多发 ${lim ? num(lim.send_concurrency) : '—'} 封，其余排队，等 ${lim ? num(lim.send_wait) : '—'} 秒还没轮到就请读者半分钟后再点。两个测试站和团队成员自己用飞书邮箱往外发的邮件不在这里，但也占同一份飞书额度。到八成和发满时、发信邮箱疑似发不出去时、一小时被挡超过 50 次或排队超时 20 次时，往意见群发提醒。` },
    tiles,
    h('p', { class: 'note', text: '近 48 小时，每小时' }),
    lineChart(labels, [{ name: '发出验证码', values: hours.map((x) => (x.sent || 0) + (x.resent || 0)) }, { name: '被限额挡住', values: hours.map(limitedOf) },
      { name: '新注册', values: hours.map((x) => x.signup || 0) }], { every: 6 }),
    h('p', { class: 'note', text: '近 48 小时被挡住的原因' }),
    bars(Object.entries(reasons).sort((a, b) => b[1] - a[1]).map(([k, v]) => [REASON_NAMES[k] || k, v]), { empty: '近 48 小时没有被挡住的' }))
}

function pageOps() {
  const s = S.snap
  const o = s.ops || {}
  const err = o.errors || {}
  const out = [lightsBlock()]
  const grid = h('div', { class: 'grid', style: 'margin-top:12px' })
  grid.append(loadCard(o, err), codesCard(o, err))
  const ls = o.library_sync
  grid.append(card('研报库同步', { src: '~/iqf-library-sync/sync.log', note: '每天 4:30 从 AtomGit 和 Hugging Face 镜像同步到 /var/www/quant/files/。' },
    ls ? h('div', {}, h('p', { text: ls.summary || '没有找到汇总行' }), h('p', { class: 'note', text: `日志 ${ls.age_hours} 小时前更新` }), ls.error ? h('p', { class: 'err', text: ls.error }) : null)
      : h('p', { class: 'err', text: err.library_sync || '查不到' })))
  const st = o.site_stats
  grid.append(card('首页的在线数和 AI 计数', { src: 'site_stats.py，每分钟' },
    st ? h('p', { text: `${st.age_minutes} 分钟前更新；累计访客 ${num(st.total && st.total.visitors)}，AI 请求 ${num(st.total && st.total.agent_requests)}` }) : h('p', { class: 'err', text: err.site_stats || '查不到' })))
  grid.append(card('磁盘', { src: '服务器根分区' },
    o.disk ? h('p', { text: `剩 ${o.disk.free_gb} GB，共 ${o.disk.total_gb} GB，已用 ${o.disk.used_pct}%` }) : h('p', { class: 'err', text: err.disk || '查不到' })))
  grid.append(card('HTTPS 证书', {},
    o.certs ? table([{ t: '域名', f: (r) => r[0] }, { t: '剩余天数', n: true, f: (r) => r[1] }], Object.entries(o.certs)) : h('p', { class: 'err', text: err.certs || '查不到' })))
  grid.append(card('订阅服务', { src: '127.0.0.1:8731' },
    h('p', { text: o.subscribe_service ? `HTTP ${o.subscribe_service.http}` : '查不到' }),
    h('p', { class: o.confirm_failures_24h ? 'err' : 'note', text: o.confirm_failures_24h != null ? `近 24 小时确认信发送失败 ${o.confirm_failures_24h} 次` : `发信失败记录查不到（${err.confirm_failures_24h || ''}）` })))
  const acc = o.accounts
  grid.append(card('账号服务', { src: '/account/api/count', note: '登录和注册靠它。每 10 分钟问一次账号总数；账号存在新加坡的 Logto 里，测试站注册的账号也算在内。' },
    acc ? h('p', { text: `HTTP ${acc.http}；共 ${num(acc.accounts)} 个账号` + (acc.new && acc.new['7d'] != null ? `，近 7 天新增 ${num(acc.new['7d'])}` : '') + `；${ago(acc.at)}查的` })
      : h('p', { class: 'err', text: `查不到（${err.accounts || ''}）` })))
  grid.append(card('Agent 服务', { src: '127.0.0.1:8732' },
    h('p', { text: o.agent_service ? `HTTP ${o.agent_service.http}` + (o.agent_service.ok != null ? `，ok=${o.agent_service.ok}` : '') + (o.agent_service.usage_log_failures ? `，调用记录写入失败 ${o.agent_service.usage_log_failures} 次` : '') : `查不到（${err.agent_service || ''}）` })))
  // errors readers' browsers reported in the last 7 days (analytics.js, 12-30)
  const wk = s.visitors && s.visitors.tables ? s.visitors.tables['7'] : null
  if (wk) {
    const ep = wk.event_props || {}
    const jsPages = ep['js-error|page'] || [], loads = ep['load-error|what'] || []
    grid.append(card('网站出错（近 7 天）', { src: 'Umami 事件', note: '读者浏览器里报的错：脚本出错每页最多记 3 次，数据没加载出来每页每处记 1 次。浏览器插件和别的网站的错不算。' },
      jsPages.length || loads.length ? [
        h('p', { class: 'note', text: '数据没加载出来' }), bars(loads.map(([k, v]) => [FAIL_NAMES[k] || k, v]), { limit: 5, empty: '没有' }),
        h('p', { class: 'note', text: '脚本出错的页面' }), bars(jsPages, { limit: 5, empty: '没有' }),
        h('p', { class: 'note', text: '出错信息' }), bars(ep['js-error|msg'] || [], { limit: 5, empty: '没有' }),
      ] : h('p', { class: 'empty', text: '近 7 天没有出错记录。网站 12-30 起才报错，上线新版网站以后才有数。' })))
  }
  const gh = o.github
  grid.append(card('GitHub', { full: true, src: gh ? `查询于 ${bj(gh.at)}` : '' },
    gh ? h('div', {}, h('div', { class: 'tiles' }, tile('Star', gh.stars), tile('Fork', gh.forks), tile('关注', gh.watchers), tile('未关闭的 issue 和 PR', gh.open_issues)),
      table([{ t: '任务', f: (r) => h('a', { href: r.url, target: '_blank', rel: 'noopener', text: r.name }) }, { t: '结果', f: (r) => ({ success: '成功', failure: '失败', cancelled: '取消', skipped: '跳过', timed_out: '超时' }[r.conclusion] || { in_progress: '进行中', queued: '排队中', waiting: '等待中', pending: '等待中' }[r.status] || r.status) },
        { t: '时间', nw: true, f: (r) => bj(r.at) }, { t: '触发', f: (r) => r.event }], gh.workflows))
      : h('p', { class: 'err', text: err.github || '查不到' })))
  grid.append(card('各数据源', { full: true, note: '收集程序每分钟跑一次；Umami 每 10 分钟查一次。' },
    table([{ t: '数据', f: (r) => ({ umami: 'Umami 访客', realtime: 'Umami 实时', ai: 'nginx 日志（AI 和搜索引擎）', subscribe: '订阅库', agent: 'Agent 调用报告' }[r[0]] || r[0]) },
      { t: '上次成功', f: (r) => (r[1].at ? `${bj(r[1].at)}（${ago(r[1].at)}）` : '从没成功过') },
      { t: '问题', f: (r) => (r[1].error ? h('span', { class: 'err', text: r[1].error }) : '—') }], Object.entries(s.sources || {}))))
  out.push(grid)
  return out
}

// ---------------------------------------------------------------- frame
// ---------------------------------------------------------------- 阅读: the site's PDF reader
const SOURCE_NAMES = { arxiv: 'arXiv 论文从 arXiv 加载', copy: 'arXiv 论文从本站副本加载', site: '研报从本站服务器加载' }
const LOAD_NAMES = { '<2s': '2 秒内', '2-5s': '2–5 秒', '5-15s': '5–15 秒', '15-60s': '15–60 秒', '>60s': '超过 1 分钟' }
const TIME_NAMES = { '30s': '满 30 秒', '2m': '满 2 分钟', '5m': '满 5 分钟', '10m': '满 10 分钟' }
const PCT_NAMES = { 25: '读到四分之一', 50: '读到一半', 75: '读到四分之三', 100: '读到最后一页' }
const EXIT_NAMES = { back: '点「论文页 / 研报库」回到站内', source: '点「在 arXiv 打开」' }

// One opening of a PDF as a line: time across, page downwards, so a turn back goes up.
function trailLine(x) {
  const W = 600, H = 64, total = Math.max(1, x.seconds), last = Math.max(2, x.furthest) // the pages reached, not the whole file: small turns stay visible
  const y = (p) => (4 + ((p - 1) / (last - 1)) * (H - 8)).toFixed(1)
  let at = 0
  let d = ''
  for (const [p, s] of x.trail) {
    const from = ((at / total) * W).toFixed(1)
    at += s
    d += `${d ? 'L' : 'M'}${from} ${y(p)}L${((at / total) * W).toFixed(1)} ${y(p)}`
  }
  const el = svg('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', class: 'trail-line', role: 'img', 'aria-label': '翻页过程：横向是时间，纵向是页码' })
  el.append(svg('path', { d, fill: 'none', 'vector-effect': 'non-scaling-stroke' }))
  return el
}
function trailView(x) {
  const facts = x.trail.length
    ? [`共 ${dur(x.seconds)}`, `最远第 ${x.furthest} 页${x.pages ? `，全文 ${x.pages} 页` : ''}`, x.back ? `往回翻 ${x.back} 次` : '没有往回翻']
    : [x.pct ? `读到 ${x.pct}%` : null, x.at_least ? `至少读了 ${dur(x.at_least)}` : null, '没有逐页记录']
  return h('div', { class: 'trail' },
    h('div', { class: 'trail-head' }, h('span', { class: 't', text: bj(x.t) }), h('b', { text: x.title }), h('span', { class: 't', text: facts.filter(Boolean).join('　') })),
    x.topics && x.topics.length ? h('p', { class: 'note', text: `主题：${x.topics.join('、')}` }) : null,
    ...(x.trail.length ? [trailLine(x), ...trailSteps(x)] : []))
}
// The page turns, grouped by the section they fall in, in the order read; then the pages stayed on
// longest, with the figures and tables on them.
function trailSteps(x) {
  const chip = ([p, s], i) => h('li', { class: [s < 2 ? 'pass' : '', i && p < x.trail[i - 1][0] ? 'back' : ''].join(' ').trim() || null, title: ((x.figures || {})[p] || []).join('\n') || null },
    h('span', { text: `第 ${p} 页` }), h('span', { class: 't', text: s ? dur(s) : '划过' }))
  if (!x.sections || !x.sections.length) return [h('ol', { class: 'trail-pages' }, ...x.trail.map(chip)), h('p', { class: 'note', text: '这份 PDF 的章节还没提取。' })]
  const groups = []
  x.trail.forEach((step, i) => {
    const name = x.section_names[x.sections[i]] || '未识别到章节'
    const g = groups[groups.length - 1]
    if (g && g.name === name) { g.secs += step[1]; g.steps.push([step, i]) } else groups.push({ name, secs: step[1], steps: [[step, i]] })
  })
  const stays = {}
  for (const [p, s] of x.trail) stays[p] = (stays[p] || 0) + s
  const longest = Object.entries(stays).filter(([p, s]) => s >= 15 && (x.figures || {})[p]).sort((a, b) => b[1] - a[1]).slice(0, 3)
  return [h('div', { class: 'trail-sections' }, ...groups.map((g) => h('div', { class: 'trail-section' },
    h('div', { class: 'name' }, h('span', { text: g.name }), h('span', { class: 't', text: g.secs ? dur(g.secs) : '划过' })),
    h('ol', { class: 'trail-pages' }, ...g.steps.map(([step, i]) => chip(step, i)))))),
  ...(longest.length ? [h('p', { class: 'note', text: '停得最久的图表页：' + longest.map(([p, s]) => `第 ${p} 页（${dur(s)}）${x.figures[p].slice(0, 2).join('；')}`).join('。') })] : [])]
}
function readerTrails(rows) {
  const box = h('div', { class: 'card' })
  const row = (r) => h('details', { class: 'visit' },
    h('summary', {}, h('span', { class: 't', text: bj(r.last) }), h('span', { text: `读者 ${r.id}` }), h('span', { text: r.place || '地区不明' }),
      h('span', { text: [r.device, r.os, r.browser].filter(Boolean).join(' / ') }),
      h('span', { class: 't', text: `${r.files} 篇，打开 ${r.views.length} 次` })),
    ...r.views.map(trailView))
  const all = rows || []
  box.append(...(all.length ? all.slice(0, 10).map(row) : [h('p', { class: 'empty', text: '还没有' })]))
  if (all.length > 10) {
    const more = h('button', { class: 'link', type: 'button', text: `显示全部 ${all.length} 人`, onclick: () => more.replaceWith(...all.slice(10).map(row)) })
    box.append(more)
  }
  return [h('h2', { text: '每个读者的阅读轨迹' }),
    h('p', { class: 'note', text: '点开一个读者，按时间看读过的每一篇：读的是哪一章、每一页停了多久、按什么顺序翻。线往下是往后翻，往上是往回翻，往回翻到的页边框更深；时长只算页面在前台的时间。读者用编号区分，换设备、换浏览器或到了下个月会变成新编号。这里最多列最近 100 人，更早的记录仍然保存着，可以导出。' }),
    box]
}

function pageReading() {
  const t = T()
  if (!t) return noTable()
  const r = t.reading
  const out = [sourceNote('umami'), ...periodSwitch(true)]
  out.push(h('p', { class: 'note', text: '站内 PDF 阅读器（论文和研报）记下的数据：PDF 加载了多久、有没有人等不及就走了、读到哪、读了多久。每打开一次阅读器算一次阅读；进度和时长每次阅读每个档位只记一次，时长只算页面在前台的时间。' }))
  if (!r || !r.tried) {
    out.push(h('p', { class: 'empty', text: '这段时间还没有阅读器的数据。阅读埋点上线之后才开始记。' }))
    return out
  }
  const prog = Object.fromEntries(r.progress)
  const times = Object.fromEntries(r.time)
  const share = (n) => (r.ready ? `占显示出来的 ${Math.round((100 * n) / r.ready)}%` : '')
  out.push(h('div', { class: 'tiles' },
    tile('打开阅读器', r.tried, { sub: `显示出来 ${num(r.ready)} 次，打不开 ${num(r.error)} 次` }),
    tile('没加载完就走了', r.abandon, { sub: r.abandon_rate == null ? '' : `占打开的 ${r.abandon_rate}%` }),
    tile('读到一半以上', prog['50'], { sub: share(prog['50'] || 0) }),
    tile('读到最后一页', prog['100'], { sub: share(prog['100'] || 0) }),
    tile('读满 2 分钟', times['2m'], { sub: share(times['2m'] || 0) }),
    tile('页数中位数', r.median_pages)))
  out.push(...readerTrails(V().reader_trails))
  out.push(h('h2', { text: '读者把时间花在哪些内容上' }))
  out.push(h('div', { class: 'grid' },
    card('主题', { full: true, src: '按阅读时间排，近 90 天', note: '论文用论文雷达的分类，研报按标题里的研究主题归类。一篇有几个主题时，每个主题都算上这段时间。没有逐页记录的旧阅读按下限算。' },
      table([{ t: '主题', f: (x) => x.topic }, { t: '阅读时间', n: true, f: (x) => dur(x.seconds) }, { t: '人数', n: true, f: (x) => num(x.readers) }, { t: '篇数', n: true, f: (x) => num(x.files) }], V().reading_topics, { empty: '还没有' })),
    card('章节', { full: true, src: '按阅读时间排，近 90 天', note: '一页上有几个章节时，算在这一页开头所在的章节里。封面、目录和参考文献不排。' },
      table([{ t: '论文 / 研报', f: (x) => x.title }, { t: '章节', f: (x) => x.section }, { t: '阅读时间', n: true, f: (x) => dur(x.seconds) }, { t: '人数', n: true, f: (x) => num(x.readers) }], V().reading_sections, { empty: '还没有。逐页记录上线后才会有。' }))))
  out.push(h('h2', { text: '加载、进度和时长' }))
  const grid = h('div', { class: 'grid' })
  for (const [src, s] of Object.entries(r.sources)) {
    grid.append(card(`加载用时：${SOURCE_NAMES[src] || src}`, { src: `显示出来的 ${num(s.ready)} 次`, note: src === 'arxiv' ? 'PDF 由读者的浏览器直接从 arXiv 下载。慢的多半是国内读者。' : null },
      bars(s.load.map(([b, n]) => [LOAD_NAMES[b] || b, n]), { share: true, limit: 5 })))
    grid.append(card(`没加载完就走了：${SOURCE_NAMES[src] || src}`, { src: s.abandon_rate == null ? '' : `${num(s.abandon)} 次，占打开的 ${s.abandon_rate}%`, note: '走之前等了多久。' },
      bars(s.waited.filter(([, n]) => n).map(([b, n]) => [LOAD_NAMES[b] || b, n]), { empty: '没有人等不及就走' })))
  }
  grid.append(card('读到哪', { src: '阅读次数', note: '按读到过的最远一页算：第 1 页是 0%，最后一页是 100%。' },
    bars([['PDF 显示出来', r.ready], ...r.progress.map(([m, n]) => [PCT_NAMES[m] || `${m}%`, n])], { cls: 'funnel', limit: 5 })))
  grid.append(card('读了多久', { src: '阅读次数', note: '只算页面在前台的时间，切到别的标签页不算。' },
    bars([['PDF 显示出来', r.ready], ...r.time.map(([k, n]) => [TIME_NAMES[k] || k, n])], { cls: 'funnel', limit: 5 })))
  grid.append(card('读完去了哪', { src: '次数', note: '关掉标签页、用浏览器后退离开的不在这里。' },
    bars(r.exits.map(([k, n]) => [EXIT_NAMES[k] || k, n]), { empty: '这段时间没有' })))
  out.push(grid)
  out.push(card('每份 PDF', { full: true, src: '按显示出来的次数排，最多 40 份' },
    table([
      { t: '论文 / 研报', f: (x) => x.title },
      { t: '来源', nw: true, f: (x) => ({ site: '本站', copy: '本站副本' }[x.from] || 'arXiv') },
      { t: '显示出来', n: true, f: (x) => num(x.ready) },
      { t: '人数', n: true, f: (x) => num(x.readers) },
      { t: '没加载完就走', n: true, f: (x) => num(x.abandon) },
      { t: '读到一半', n: true, f: (x) => num(x.p50) },
      { t: '读到最后', n: true, f: (x) => num(x.p100) },
      { t: '读满 2 分钟', n: true, f: (x) => num(x.t2m) },
    ], r.files)))
  return out
}

// ---------------------------------------------------------------- 读者 (12-30)
// The top half is the site's sign-in, from the Umami events auth.js sends. The bottom half is each reader's
// answers and requests: this page asks the account service in Singapore for them itself, with the platform's
// own sign-in on the site (same address, so the browser sends that cookie). The dashboard's server never has them.
const WHY_NAMES = { default: '页头或别处的登录按钮', header: '页头登录按钮', auto: '自动弹出', wall: '内容读到一半的登录墙', page: '页面里的登录框',
  prompt: '点了要登录的功能', agent: 'Agent 接入', reports: '卖方投研报告', scholar: '学者名录', industry: '资本与产业', conferences: '会议论文',
  weekly: '订阅周报', request: '提需求', regulation: '监管文件', news: '资讯', launch: '开通提醒', events: '活动日历', paper: '论文',
  download: '下载文件', comment: '评论', tutorial: '教程' }
const STEP_NAMES = { code: '发验证码', verify: '核对验证码', signup: '建账号', password: '密码登录' }
const ERROR_NAMES = { wrongCode: '验证码不对', tooMany: '太频繁', badEmail: '邮箱格式不对', emailRejected: '邮箱收不到信', mailFull: '今天发满了', mailDown: '发信服务出问题', mailBusy: '排队太久', serviceDown: '账号服务没回应', wrongPassword: '密码不对',
  ticketExpired: '注册凭证过期', suspended: '账号被停用', required: '缺必填项', weakPassword: '密码太弱' }
const why = (k) => WHY_NAMES[k] || k
const LIVE = { state: 'idle', at: 0, data: null, error: null }
async function loadReaders(force) {
  if (LIVE.state === 'loading' || (!force && LIVE.state !== 'idle' && Date.now() - LIVE.at < 60_000)) return
  LIVE.state = 'loading'
  try {
    // asked through the dashboard's own server, which holds the key for the account service (12-30)
    const r = await fetch('api/readers', { credentials: 'same-origin', cache: 'no-store' })
    const body = await r.json().catch(() => ({}))
    LIVE.data = r.ok ? body : null
    LIVE.error = r.ok ? null : r.status === 401 ? 'login' : body.error || `HTTP ${r.status}`
  } catch { LIVE.data = null; LIVE.error = 'unreachable' }
  LIVE.state = 'done'
  LIVE.at = Date.now()
  if (S.tab === 'readers') render()
}
// The pages an account read, from the snapshot (Umami ties the visits to the account id; collect.py account_trails)
function trailCell(id) {
  const at = ((S.snap || {}).visitors || {}).account_trails
  const tr = at && at.accounts ? at.accounts[id] : null
  if (!tr) return null
  return h('details', { class: 'trail' }, h('summary', { text: `${num(tr.pageviews)} 页，${num(tr.days)} 天` }),
    h('ul', {}, ...tr.pages.map((p) => h('li', {}, h('span', { class: 'note', text: bj(p.t, true) + '　' }), p.title || p.path))))
}
// Today's downloads and reads of the sell-side reports and reproduction code (12-31, agent/file-quota.mjs):
// from the MCP service on the dashboard's server. A tag when the account reached a daily most.
function filesCell(id) {
  const all = (LIVE.data || {}).files_today || {}
  const e = all.accounts ? all.accounts[id] : null
  if (!e) return null
  const cap = e.downloads >= (all.download_per_day ?? 30) ? '下载到上限' : e.reads >= (all.read_per_day ?? 100) ? '阅读到上限' : ''
  return h('span', {}, `${num(e.downloads)} / ${num(e.reads)}`, cap ? h('span', { class: 'tag pending', text: cap }) : null)
}
function readersLive() {
  const out = [h('h2', { text: '每位读者的回答和需求' })]
  if (LIVE.state !== 'done') { loadReaders(); out.push(h('p', { class: 'empty', text: '正在向账号服务要数据…' })); return out }
  if (LIVE.error) {
    const text = {
      login: '看板的登录过期了，刷新页面重新输入看板密码。',
      no_key: '看板服务器上还没放取读者资料的钥匙（~/admin-dash/dashboard.key），放好以前这部分是空的。',
      bad_key: '看板服务器的钥匙和新加坡账号服务的对不上，两边要换成同一把（README「每位读者的回答和需求」）。',
      unreachable: '新加坡的账号服务连不上，稍后再试。',
      unavailable: '账号服务暂时问不到 Logto，稍后再试。',
    }[LIVE.error] || `账号服务没给数据（${LIVE.error}）`
    out.push(h('p', { class: 'empty' }, text, ' ',
      h('button', { class: 'link', text: '重新取', onclick: () => { LIVE.state = 'idle'; loadReaders(true); render() } })))
    return out
  }
  const d = LIVE.data
  const asked = d.requests.filter((r) => r.status === 'received').length
  out.push(h('p', { class: 'note', text: `${bj(d.at, true)} 从新加坡的账号服务取到；这些资料只在这个页面里显示，不存到看板的服务器上。测试站注册的账号也在里面。「看过的页面」是登录以后在 Umami 里记下的，近 90 天、每人最近 30 页；12-30 新版网站上线以后才有。` }))
  out.push(h('div', { class: 'tiles' },
    tile('账号', d.accounts),
    tile('填完引导', d.onboarded, { sub: d.accounts ? `占 ${Math.round((100 * d.onboarded) / d.accounts)}%` : null }),
    tile('提的需求', d.requests.length, { sub: `还没处理 ${num(asked)}` }),
    tile('近 7 天来过', ((S.snap.visitors || {}).account_trails || {}).active_7d ?? null, { sub: '登录后看过页面的账号', na: '还没有' })))
  const grid = h('div', { class: 'grid' })
  const sorted = (o) => Object.entries(o || {}).sort((a, b) => b[1] - a[1])
  grid.append(card('用途', { note: '一个人可以选几项。没填完引导的人不在里面。' }, bars(sorted(d.purposes), { empty: '还没有人填' })))
  grid.append(card('身份', {}, bars(sorted(d.roles), { share: true })))
  out.push(grid)
  const filt = S.liveFilter || (S.liveFilter = { q: '' })
  const holder = h('div', {})
  const draw = () => {
    const q = filt.q.trim().toLowerCase()
    const rows = d.readers.filter((r) => !q || [r.email, r.affiliation, r.role, ...r.purposes, ...r.details, r.note].some((x) => x && x.toLowerCase().includes(q)))
    holder.replaceChildren(table([
      { t: '注册', nw: true, f: (r) => (r.created_at ? bj(r.created_at, true) : null) },
      { t: '邮箱', f: (r) => r.email },
      { t: '身份', nw: true, f: (r) => r.role },
      { t: '单位', f: (r) => r.affiliation },
      { t: '用途', f: (r) => (r.onboarded ? r.purposes.join('、') || '（没选）' : h('span', { class: 'tag pending', text: '没填完引导' })) },
      { t: '细项', f: (r) => (r.details.length ? h('div', {}, ...r.details.map((x) => h('div', { text: x }))) : null) },
      { t: '补充', f: (r) => r.note },
      { t: '最近登录', nw: true, f: (r) => (r.last_sign_in_at ? ago(r.last_sign_in_at) : null) },
      { t: '看过的页面', f: (r) => trailCell(r.id) },
      { t: '今天下载 / 阅读', nw: true, f: (r) => filesCell(r.id) },
    ], rows, { empty: '没有符合的读者' }))
  }
  draw()
  out.push(card(`读者（${num(d.readers.length)}）`, { full: true }, h('div', { class: 'row' }, searchBox('搜邮箱、单位、用途', (v) => { filt.q = v; draw() }, filt.q)), holder))
  const STATUS = { received: ['还没处理', 'pending'], reviewing: ['在看', 'pending'], scheduled: ['排上了', 'subscribed'], live: ['已上线', 'subscribed'], declined: ['不做', ''] }
  out.push(card(`读者提的需求（${num(d.requests.length)}）`, { full: true, note: '读者在「意见与需求」里提交的。处理、回复还是在原来的地方做，这里只看。' }, table([
    { t: '时间', nw: true, f: (r) => bj(r.created_at, true) },
    { t: '类型', nw: true, f: (r) => r.kind },
    { t: '内容', f: (r) => h('div', {}, h('div', { text: r.text }), r.ref ? h('div', { class: 'note', text: '参考：' + r.ref }) : null) },
    { t: '状态', nw: true, f: (r) => { const [label, cls] = STATUS[r.status] || [r.status, '']; return h('span', { class: 'tag ' + cls, text: label }) } },
    { t: '邮箱', f: (r) => r.email },
  ], d.requests, { empty: '还没有人提' })))
  return out
}
const AREA_NAMES = { 'arxiv/papers': '论文雷达', 'arxiv/semantic': '论文雷达（语义搜索）', 'arxiv/nber': 'NBER 工作论文', 'library/scholars': '学者名录',
  'library/reports': '卖方投研报告', 'library/papers': '期刊与工作论文', 'library/conferences': '会议论文', 'library/overseas': '海外机构研究',
  'library/opensource': '开源项目', capital: '资本', industry: '产业', news: '资讯', events: '活动', regulation: '监管', atlas: '全景图', home: '首页' }
const areaName = (k) => AREA_NAMES[k] || k
const FAIL_NAMES = { radar: '论文雷达各页', 'radar-papers': '论文雷达列表', 'radar-semantic': '雷达语义搜索', conference: '会议页', 'cs-conferences': '计算机会议',
  scholars: '学者名录', 'home-radar': '首页的雷达新论文' }
const CHANGE_NAMES = { reading: '收藏页面', follows: '关注期刊和会议', topics: '关注的方向', feeds: '周报栏目', subscribed: '订阅或退订周报', language: '语言',
  overview: '概览里的模块', overview_left: '概览版面', role: '身份', org: '单位', skills: '技能', launchNotify: '开通提醒' }
// 功能使用 (12-30): what readers do besides reading, from the events analytics.js and auth.js send
function featureUse(t, props, n) {
  const out = [h('h2', { text: '功能使用' })]
  out.push(h('div', { class: 'tiles' },
    tile('下载文件', n('file-download'), { sub: '数据、代码等不是 PDF 的文件' }),
    tile('打开论文弹窗', n('paper-open'), { sub: '雷达和期刊列表里点开' }),
    tile('改设置', n('account-change'), { sub: '登录后改过任一设置的访客' }),
    tile('订阅活动日历', n('calendar-subscribe') + (((props['file-download|ext'] || []).find((x) => x[0] === 'ics') || [0, 0])[1]), { sub: '复制订阅地址或下载 .ics' })))
  const grid = h('div', { class: 'grid' })
  grid.append(card('下载的文件类型', { note: '每点一次算一次；PDF 另在「阅读」页。' }, bars((props['file-download|ext'] || []).map(([k, v]) => [k === 'none' ? '（没有扩展名）' : '.' + k, v]))))
  grid.append(card('下载最多的文件', {}, bars(props['file-download|file'] || [], { limit: 8 })))
  grid.append(card('登录后改了哪些设置', { note: '同一页面同一项只算一次。引导里的回答不算在这里。' }, bars((props['account-change|what'] || []).map(([k, v]) => [CHANGE_NAMES[k] || k, v]))))
  const req = t.funnels.find((f) => f.name === '需求表单')
  if (req) grid.append(card('需求表单', { note: '打开「意见与需求」表单到提交成功；同样的话一天内重复提交不算。' }, funnel(req.steps)))
  grid.append(card('论文弹窗从哪里打开', {}, bars((props['paper-open|source'] || []).map(([k, v]) => [{ radar: '论文雷达', journal: '期刊列表' }[k] || k, v]))))
  grid.append(card('筛选按钮用在哪些栏目', { note: '每页每个栏目只算一次。' }, bars((props['filter|area'] || []).map(([k, v]) => [areaName(k), v]))))
  grid.append(card('切换语言和深浅色', {}, bars([
    ...(props['lang-switch|to'] || []).map(([k, v]) => [`切到${{ en: '英文', zh: '中文', 'zh-CN': '中文' }[k] || k}`, v]),
    ...(props['theme-toggle|to'] || []).map(([k, v]) => [k === 'dark' ? '切到深色' : '切到浅色', v])], { empty: '这段时间没人切换' })))
  out.push(grid)
  return out
}
// 大家在搜什么 (12-30): the words typed into the site's search boxes, by part of the site
function searchBlock(t) {
  const all = t.searches || {}
  const areas = Object.keys(all)
  const out = [h('h2', { text: '大家在搜什么' })]
  if (!areas.length) { out.push(h('p', { class: 'empty', text: '这段时间还没有搜索记录。网站 12-30 起才记搜索词，上线新版网站以后才有数。' })); return out }
  if (!areas.includes(S.searchArea)) S.searchArea = areas[0]
  out.push(h('div', { class: 'row' }, seg(areas.map((a) => [a, `${areaName(a)}（${num(all[a].n)}）`]), S.searchArea, (k) => { S.searchArea = k; render() })))
  const a = all[S.searchArea]
  const grid = h('div', { class: 'grid' })
  grid.append(card(`热门搜索词 · ${areaName(S.searchArea)}`, { note: `${num(a.visitors)} 位访客搜了 ${num(a.n)} 次。同一页面同样的词只算一次，英文按小写合并。` }, bars(a.top, { limit: 10 })))
  grid.append(card('没搜到结果的词', { note: '页面上显示 0 条结果时记下的。内容缺口和该加的同义词从这里找。' }, bars(a.empty, { limit: 10, empty: '都搜到了' })))
  out.push(grid)
  return out
}
function pageReaders() {
  const t = T()
  const out = []
  if (!t) out.push(...noTable())
  else {
    out.push(sourceNote('umami'), ...periodSwitch(false))
    const ev = t.events.reduce((m, e) => (m[e.name] = e, m), {})
    const n = (k) => (ev[k] ? ev[k].visitors : 0)
    const props = t.event_props || {}
    const fun = t.funnels.find((f) => f.name === '网站注册')
    out.push(h('h2', { text: '网站登录和注册' }))
    if (!n('login-shown') && !n('login-wall') && !n('login-code')) out.push(h('p', { class: 'empty', text: '这段时间还没有登录记录。网站 12-30 起才发这些事件，上线新版网站以后才有数。' }))
    out.push(h('div', { class: 'tiles' },
      tile('看到登录框', fun ? fun.steps[0].n : null, { sub: `其中被登录墙挡住 ${num(n('login-wall'))}` }),
      tile('发出验证码', n('login-code')),
      tile('新注册', n('signup-done'), { sub: `填完引导 ${num(n('onboarding-done'))}` }),
      tile('老读者登录', n('login-verified') - ((props['login-verified|who'] || []).find((x) => x[0] === 'new') || [0, 0])[1] + n('login-password'), { sub: '验证码或密码登录的访客数' }),
      tile('关掉没登录', n('login-close'))))
    const grid = h('div', { class: 'grid' })
    if (fun) grid.append(card(`注册转化（${periodText()}）`, { src: 'Umami 事件', umami: 'events', note: '同一位访客在这段时间里先后做到哪一步，只算新读者。第三步以后是新读者，所以从第二步到第三步还会少掉老读者。' }, funnel(fun.steps)))
    grid.append(card('从哪里弹出登录', { note: '登录框每弹出一次算一次。' }, bars((props['login-shown|why'] || []).map(([k, v]) => [why(k), v]))))
    grid.append(card('发出验证码时是因为什么', { note: '读者真的填了邮箱、发了验证码时，登录框是从哪里弹出的。' }, bars((props['login-code|why'] || []).map(([k, v]) => [why(k), v]))))
    const errSteps = (props['login-error|step'] || []).map(([k, v]) => [STEP_NAMES[k] || k, v])
    grid.append(card('出错', { note: '每出错一次算一次。账号服务没回应多了，去运维页看账号服务。' },
      errSteps.length ? [h('p', { class: 'note', text: '哪一步' }), bars(errSteps, { limit: 4 }),
        h('p', { class: 'note', text: '什么错' }), bars((props['login-error|error'] || []).map(([k, v]) => [ERROR_NAMES[k] || k, v]), { limit: 4 })]
        : h('p', { class: 'empty', text: '没有出错' })))
    grid.append(card('登录墙出现在哪些页面', { note: '每个页面只算第一次挡住。' }, bars(props['login-wall|page'] || [], { limit: 5 })))
    out.push(grid)
    out.push(...featureUse(t, props, n), ...searchBlock(t))
  }
  out.push(...readersLive())
  return out
}

const PAGES = { overview: pageOverview, subscribe: pageSubscribe, readers: pageReaders, visitors: pageVisitors, paths: pagePaths, reading: pageReading, ai: pageAiAgent, ops: pageOps }

function render() {
  const view = $('#view')
  const tabs = $('#tabs')
  tabs.hidden = false
  tabs.replaceChildren(...TABS.map(([k, label]) => h('button', { role: 'tab', 'aria-selected': String(k === S.tab), text: label, onclick: () => { S.tab = k; location.hash = k; render(); window.scrollTo(0, 0) } })))
  $('#updated').textContent = `数据更新于 ${bj(S.snap.generated_at)}（${ago(S.snap.generated_at)}）`
  $('#demo').hidden = !S.snap.demo
  $('#logout').hidden = false
  let body
  CHARTS.length = 0 // charts of the page being left are not redrawn on resize
  try {
    body = PAGES[S.tab]()
  } catch (e) {
    body = [h('p', { class: 'err', text: `这一页没画出来：${e.message}` })]
    console.error(e)
  }
  view.replaceChildren(...body.filter(Boolean))
  view.querySelectorAll('.tiles').forEach((el) => {
    const n = el.children.length
    el.style.setProperty('--cols', String(n <= 6 ? n : Math.ceil(n / 2)))
  })
  CHARTS.forEach((d) => d())
}

async function load() {
  const r = await fetch('api/snapshot', { credentials: 'same-origin', cache: 'no-store' })
  if (r.status === 401) return showLogin()
  if (!r.ok) {
    const e = await r.json().catch(() => ({}))
    $('#view').replaceChildren(h('p', { class: 'err', text: e.message || `取数据失败（HTTP ${r.status}）` }))
    return
  }
  const snap = await r.json()
  const same = S.snap && S.snap.generated_at === snap.generated_at
  S.snap = snap
  $('#login').hidden = true
  if (!same) render()
  else $('#updated').textContent = `数据更新于 ${bj(snap.generated_at)}（${ago(snap.generated_at)}）`
}

function showLogin() {
  $('#tabs').hidden = true
  $('#logout').hidden = true
  $('#view').replaceChildren()
  $('#login').hidden = false
  $('#pw').focus()
}

$('#login-form').addEventListener('submit', async (ev) => {
  ev.preventDefault()
  const msg = $('#login-msg')
  msg.textContent = ''
  const r = await fetch('api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
    body: JSON.stringify({ password: $('#pw').value }) })
  $('#pw').value = ''
  if (r.ok) return load()
  const e = await r.json().catch(() => ({}))
  msg.textContent = e.message || `登录失败（HTTP ${r.status}）`
})
$('#logout').addEventListener('click', async () => {
  await fetch('api/logout', { method: 'POST', credentials: 'same-origin' })
  S.snap = null
  showLogin()
})

S.tab = PAGES[location.hash.slice(1)] ? location.hash.slice(1) : 'overview'
window.addEventListener('hashchange', () => {
  const k = location.hash.slice(1)
  if (PAGES[k] && k !== S.tab && S.snap) { S.tab = k; render() }
})
load()
// fetch again every minute, but do not redraw under someone typing or choosing in a dropdown
setInterval(() => {
  const busy = document.querySelector('.dd.open') || (document.activeElement && document.activeElement.tagName === 'INPUT')
  if (S.snap && !document.hidden && !busy) load()
}, 60000)
