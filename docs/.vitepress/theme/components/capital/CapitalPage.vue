<script setup>
// 资本：AI × 金融的融资与交易（/capital/、/en/capital/）。独立一级栏目，版式沿用会议日程页和监管页（events.css）：
// 整页宽的标题、说明和筛选（方向 / 类型 / 地区 / 年份）；左栏依次是近 12 个月的数字带、季度走势、业务方向分布、交易列表、活跃投资方；
// 右栏写收录标准、金额口径和来源（手机上移到页尾）。数据在 data/capital/capital.json，构建时读入，页面不靠 JavaScript 也完整；
// 浏览器里把「今天」换成当天，筛选条件写进网址（?task=…&type=…&region=…&year=…），?company=公司编号 只看这家公司（和其他筛选一样放在参数里；用 # 会被当成页内锚点，构建时的链接检查找不到）。
import { computed, onMounted, ref, watch } from 'vue'
import { requireLogin, auth, signedIn } from '../../auth.js'
import { useI18n } from '../../i18n/index.js'
import { data } from '../../capital.data.js'
import { capital, tasks, dealTypes, stages, levels, regions, usd, quarters, byTask, investors, lastYear, filterDeals, mainRegions } from './capital.mjs'
import '../events/events.css'
import './capital.css'
import LoginCut from '../auth/LoginCut.vue'
import { afterElement } from '../auth/cut.mjs'

const { t, link, code } = useI18n()
// 登录墙样稿（用户 12-27 定）：「交易列表 共 N 笔」这行还能看到，下面的交易要登录
const root = ref(null)
const listCut = () => afterElement(root.value, root.value?.querySelector('#cp-list')?.closest('.ev-block-head'), 12)
const L = computed(() => (code.value === 'zh' ? 0 : 1))
const name = (pair) => pair[L.value]

const parsed = data.deals?.length ? capital(data) : { companies: new Map(), deals: [] }
const all = parsed.deals
const fx = data.fx?.rates || {}
const beijing = (time) => new Date(time + 8 * 3600000).toISOString().slice(0, 10)
const today = ref(beijing(data.builtAt))

// ---- 筛选 ------------------------------------------------------------------------------------------
const empty = { task: '', type: '', region: '', year: '', company: '' }
const f = ref({ ...empty })
const keys = ['task', 'type', 'region', 'year']
const years = [...new Set(all.map((d) => d.date.slice(0, 4)))].sort().reverse()
const main = mainRegions(all)
const present = (pick, table) => Object.fromEntries(Object.entries(table).filter(([value]) => all.some((d) => pick(d) === value)))
const inRegion = (r, value) => (value === 'other' ? !main.has(r) : r === value)
const mainTable = { ...present((d) => d.companyRow.region, Object.fromEntries(Object.entries(regions).filter(([r]) => main.has(r)))), other: ['其他', 'Other'] }
// 每组：[筛选键, 选项表, 判断一笔交易是否属于某个选项]。地区只列常见的，其余合成「其他」；
// 在地图上点了不常见的地区时，临时把它加进选项里。
const groups = computed(() => [
  ['task', present((d) => d.companyRow.task, tasks), (d, v) => d.companyRow.task === v],
  ['type', present((d) => d.type, dealTypes), (d, v) => d.type === v],
  ['region', f.value.region && !mainTable[f.value.region] ? { ...mainTable, [f.value.region]: regions[f.value.region] } : mainTable, (d, v) => inRegion(d.companyRow.region, v)],
  ['year', Object.fromEntries(years.map((y) => [y, [y, y]])), (d, v) => d.date.startsWith(v)],
])
const scoped = (skip) => filterDeals(all, { ...f.value, [skip]: '' }, main).filter((d) => !f.value.company || d.company === f.value.company)
const count = (key, value, match) => scoped(key).filter((d) => match(d, value)).length
const applyFilters = (next, reason = 'capital') => requireLogin(reason, () => { f.value = next })
const toggle = (key, value) => applyFilters({ ...f.value, [key]: f.value[key] === value ? '' : value })
const filtered = computed(() => Object.values(f.value).some(Boolean))
const clear = () => applyFilters({ ...empty })
const shown = computed(() => filterDeals(all, f.value, main).filter((d) => !f.value.company || d.company === f.value.company))
const companyName = computed(() => (f.value.company ? name(parsed.companies.get(f.value.company)?.name || ['', '']) : ''))

// A shared filter URL, including a company link opened in a new tab, is
// restored after sign-in. Do not show filtered figures behind the guest form.
function readFilters() {
  const q = new URLSearchParams(location.search)
  const next = { ...empty }
  for (const k of keys) if (q.get(k) && (groups.value.find(([g]) => g === k)[1][q.get(k)] || (k === 'region' && all.some((d) => d.companyRow.region === q.get(k))))) next[k] = q.get(k)
  if (parsed.companies.has(q.get('company'))) next.company = q.get('company')
  f.value = next
}
onMounted(() => {
  today.value = beijing(Date.now())
  if (signedIn.value) readFilters()
})
watch(signedIn, (active) => {
  if (active) readFilters()
  else f.value = { ...empty }
})
watch(f, (v) => {
  if (typeof window === 'undefined') return
  const q = new URLSearchParams()
  for (const k of keys) if (v[k]) q.set(k, v[k])
  if (v.company) q.set('company', v.company)
  const url = location.pathname + (q.size ? '?' + q : '')
  history.replaceState(history.state, '', url)
})

// ---- 金额和日期的写法 ---------------------------------------------------------------------------------
const trim = (x) => String(Number(x.toFixed(2)))
const zhCurrency = (cur) => (cur === 'CNY' ? '元' : new Intl.DisplayNames(['zh'], { type: 'currency' }).of(cur))
function money(amount, cur) {
  if (amount == null) return t('capital.undisclosed')
  if (L.value) return new Intl.NumberFormat('en', { style: 'currency', currency: cur, notation: 'compact', maximumFractionDigits: 2 }).format(amount)
  const unit = zhCurrency(cur)
  if (amount >= 1e8) return `${trim(amount / 1e8)} 亿${unit}`
  if (amount >= 1e4) return `${trim(amount / 1e4)} 万${unit}`
  return `${amount} ${unit}`
}
const dollars = (v) => money(v, 'USD')
const fullDate = (d) => (L.value
  ? new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(d + 'T00:00:00Z'))
  : `${d.slice(0, 4)} 年 ${Number(d.slice(5, 7))} 月 ${Number(d.slice(8))} 日`)
const shortDate = (d) => (L.value
  ? new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(d + 'T00:00:00Z'))
  : `${Number(d.slice(5, 7))} 月 ${Number(d.slice(8))} 日`)

// ---- 头部、近 12 个月、季度走势、方向分布、投资方 -----------------------------------------------------------
const companyCount = new Set(all.map((d) => d.company)).size
const year = computed(() => lastYear(shown.value, fx, today.value))
const mode = ref('count')
const qs = computed(() => (all.length ? quarters(shown.value, fx, data.since, today.value) : []))
const typeOrder = Object.keys(dealTypes)
const typesShown = computed(() => typeOrder.filter((k) => qs.value.some((q) => q.byType[k])))
const chart = computed(() => {
  const W = 720, H = 220, pad = { l: 36, r: 8, t: 12, b: 28 }
  const rows = qs.value
  const value = (q) => (mode.value === 'count' ? q.count : q.total)
  const max = Math.max(1, ...rows.map(value))
  const step = (W - pad.l - pad.r) / Math.max(rows.length, 1)
  const bw = Math.max(6, Math.min(36, step * 0.62))
  const y = (v) => pad.t + (H - pad.t - pad.b) * (1 - v / max)
  const bars = rows.map((q, i) => {
    const x = pad.l + step * i + (step - bw) / 2
    let segs = []
    if (mode.value === 'count') {
      let base = 0
      for (const k of typeOrder) {
        const n = q.byType[k]
        if (!n) continue
        segs.push({ k, x, w: bw, y: y(base + n), h: y(base) - y(base + n) })
        base += n
      }
    } else if (q.total) {
      segs = [{ k: 'total', x, w: bw, y: y(q.total), h: y(0) - y(q.total) }]
    }
    const label = mode.value === 'count'
      ? t('capital.trendQuarter', { q: q.id, n: q.count })
      : t('capital.trendQuarterAmount', { q: q.id, v: dollars(q.total), known: q.known })
    return { id: q.id, segs, label, x: x + bw / 2, tick: q.id.endsWith('Q1') ? q.id.slice(0, 4) : '' }
  })
  // 笔数只标整数：最高不到 4 笔时只标 0 和最高值，免得中间那条刻度和两头重复
  const marks = mode.value === 'count' && max < 4 ? [0, max] : [0, mode.value === 'count' ? Math.round(max / 2) : max / 2, max]
  const ticks = marks.map((v) => ({ y: y(v), text: mode.value === 'count' ? String(v) : (v ? dollars(Math.round(v)) : '0') }))
  return { W, H, bars, ticks, base: y(0), left: pad.l }
})
const taskRows = computed(() => {
  const rows = byTask(scoped('task'), fx)
  const max = Math.max(1, ...rows.map((r) => r.count))
  return rows.map((r) => ({ ...r, width: (r.count / max) * 100 }))
})
// 地区分布：每个地区一个圆点，面积按当前筛选（地区除外）下的笔数；点圆点筛选地区。
const world = data.world
const mapDots = computed(() => {
  if (!world) return []
  const n = new Map()
  for (const d of scoped('region')) n.set(d.companyRow.region, (n.get(d.companyRow.region) || 0) + 1)
  const max = Math.max(1, ...n.values())
  return [...n].filter(([r]) => world.points[r]).map(([r, c]) => {
    const [x, y] = world.points[r]
    return { r, c, x, y, size: Math.max(3.5, 40 * Math.sqrt(c / max)), on: f.value.region === r || (f.value.region === 'other' && !main.has(r)) }
  }).sort((a, b) => b.size - a.size) // 大的先画，小的压在上面
})
const mapLabels = computed(() => mapDots.value.filter((p) => p.size >= 13))
// 欧洲放大图：同一张底图换个取景框，嵌在左下角的空海面上。圆点和数字按放大倍数缩回，看上去比主图略小。
const eu = world?.europe
const euZoom = eu ? eu.inset[2] / eu.box[2] : 1
const euDots = computed(() => {
  if (!eu) return []
  const [bx, by, bw, bh] = eu.box
  return mapDots.value.filter((p) => p.x >= bx && p.x <= bx + bw && p.y >= by && p.y <= by + bh).map((p) => ({ ...p, rr: (p.size * 0.8) / euZoom }))
})
const euLabels = computed(() => euDots.value.filter((p) => p.rr * euZoom >= 9))
const pickRegion = (r) => toggle('region', r)
const topInvestors = computed(() => investors(shown.value, 15))

// ---- 交易列表 ----------------------------------------------------------------------------------------
const PAGE = 80
const limit = ref(PAGE)
watch(f, () => { limit.value = PAGE })
const visible = computed(() => shown.value.slice(0, limit.value))
const typeText = (d) => [name(dealTypes[d.type]), d.round].filter(Boolean).join(' · ')
function people(d) {
  const lead = d.lead
  const rest = d.investors.filter((n) => !lead.includes(n))
  const out = lead.map((n) => ({ n, lead: true }))
  const room = Math.max(0, 4 - out.length)
  out.push(...rest.slice(0, room).map((n) => ({ n, lead: false })))
  return { list: out, more: d.investors.length - out.length }
}
const newsOf = (d) => data.newsLinks?.[code.value]?.[d.id] || null
// The story's own page; data built before story pages existed: its anchor on the issue page.
const newsHref = (n) => (n.id ? link(`/news/item/${n.id}/`) : link(`/news/${n.week}/`) + `#story-${n.key}`)
const companyHref = (id) => link('/capital/') + '?company=' + encodeURIComponent(id)
const pickCompany = (id) => applyFilters({ ...empty, company: id }, 'capitalCompany')
</script>

<template>
  <div ref="root" class="page capital">
    <LoginCut :target="root" :cut="listCut" :title="t('auth.cutCapitalTitle')" :lead="t('auth.cutCapitalLead', { n: shown.length })" />
    <header class="ev-head">
      <h1>{{ t('capital.title') }}</h1>
      <p class="ev-lead m-long">{{ t('capital.lead') }}</p>
      <p class="ev-lead m-short">{{ t('capital.leadShort') }}</p>
      <dl class="ev-stats">
        <div><dt>{{ t('capital.statDeals') }}</dt><dd><b>{{ all.length }}</b> {{ t('capital.statDealsUnit') }}</dd></div>
        <div><dt>{{ t('capital.statCompanies') }}</dt><dd><b>{{ companyCount }}</b> {{ t('capital.statCompaniesUnit') }}</dd></div>
        <div v-if="data.since"><dt>{{ t('capital.statSince') }}</dt><dd><b>{{ data.since.slice(0, 7) }}</b></dd></div>
        <div v-if="data.checked"><dt>{{ t('capital.statChecked') }}</dt><dd><b>{{ data.checked }}</b></dd></div>
      </dl>
    </header>

    <div class="ev-filters" role="group" :aria-label="t('capital.filterLabel')">
      <div v-for="[key, table, match] in groups" :key="key" class="ev-filter">
        <span class="ev-filter-name">{{ t(`capital.filter${key[0].toUpperCase() + key.slice(1)}`) }}</span>
        <button type="button" :aria-pressed="!f[key]" @click="toggle(key, '')">{{ t('capital.all') }}</button>
        <button v-for="(label, value) in table" :key="value" type="button" :aria-pressed="f[key] === value" @click="toggle(key, value)">
          {{ name(label) }}<small>{{ count(key, value, match) }}</small>
        </button>
      </div>
      <div v-if="f.company" class="ev-filter">
        <span class="ev-filter-name"></span>
        <button type="button" aria-pressed="true" @click="toggle('company', '')">{{ t('capital.onlyCompany', { name: companyName }) }} ×</button>
      </div>
      <button v-if="filtered" type="button" class="ev-clear" @click="clear">{{ t('capital.clear') }}</button>
    </div>

    <div class="ev-layout">
      <div class="ev-main">
        <!-- 近 12 个月 -->
        <section class="ev-block" aria-labelledby="cp-year">
          <div class="ev-block-head"><h2 id="cp-year">{{ t('capital.yearTitle') }}</h2><p>{{ t('capital.yearLead', { from: fullDate(year.from), to: fullDate(today) }) }}</p></div>
          <dl class="cp-band">
            <div><dt>{{ t('capital.yearDeals') }}</dt><dd><b>{{ year.count }}</b></dd></div>
            <div><dt>{{ t('capital.yearTotal') }}</dt><dd><b>{{ year.known ? dollars(year.total) : t('capital.none') }}</b><small>{{ t('capital.yearTotalNote', { known: year.known, count: year.count }) }}</small></dd></div>
            <div><dt>{{ t('capital.yearTop') }}</dt><dd>
              <template v-if="year.top"><b>{{ money(year.top.deal.amount, year.top.deal.currency) }}</b><small><a class="vp-raw" :href="companyHref(year.top.deal.company)" @click.prevent="pickCompany(year.top.deal.company)">{{ name(year.top.deal.companyRow.name) }}</a> · {{ typeText(year.top.deal) }}</small></template>
              <b v-else>{{ t('capital.none') }}</b>
            </dd></div>
          </dl>
        </section>

        <!-- 季度走势 -->
        <section v-if="qs.length" class="ev-block" aria-labelledby="cp-trend">
          <div class="ev-block-head cp-head-row">
            <div><h2 id="cp-trend">{{ t('capital.trendTitle') }}</h2><p>{{ t('capital.trendLead') }}</p></div>
            <div class="cp-switch" role="group">
              <button type="button" :aria-pressed="mode === 'count'" @click="mode = 'count'">{{ t('capital.trendCount') }}</button>
              <button type="button" :aria-pressed="mode === 'amount'" @click="mode = 'amount'">{{ t('capital.trendAmount') }}</button>
            </div>
          </div>
          <figure class="cp-chart">
            <svg :viewBox="`0 0 ${chart.W} ${chart.H}`" role="img" :aria-label="t('capital.trendTitle')">
              <g class="cp-grid">
                <g v-for="tk in chart.ticks" :key="tk.y"><line :x1="chart.left" :x2="chart.W" :y1="tk.y" :y2="tk.y" /><text :x="chart.left - 6" :y="tk.y + 4" text-anchor="end">{{ tk.text }}</text></g>
              </g>
              <g v-for="b in chart.bars" :key="b.id">
                <title>{{ b.label }}</title>
                <rect v-for="s in b.segs" :key="s.k" :class="`cp-t-${s.k}`" :x="s.x" :y="s.y" :width="s.w" :height="Math.max(s.h, 0)" rx="2" />
                <text v-if="b.tick" class="cp-tick" :x="b.x" :y="chart.base + 18" text-anchor="middle">{{ b.tick }}</text>
              </g>
            </svg>
            <figcaption v-if="mode === 'count'" class="cp-legend">
              <span v-for="k in typesShown" :key="k"><i :class="`cp-t-${k}`" aria-hidden="true"></i>{{ name(dealTypes[k]) }}</span>
            </figcaption>
          </figure>
          <p class="cp-chart-note">{{ t('capital.trendNote') }}</p>
        </section>

        <!-- 业务方向 -->
        <section class="ev-block" aria-labelledby="cp-task">
          <div class="ev-block-head"><h2 id="cp-task">{{ t('capital.taskTitle') }}</h2><p>{{ t('capital.taskLead') }}</p></div>
          <ul class="cp-tasks">
            <li v-for="r in taskRows" :key="r.task">
              <button type="button" :aria-pressed="f.task === r.task" @click="toggle('task', r.task)">
                <span class="cp-task-name">{{ name(tasks[r.task]) }}</span>
                <span class="cp-task-bar" aria-hidden="true"><i :style="{ inlineSize: r.width + '%' }"></i></span>
                <span class="cp-task-num">{{ t('capital.taskRow', { n: r.count }) }}<small v-if="r.known">{{ dollars(r.total) }}</small></span>
              </button>
            </li>
          </ul>
        </section>

        <!-- 地区分布 -->
        <section v-if="world && mapDots.length" class="ev-block" aria-labelledby="cp-map">
          <div class="ev-block-head"><h2 id="cp-map">{{ t('capital.mapTitle') }}</h2><p>{{ t('capital.mapLead') }}</p></div>
          <figure class="cp-map">
            <svg :viewBox="`0 0 ${world.width} ${world.height}`" role="img" :aria-label="t('capital.mapTitle')">
              <path class="cp-land" :d="world.land" />
              <g v-for="p in mapDots" :key="p.r" class="cp-dot" :class="{ on: p.on }" role="button" tabindex="0" :aria-pressed="p.on"
                :aria-label="`${name(regions[p.r])} ${t('capital.taskRow', { n: p.c })}`" @click="pickRegion(p.r)" @keydown.enter.prevent="pickRegion(p.r)" @keydown.space.prevent="pickRegion(p.r)">
                <title>{{ name(regions[p.r]) }} · {{ t('capital.taskRow', { n: p.c }) }}</title>
                <circle :cx="p.x" :cy="p.y" :r="p.size" />
              </g>
              <g class="cp-map-labels" aria-hidden="true">
                <text v-for="p in mapLabels" :key="p.r" :class="{ on: p.on }" :x="p.x" :y="p.y + 5" text-anchor="middle">{{ p.c }}</text>
              </g>
              <template v-if="eu">
                <rect class="cp-eu-frame" :x="eu.box[0]" :y="eu.box[1]" :width="eu.box[2]" :height="eu.box[3]" rx="3" />
                <g class="cp-eu" aria-hidden="true">
                  <rect class="cp-eu-bg" :x="eu.inset[0]" :y="eu.inset[1]" :width="eu.inset[2]" :height="eu.inset[3]" rx="6" />
                  <svg :x="eu.inset[0]" :y="eu.inset[1]" :width="eu.inset[2]" :height="eu.inset[3]" :viewBox="eu.box.join(' ')">
                    <path class="cp-land" :d="world.land" vector-effect="non-scaling-stroke" />
                    <g v-for="p in euDots" :key="p.r" class="cp-dot" :class="{ on: p.on }" @click="pickRegion(p.r)">
                      <title>{{ name(regions[p.r]) }} · {{ t('capital.taskRow', { n: p.c }) }}</title>
                      <circle :cx="p.x" :cy="p.y" :r="p.rr" vector-effect="non-scaling-stroke" />
                    </g>
                    <g class="cp-map-labels">
                      <text v-for="p in euLabels" :key="p.r" :class="{ on: p.on }" :x="p.x" :y="p.y + 4 / euZoom" :style="{ fontSize: 11 / euZoom + 'px', strokeWidth: 3 / euZoom + 'px' }" text-anchor="middle">{{ p.c }}</text>
                    </g>
                  </svg>
                  <text class="cp-eu-name" :x="eu.inset[0] + 10" :y="eu.inset[1] + 20">{{ t('capital.mapEurope') }}</text>
                </g>
              </template>
            </svg>
            <figcaption>{{ t('capital.mapNote') }}</figcaption>
          </figure>
        </section>

        <!-- 交易列表 -->
        <section class="ev-block" aria-labelledby="cp-list" :inert="auth.ready && !signedIn || undefined">
          <div class="ev-block-head"><h2 id="cp-list">{{ t('capital.listTitle') }}<small class="cp-count">{{ t('capital.listCount', { n: shown.length }) }}</small></h2><p>{{ t('capital.listLead') }}</p></div>
          <p v-if="!shown.length" class="ev-empty">{{ t('capital.listEmpty') }}</p>
          <ol v-else class="cp-deals">
            <li v-for="d in visible" :id="`d-${d.id}`" :key="d.id">
              <time class="cp-date" :datetime="d.date"><b>{{ shortDate(d.date) }}</b><span>{{ d.date.slice(0, 4) }}</span></time>
              <div class="cp-body">
                <p class="cp-kind"><span class="cp-type" :class="`cp-k-${d.type}`">{{ typeText(d) }}</span>{{ name(tasks[d.companyRow.task]) }} · {{ name(regions[d.companyRow.region]) }}</p>
                <h3><a class="vp-raw" :href="companyHref(d.company)" @click.prevent="pickCompany(d.company)">{{ name(d.companyRow.name) }}</a></h3>
                <p class="cp-sum">{{ name(d.companyRow.summary) }}</p>
                <p v-if="d.investors.length" class="cp-who">
                  <template v-for="(p, i) in people(d).list" :key="p.n"><span v-if="i">、</span><span :class="{ lead: p.lead }">{{ p.n }}</span><small v-if="p.lead" class="cp-lead">{{ t('capital.leadTag') }}</small></template>
                  <template v-if="people(d).more"> {{ t('capital.investorsMore', { n: people(d).more }) }}</template>
                </p>
                <p v-if="d.acquirer" class="cp-who">{{ t('capital.acquirer', { name: d.acquirer }) }}</p>
                <p v-if="d.note" class="cp-note">{{ name(d.note) }}</p>
                <p class="cp-src">
                  <span class="cp-level" :class="d.level">{{ name(levels[d.level]) }}</span>
                  <a :href="d.source" target="_blank" rel="noopener">{{ t('capital.sourceLink') }}</a>
                  <template v-if="newsOf(d)"> · <a :href="newsHref(newsOf(d))">{{ t('capital.newsLink', { date: fullDate(newsOf(d).day) }) }}</a></template>
                  · {{ name(stages[d.stage]) }} · {{ t('capital.checked', { date: d.checked }) }}
                </p>
              </div>
              <div class="cp-money">
                <b :class="{ muted: d.amount == null }">{{ money(d.amount, d.currency) }}</b>
                <small v-if="d.amount != null && d.currency !== 'USD' && usd(d.amount, d.currency, d.date, fx)">≈ {{ dollars(usd(d.amount, d.currency, d.date, fx)) }}</small>
                <small v-if="d.valuation">{{ t('capital.valuation', { v: money(d.valuation, d.currency) }) }}</small>
              </div>
            </li>
          </ol>
          <button v-if="shown.length > limit" type="button" class="cp-more" @click="limit += PAGE">{{ t('capital.showMore', { n: Math.min(PAGE, shown.length - limit) }) }}</button>
        </section>

        <!-- 活跃投资方 -->
        <section v-if="topInvestors.length" class="ev-block" aria-labelledby="cp-inv" :inert="auth.ready && !signedIn || undefined">
          <div class="ev-block-head"><h2 id="cp-inv">{{ t('capital.investorsTitle') }}</h2><p>{{ t('capital.investorsLead') }}</p></div>
          <ol class="cp-investors">
            <li v-for="x in topInvestors" :key="x.name">
              <p class="cp-inv-name">{{ x.name }}<small>{{ t('capital.investorsRow', { n: x.count, lead: x.lead }) }}</small></p>
              <p class="cp-inv-cos"><template v-for="(id, i) in x.companies" :key="id"><span v-if="i">、</span><a class="vp-raw" :href="companyHref(id)" @click.prevent="pickCompany(id)">{{ name(parsed.companies.get(id).name) }}</a></template></p>
            </li>
          </ol>
        </section>
      </div>

      <aside class="ev-rail" :aria-label="t('capital.railRuleTitle')">
        <section class="ev-box">
          <h2>{{ t('capital.railRuleTitle') }}</h2>
          <ul><li v-for="w in t('capital.railRule')" :key="w">{{ w }}</li></ul>
        </section>
        <section class="ev-box">
          <h2>{{ t('capital.railFixTitle') }}</h2>
          <p>{{ t('capital.railFix') }} <a :href="link('/contact')">{{ t('capital.railFixLink') }}</a></p>
        </section>
      </aside>
    </div>
  </div>
</template>
