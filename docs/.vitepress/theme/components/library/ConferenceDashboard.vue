<script setup>
// 研报库 → 金融学会议 → 看板 (data/conferences/dashboard.json, counted by scripts/conferences/site_data.py).
// One dashboard per conference (AFA, CICF, CFRC, 中国金融学年会), switched at the top:
//   1 every meeting at a glance: papers and the share with authors from Chinese schools
//   2 the chosen meeting's numbers, then its AI share over the years and its AI papers
//   3 words in titles over the years (no model)        4 research areas over the years (heat grid)
//   5 areas and methods of the chosen meeting          6 session topics with example papers
//   7 institutions: this meeting, and over the years   8 Chinese schools over the years; this meeting's papers by school
//   9 authors and discussants over the years           10 the conferences side by side
// Areas, methods and the AI mark come from the language model; everything else from the programs.
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from '../../i18n/index.js'
import { requireLogin } from '../../auth.js'
import { orgLabel } from '../../orgNames.mjs'
import { authorLine } from './journalPaper.mjs'

const props = defineProps({ data: { type: Object, required: true } })
const { t, isZh, link, code } = useI18n()
const confs = props.data.confs
const conf = ref(confs[0].conf)
const d = computed(() => confs.find((c) => c.conf === conf.value) || confs[0])
const years = computed(() => d.value.years)
const year = ref(confs[0].years.at(-1))
watch(conf, () => { year.value = d.value.years.at(-1) })
const by = (y, board = d.value) => board.byYear[String(y)]
const cur = computed(() => by(year.value) || by(years.value.at(-1)))
const prev = computed(() => by(year.value - 1))
const tagged = computed(() => cur.value.described > 0)
const anyTagged = computed(() => years.value.some((y) => by(y).described > 0))
const confName = (c) => (isZh.value ? c.name : c.name_en)
const pct = (n, den) => (den ? Math.round((1000 * n) / den) / 10 : 0)
const aiShare = (b) => pct(b.ai, b.described)
const chinaShare = (b) => pct(b.chinaPapers, b.papers)
// The schools picked out: Chinese ones at a meeting abroad, those from outside China at one held in China.
const abroad = computed(() => d.value.sideKind === 'abroad')
const sideShare = (b) => pct(b.sidePapers, b.papers)
const sideTag = (inChina) => (abroad.value ? !inChina : inChina)
const sessionHref = (s) => `${link('/library/session')}?m=${d.value.conf}-${year.value}${s ? `&s=${encodeURIComponent(s.i)}` : ''}`
// On English pages: a school the programs print in Chinese goes by its English name (d.en), and the lists of
// people are the English ones, where a person printed both ways is one row (scripts/conferences/people.py).
const school = (name, zh) => (isZh.value ? zh || orgLabel(name, true) : d.value.en?.[name] || name)
const topAuthors = computed(() => (!isZh.value && d.value.authorsEn) || d.value.authorsAll)
const topDiscussants = computed(() => (!isZh.value && d.value.discussantsEn) || d.value.discussantsAll)
const title = (p) => (isZh.value ? p.tz || p.t : p.te || p.t)
const sessionName = (s) => (isZh.value ? s.n : s.ne || s.n)
const authorsText = (p) => { const x = authorLine(p, code.value); return x.names.join(', ') + x.more }
const sign = (v) => (v > 0 ? `+${v}` : `${v}`)

// 1 every meeting at a glance
const overview = computed(() => years.value.map((y) => ({ y, n: by(y).papers, cn: sideShare(by(y)) })))
const overMax = computed(() => Math.max(1, ...overview.value.map((o) => o.n)))

// 2 AI share over the years
const aiBars = computed(() => years.value.map((y) => ({ y, v: aiShare(by(y)) })))
const aiMax = computed(() => Math.max(5, ...aiBars.value.map((b) => b.v)))

// A small line over the years: points for an SVG polyline in a 100 x 28 box.
function spark(values, max) {
  const top = max ?? Math.max(1, ...values)
  const step = values.length > 1 ? 100 / (values.length - 1) : 0
  return values.map((v, i) => `${(i * step).toFixed(1)},${(26 - (v / top) * 24).toFixed(1)}`).join(' ')
}

// 3 words in titles: share of each meeting's papers
const kwName = (id) => { const k = props.data.keywords.find((x) => x.id === id); return k ? (isZh.value ? k.zh : k.en) : id }
const keywords = computed(() => props.data.keywords.map((k) => {
  const shares = years.value.map((y, i) => pct(d.value.keywords[k.id]?.[i] || 0, by(y).papers))
  return { id: k.id, shares, last: shares.at(-1), first: shares[0], max: Math.max(1, ...shares) }
}).filter((k) => k.shares.some((v) => v > 0)))

// 4 research areas over the years (described papers only)
const domainName = (id) => { const x = props.data.domains.find((v) => v.id === id); return x ? (isZh.value ? x.zh : x.en) : id }
const heat = computed(() => {
  const totals = years.value.map((y) => by(y).described)
  const rows = Object.entries(d.value.areas).map(([id, counts]) => ({
    id, total: counts.reduce((n, v) => n + v, 0), shares: counts.map((n, i) => pct(n, totals[i])),
  })).sort((a, b) => b.total - a.total)
  const max = Math.max(1, ...rows.flatMap((r) => r.shares))
  return { rows, max, cols: years.value.filter((y, i) => totals[i] > 0) }
})
const heatCols = computed(() => years.value.map((y, i) => ({ y, i, on: by(y).described > 0 })).filter((c) => c.on))

// 5 areas and methods of the chosen meeting
const areas = computed(() => {
  const b = cur.value, p = prev.value
  const total = Object.values(b.domains).reduce((n, v) => n + v, 0)
  const ptotal = p ? Object.values(p.domains).reduce((n, v) => n + v, 0) : 0
  return Object.entries(b.domains).map(([id, n]) => {
    const share = pct(n, total)
    const before = p && ptotal ? pct(p.domains[id] || 0, ptotal) : null
    return { id, n, share, change: before === null ? null : Math.round((share - before) * 10) / 10 }
  }).sort((a, b) => b.n - a.n)
})
const areaMax = computed(() => Math.max(1, ...areas.value.map((a) => a.n)))
const movers = computed(() => {
  const withChange = areas.value.filter((a) => a.change !== null)
  return { up: [...withChange].sort((a, b) => b.change - a.change).slice(0, 3).filter((a) => a.change > 0),
           down: [...withChange].sort((a, b) => a.change - b.change).slice(0, 3).filter((a) => a.change < 0) }
})
const METHODS = ['empirical', 'theory', 'structural', 'ml', 'text', 'experiment', 'survey']
const methods = computed(() => METHODS.map((m) => ({ m, n: cur.value.methods[m] || 0 })).filter((x) => x.n))
const methodMax = computed(() => Math.max(1, ...methods.value.map((x) => x.n)))

// 6 session topics
const themeName = (k) => (k.startsWith('d:') ? domainName(k.slice(2)) : kwName(k.slice(2)))

// 7 institutions
const topMax = computed(() => Math.max(1, ...cur.value.top.map((r) => r[2])))
const topAllMax = computed(() => Math.max(1, ...d.value.topAll.map((r) => r[2])))

// 10 the conferences side by side, for the chosen year (or each one's latest meeting before it)
const compareYear = computed(() => year.value)
const compare = computed(() => confs.map((c) => {
  const y = c.years.includes(compareYear.value) ? compareYear.value : null
  const b = y ? by(y, c) : null
  const kw = (id) => (b ? pct(c.keywords[id]?.[c.years.indexOf(y)] || 0, b.papers) : null)
  return { c, y, b, ai: b && b.described ? aiShare(b) : null, cn: b ? chinaShare(b) : null, ml: kw('ml'), llm: kw('llm'), climate: kw('climate'), china: kw('china') }
}))
const fmt = (v) => (v === null || v === undefined ? '—' : `${v}%`)

onMounted(() => {
  const p = new URLSearchParams(location.search)
  const c = p.get('conf')
  if (confs.some((x) => x.conf === c)) conf.value = c
  const y = Number(p.get('year'))
  setTimeout(() => { if (d.value.years.includes(y)) year.value = y })
})
watch([conf, year], ([c, y]) => {
  const p = new URLSearchParams(location.search)
  c === confs[0].conf ? p.delete('conf') : p.set('conf', c)
  y === d.value.years.at(-1) ? p.delete('year') : p.set('year', String(y))
  const qs = p.toString()
  history.replaceState(history.state, '', `${location.pathname}${qs ? `?${qs}` : ''}${location.hash}`)
})
</script>

<template>
  <div class="cd">
    <div class="cd-confs" role="group" :aria-label="t('resources.cdConf')">
      <button v-for="c in confs" :key="c.conf" type="button" :aria-pressed="conf === c.conf" @click="requireLogin('conferences', () => { conf = c.conf })">{{ confName(c) }}</button>
    </div>
    <p class="cd-about">{{ t(`resources.cdAbout_${d.conf}`) }}</p>

    <section class="cd-block cd-first">
      <h2>{{ t('resources.cdOverview') }}</h2>
      <p class="cd-lead">{{ t('resources.cdOverviewLead') }}</p>
      <ol class="cd-over" :style="{ '--n': overview.length }">
        <li v-for="o in overview" :key="o.y" :class="{ on: o.y === year }">
          <button type="button" :aria-label="`${o.y}: ${o.n}`" @click="year = o.y">
            <span class="cd-col-v num">{{ o.n }}</span>
            <span class="cd-col"><i :style="{ '--fill': `${(o.n / overMax) * 100}%` }"></i></span>
            <span class="cd-col-y num">{{ o.y }}</span>
            <span class="cd-over-cn num" :title="t(abroad ? 'resources.cdAbroadShare' : 'resources.cdChinaShare')">{{ o.cn }}%</span>
          </button>
        </li>
      </ol>
      <p class="cd-foot"><span class="cd-key"></span>{{ t(abroad ? 'resources.cdOverviewFootAbroad' : 'resources.cdOverviewFoot') }}</p>
    </section>

    <div class="cd-years" role="group" :aria-label="t('resources.cdYear')">
      <button v-for="y in [...years].reverse()" :key="y" type="button" :aria-pressed="year === y" @click="requireLogin('conferences', () => { year = y })">{{ y }}</button>
    </div>
    <dl class="cd-stats">
      <div><dt>{{ t('resources.cdPapers') }}</dt><dd class="num">{{ cur.papers }}</dd></div>
      <div><dt>{{ t('resources.cdSessions') }}</dt><dd class="num">{{ cur.sessions }}</dd></div>
      <div><dt>{{ t('resources.cdSchools') }}</dt><dd class="num">{{ cur.schools }}</dd></div>
      <div><dt>{{ t(abroad ? 'resources.cdAbroadShare' : 'resources.cdChinaShare') }}</dt><dd class="num">{{ sideShare(cur) }}%</dd></div>
      <div v-if="tagged"><dt>{{ t('resources.cdAi') }}</dt><dd class="num"><span class="rc-dot" aria-hidden="true"></span>{{ aiShare(cur) }}%</dd></div>
    </dl>
    <p v-if="!tagged" class="cd-note">{{ t('resources.cdUntagged') }}</p>
    <p v-else-if="cur.described < cur.papers" class="cd-note">{{ t('resources.cdPartial', { n: cur.described, total: cur.papers }) }}</p>
    <p v-if="d.titlesOnly" class="cd-note">{{ t('resources.cdTitlesOnly') }}</p>
    <p v-if="d.presenterOrgs" class="cd-note">{{ t('resources.cdPresenterOrgs') }}</p>
    <p v-if="d.conf === 'afa' && year === 2021" class="cd-note">{{ t('resources.cdVirtual') }}</p>

    <section v-if="anyTagged" class="cd-block">
      <h2>{{ t('resources.cdAiTitle', { name: confName(d) }) }}</h2>
      <p class="cd-lead">{{ t('resources.cdAiLead') }}</p>
      <ol class="cd-cols" :style="{ '--n': aiBars.length }">
        <li v-for="b in aiBars" :key="b.y" :class="{ on: b.y === year }">
          <button type="button" :aria-label="`${b.y}: ${b.v}%`" @click="year = b.y">
            <span class="cd-col-v num">{{ b.v }}%</span>
            <span class="cd-col"><i :style="{ '--fill': `${(b.v / aiMax) * 100}%` }"></i></span>
            <span class="cd-col-y num"><span class="cd-century">{{ String(b.y).slice(0, 2) }}</span>{{ String(b.y).slice(2) }}</span>
          </button>
        </li>
      </ol>
      <details v-if="cur.aiList.length" class="cd-more" open>
        <summary>{{ t('resources.cdAiList', { y: year, n: cur.ai }) }}</summary>
        <ul class="cd-papers">
          <li v-for="p in cur.aiList" :key="p.t">
            <a v-if="p.u" class="rc-title" :href="p.u" target="_blank" rel="noopener">{{ title(p) }}</a><span v-else class="rc-title">{{ title(p) }}</span>
            <span class="ol-orig">{{ authorsText(p) }}</span>
          </li>
        </ul>
      </details>
    </section>

    <section class="cd-block">
      <h2>{{ t('resources.cdKeywords') }}</h2>
      <p class="cd-lead">{{ t('resources.cdKeywordsLead') }}</p>
      <ul class="cd-kw">
        <li v-for="k in keywords" :key="k.id" :class="{ ai: k.id === 'ml' || k.id === 'llm' || k.id === 'ai' }">
          <span class="cd-kw-k">{{ kwName(k.id) }}</span>
          <svg viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true"><polyline :points="spark(k.shares, k.max)" /></svg>
          <span class="cd-kw-v num">{{ k.shares[years.indexOf(year)] }}%</span>
          <span class="cd-kw-r num">{{ years[0] }} {{ k.first }}% → {{ years.at(-1) }} {{ k.last }}%</span>
        </li>
      </ul>
    </section>

    <section v-if="anyTagged && heat.rows.length" class="cd-block">
      <h2>{{ t('resources.cdHeat') }}</h2>
      <p class="cd-lead">{{ t('resources.cdHeatLead') }}</p>
      <div class="cd-heat-wrap">
        <table class="cd-heat">
          <thead><tr><th></th><th v-for="c in heatCols" :key="c.y" class="num" :class="{ on: c.y === year }">{{ String(c.y).slice(2) }}</th></tr></thead>
          <tbody>
            <tr v-for="r in heat.rows" :key="r.id">
              <th>{{ domainName(r.id) }}</th>
              <td v-for="c in heatCols" :key="c.y" :title="`${domainName(r.id)} ${c.y}: ${r.shares[c.i]}%`"
                  :style="{ '--a': (r.shares[c.i] / heat.max).toFixed(2) }" :class="{ on: c.y === year, dark: r.shares[c.i] / heat.max >= 0.5 }"><span class="num">{{ r.shares[c.i] ? Math.round(r.shares[c.i]) : '' }}</span></td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <div v-if="tagged" class="cd-grid">
      <section class="cd-block">
        <h2>{{ t('resources.cdAreasYear', { y: year }) }}</h2>
        <p v-if="movers.up.length || movers.down.length" class="cd-lead">
          <template v-if="movers.up.length">{{ t('resources.cdUp') }}<b v-for="a in movers.up" :key="a.id" class="cd-up">{{ domainName(a.id) }} {{ sign(a.change) }}</b></template>
          <template v-if="movers.down.length"> {{ t('resources.cdDown') }}<b v-for="a in movers.down" :key="a.id" class="cd-down">{{ domainName(a.id) }} {{ sign(a.change) }}</b></template>
        </p>
        <ul class="cd-bars">
          <li v-for="a in areas" :key="a.id">
            <span class="cd-k">{{ domainName(a.id) }}</span>
            <span class="cd-bar"><i :style="{ inlineSize: `${(a.n / areaMax) * 100}%` }"></i></span>
            <span class="cd-v num">{{ a.n }}</span>
            <span class="cd-d num" :class="{ up: a.change > 0, down: a.change < 0 }">{{ a.change === null ? '' : sign(a.change) }}</span>
          </li>
        </ul>
        <p class="cd-foot">{{ t('resources.cdAreasFoot') }}</p>
      </section>
      <section class="cd-block">
        <h2>{{ t('resources.cdMethods') }}</h2>
        <ul class="cd-bars">
          <li v-for="x in methods" :key="x.m" :class="{ ai: x.m === 'ml' || x.m === 'text' }">
            <span class="cd-k">{{ t(`resources.cdMethod_${x.m}`) }}</span>
            <span class="cd-bar"><i :style="{ inlineSize: `${(x.n / methodMax) * 100}%` }"></i></span>
            <span class="cd-v num">{{ x.n }}</span>
          </li>
        </ul>
      </section>
    </div>

    <section v-if="cur.themes.length" class="cd-block">
      <h2>{{ t('resources.cdThemes', { y: year }) }}</h2>
      <p class="cd-lead">{{ t(tagged ? 'resources.cdThemesLead' : 'resources.cdThemesLeadWords') }}</p>
      <ul class="cd-themes">
        <li v-for="th in cur.themes" :key="th.k">
          <p class="cd-th-head"><b>{{ themeName(th.k) }}</b><span class="num">{{ t('resources.cdThemeCount', { n: th.n, s: th.s }) }}</span></p>
          <ul>
            <li v-for="p in th.p" :key="p.t"><a v-if="p.u" :href="p.u" target="_blank" rel="noopener">{{ title(p) }}</a><span v-else>{{ title(p) }}</span><span v-if="p.ai" class="ol-ai">AI</span></li>
          </ul>
        </li>
      </ul>
    </section>

    <div class="cd-grid">
      <section class="cd-block">
        <h2>{{ t('resources.cdTopYear', { y: year }) }}</h2>
        <ol class="cd-bars cd-rank">
          <li v-for="(r, i) in cur.top" :key="r[0]" :class="{ cn: sideTag(r[3]) }">
            <span class="cd-k"><span class="cd-i num">{{ i + 1 }}</span>{{ school(r[0], r[1]) }}<span v-if="sideTag(r[3])" class="cd-cn">{{ t(abroad ? 'resources.cdAbroadTag' : 'resources.cdChinaTag') }}</span></span>
            <span class="cd-bar"><i :style="{ inlineSize: `${(r[2] / topMax) * 100}%` }"></i></span>
            <span class="cd-v num">{{ r[2] }}</span>
          </li>
        </ol>
        <p class="cd-foot">{{ t('resources.cdTopFoot') }}</p>
      </section>
      <section class="cd-block">
        <h2>{{ t('resources.cdTopAll', { from: years[0], to: years.at(-1) }) }}</h2>
        <ol class="cd-bars cd-rank cd-trend">
          <li v-for="(r, i) in d.topAll" :key="r[0]" :class="{ cn: sideTag(r[3]) }">
            <span class="cd-k"><span class="cd-i num">{{ i + 1 }}</span>{{ school(r[0], r[1]) }}<span v-if="sideTag(r[3])" class="cd-cn">{{ t(abroad ? 'resources.cdAbroadTag' : 'resources.cdChinaTag') }}</span></span>
            <svg viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true"><polyline :points="spark(r[4])" /></svg>
            <span class="cd-v num">{{ r[2] }}</span>
          </li>
        </ol>
        <p class="cd-foot">{{ t('resources.cdTopAllFoot') }}</p>
      </section>
    </div>

    <div class="cd-grid">
      <section v-if="d.sideAll.length" class="cd-block">
        <h2>{{ t(abroad ? 'resources.cdAbroadAll' : 'resources.cdChinaAll', { from: years[0], to: years.at(-1) }) }}</h2>
        <p v-if="abroad" class="cd-lead">{{ t('resources.cdAbroadAllLead') }}</p>
        <ol class="cd-bars cd-rank cd-trend">
          <li v-for="(r, i) in d.sideAll" :key="r[0]" class="cn">
            <span class="cd-k"><span class="cd-i num">{{ i + 1 }}</span>{{ school(r[0], r[1]) }}</span>
            <svg viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true"><polyline :points="spark(r[3])" /></svg>
            <span class="cd-v num">{{ r[2] }}</span>
          </li>
        </ol>
      </section>
      <section class="cd-block">
        <h2>{{ t(abroad ? 'resources.cdAbroad' : 'resources.cdChina', { n: cur.sidePapers }) }}</h2>
        <p v-if="!cur.side.length" class="cd-lead">{{ t(abroad ? 'resources.cdAbroadNone' : 'resources.cdChinaNone') }}</p>
        <div class="cd-groups">
          <details v-for="(g, i) in cur.side" :key="g.s" :open="i < 2">
            <summary><b>{{ school(g.s, g.z) }}</b><span class="num">{{ t('resources.cdSessionPapers', { n: g.n }) }}</span></summary>
            <ul class="cd-papers">
              <li v-for="p in g.p" :key="p.t">
                <a v-if="p.u" class="rc-title" :href="p.u" target="_blank" rel="noopener">{{ title(p) }}</a><span v-else class="rc-title">{{ title(p) }}</span>
                <span class="ol-orig">{{ authorsText(p) }}<span v-if="p.ai" class="ol-ai">AI</span></span>
              </li>
            </ul>
            <p v-if="g.n > g.p.length" class="cd-foot">{{ t('resources.cdGroupMore', { n: g.n - g.p.length }) }}</p>
          </details>
        </div>
      </section>
    </div>

    <div class="cd-grid">
      <section class="cd-block">
        <h2>{{ t('resources.cdAuthors', { from: years[0], to: years.at(-1) }) }}</h2>
        <ol class="cd-people">
          <li v-for="(r, i) in topAuthors" :key="i"><span class="cd-i num">{{ i + 1 }}</span><b>{{ r[0] }}</b><span class="cd-p-s">{{ school(r[2], r[3]) }}</span><span class="num">{{ r[1] }}</span></li>
        </ol>
        <p class="cd-foot">{{ t('resources.cdAuthorsFoot') }}</p>
      </section>
      <section class="cd-block">
        <h2>{{ t('resources.cdDiscussants', { from: years[0], to: years.at(-1) }) }}</h2>
        <p class="cd-lead">{{ t(d.discussantsAll.length ? 'resources.cdDiscussantsLead' : 'resources.cdNoDiscussants') }}</p>
        <ol class="cd-people">
          <li v-for="(r, i) in topDiscussants" :key="i"><span class="cd-i num">{{ i + 1 }}</span><b>{{ r[0] }}</b><span class="cd-p-s">{{ school(r[2], r[3]) }}</span><span class="num">{{ r[1] }}</span></li>
        </ol>
      </section>
    </div>

    <section v-if="confs.length > 1" class="cd-block">
      <h2>{{ t('resources.cdCompare', { y: compareYear }) }}</h2>
      <p class="cd-lead">{{ t('resources.cdCompareLead') }}</p>
      <div class="cd-heat-wrap">
        <table class="cd-compare">
          <thead><tr>
            <th></th><th>{{ t('resources.cdPapers') }}</th><th>{{ t('resources.cdChinaShare') }}</th><th>{{ t('resources.cdAi') }}</th>
            <th>{{ kwName('ml') }}</th><th>{{ kwName('llm') }}</th><th>{{ kwName('climate') }}</th><th>{{ kwName('china') }}</th>
          </tr></thead>
          <tbody>
            <tr v-for="r in compare" :key="r.c.conf" :class="{ on: r.c.conf === conf }">
              <th><button type="button" @click="conf = r.c.conf">{{ confName(r.c) }}</button></th>
              <td class="num">{{ r.b ? r.b.papers : '—' }}</td><td class="num">{{ fmt(r.cn) }}</td><td class="num">{{ fmt(r.ai) }}</td>
              <td class="num">{{ fmt(r.ml) }}</td><td class="num">{{ fmt(r.llm) }}</td><td class="num">{{ fmt(r.climate) }}</td><td class="num">{{ fmt(r.china) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section class="cd-block">
      <h2>{{ t('resources.cdSessionsTitle') }}</h2>
      <p class="cd-lead">{{ t('resources.cdSessionsLead') }}</p>
      <ul class="cd-sessions">
        <li v-for="s in cur.sessionList.slice(0, 12)" :key="s.i || s.n">
          <a v-if="s.i" class="cd-s-n" :href="sessionHref(s)">{{ sessionName(s) }}</a><span v-else class="cd-s-n">{{ sessionName(s) }}</span>
          <span class="ol-tags"><span v-if="s.d">{{ domainName(s.d) }}</span><span v-if="s.ai" class="ol-ai">AI {{ s.ai }}</span></span>
          <span class="cd-v num">{{ t('resources.cdSessionPapers', { n: s.c }) }}</span>
        </li>
      </ul>
      <p class="cd-more"><a :href="sessionHref(null)">{{ t('resources.cdSessionsAll', { n: cur.sessions }) }}</a></p>
    </section>

    <p class="cd-note">{{ t('resources.cdSource') }}</p>
  </div>
</template>

<style>
.content-view .cd-sessions a.cd-s-n { color: var(--ink); text-decoration: underline; text-underline-offset: 3px; text-decoration-color: var(--control); }
.content-view .cd-sessions a.cd-s-n:hover { text-decoration-color: currentColor; }
.content-view .cd-more { margin: 12px 0 0; font-size: 0.875rem; }
.content-view .cd-more a { color: var(--ink); font-weight: 600; }
.content-view .cd { margin-block-start: 28px; }
.content-view .cd-confs, .content-view .cd-years { display: flex; flex-wrap: wrap; gap: 6px; }
.content-view .cd-confs button { block-size: 38px; padding-inline: 16px; border: 1px solid var(--control); border-radius: 999px; font-size: 0.9375rem; }
.content-view .cd-confs button[aria-pressed="true"] { background: var(--ink); border-color: var(--ink); color: var(--bg); font-weight: 600; }
.content-view .cd-about { margin-block-start: 12px; max-inline-size: 72ch; color: var(--muted); font-size: 0.875rem; line-height: 1.7; }
.content-view .cd-years { margin-block-start: 32px; }
.content-view .cd-years button { block-size: 34px; padding-inline: 12px; border: 1px solid var(--control); border-radius: 999px; font-size: 0.875rem; font-variant-numeric: tabular-nums; }
.content-view .cd-years button[aria-pressed="true"] { background: var(--ink); border-color: var(--ink); color: var(--bg); font-weight: 600; }
.content-view .cd-stats { display: flex; flex-wrap: wrap; gap: 12px 48px; margin-block-start: 20px; padding-block: 18px; border-block: 1px solid var(--rule); }
.content-view .cd-stats div { display: grid; gap: 2px; }
.content-view .cd-stats dt { color: var(--muted); font-size: var(--step-small); }
.content-view .cd-stats dd { margin: 0; display: inline-flex; align-items: center; gap: 8px; font-size: clamp(1.5rem, 1.2rem + 1vw, 2.25rem); font-weight: 600; letter-spacing: -0.02em; }
.content-view .cd-note { margin-block-start: 10px; color: var(--muted); font-size: var(--step-small); }
.content-view .cd-block { margin-block-start: 40px; }
.content-view .cd-first { margin-block-start: 28px; }
.content-view .cd-block h2 { font-size: clamp(1.125rem, 1rem + 0.4vw, 1.375rem); font-weight: 650; padding-block-end: 8px; border-block-end: 1px solid var(--ink); }
.content-view .cd-lead { margin-block-start: 10px; color: var(--muted); font-size: 0.875rem; line-height: 1.7; }
.content-view .cd-lead b { margin-inline: 4px 2px; font-weight: 600; }
.content-view .cd-up { color: var(--ink); }
.content-view .cd-down { color: var(--muted); }
.content-view .cd-foot { margin-block-start: 10px; color: var(--muted); font-size: 0.8125rem; }
.content-view .cd-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 48px; }

/* 竖柱：历届论文数、AI 占比；点哪届就看哪届 */
.content-view .cd-cols, .content-view .cd-over { display: grid; grid-template-columns: repeat(var(--n), minmax(max-content, 1fr)); overflow-x: auto; gap: 8px; align-items: end; margin-block-start: 16px; }
.content-view .cd-cols button, .content-view .cd-over button { display: grid; justify-items: center; gap: 4px; inline-size: 100%; }
.content-view .cd-col { display: flex; align-items: flex-end; inline-size: 100%; block-size: 140px; }
.content-view .cd-over .cd-col { block-size: 110px; }
.content-view .cd-col i { display: block; inline-size: 100%; block-size: var(--fill); min-block-size: 2px; border-radius: 6px 6px 0 0; background: var(--control); }
.content-view .cd-cols .on .cd-col i, .content-view .cd-over .on .cd-col i { background: var(--accent); box-shadow: inset 0 0 0 1.5px var(--ink); }
.content-view .cd-century { display: none; }
.content-view .cd-col-v, .content-view .cd-col-y { font-size: 0.75rem; color: var(--muted); }
.content-view .on .cd-col-v, .content-view .on .cd-col-y { color: var(--ink); font-weight: 600; }
.content-view .cd-over-cn { inline-size: 100%; padding-block: 3px; border-radius: 6px; background: var(--surface); font-size: 0.75rem; text-align: center; }
.content-view .cd-key { display: inline-block; inline-size: 14px; block-size: 10px; margin-inline-end: 6px; border-radius: 3px; background: var(--surface); vertical-align: baseline; }

/* 横条：名字 | 条 | 数 | 变化 */
.content-view .cd-bars { display: grid; gap: 6px; margin-block-start: 14px; }
.content-view .cd-bars li { display: grid; grid-template-columns: minmax(0, 11em) minmax(0, 1fr) 2.6em 3.4em; gap: 10px; align-items: center; font-size: 0.875rem; }
.content-view .cd-rank li { grid-template-columns: minmax(0, 15em) minmax(0, 1fr) 2.6em; }
.content-view .cd-k { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.content-view .cd-i { display: inline-block; inline-size: 1.6em; color: var(--muted); }
.content-view .cd-bar { block-size: 12px; background: var(--surface); border-radius: 6px; overflow: hidden; }
.content-view .cd-bar i { display: block; block-size: 100%; border-radius: 6px; background: var(--ink); }
.content-view .cd-bars li.ai .cd-bar i, .content-view .cd-rank li.cn .cd-bar i { background: var(--accent); box-shadow: inset 0 0 0 1.5px var(--ink); }
.content-view .cd-v { text-align: end; }
.content-view .cd-d { font-size: 0.75rem; text-align: end; color: var(--muted); }
.content-view .cd-d.up { color: var(--ink); font-weight: 600; }
.content-view .cd-cn { margin-inline-start: 6px; padding-inline: 6px; border-radius: 999px; background: var(--accent); color: var(--accent-ink); font-size: 0.6875rem; font-weight: 700; }

/* 小折线：历届变化 */
.content-view .cd-trend svg, .content-view .cd-kw svg { inline-size: 100%; block-size: 24px; overflow: visible; }
.content-view .cd-trend polyline, .content-view .cd-kw polyline { fill: none; stroke: var(--ink); stroke-width: 1.6; vector-effect: non-scaling-stroke; stroke-linejoin: round; }
.content-view .cd-trend li.cn polyline, .content-view .cd-kw li.ai polyline { stroke: var(--accent-strong, var(--ink)); stroke-width: 2.2; }

/* 标题热词 */
.content-view .cd-kw { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 12px 28px; margin-block-start: 16px; }
.content-view .cd-kw li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4px 10px; padding: 10px 12px; border: 1px solid var(--rule); border-radius: 8px; }
.content-view .cd-kw li.ai { background: var(--surface); }
.content-view .cd-kw-k { font-size: 0.875rem; font-weight: 600; }
.content-view .cd-kw-v { font-size: 1rem; font-weight: 650; }
.content-view .cd-kw svg { grid-column: 1 / -1; }
.content-view .cd-kw-r { grid-column: 1 / -1; color: var(--muted); font-size: 0.75rem; }

/* 研究方向热力格 */
.content-view .cd-heat-wrap { overflow-x: auto; margin-block-start: 14px; }
.content-view .cd-heat, .content-view .cd-compare { border-collapse: separate; border-spacing: 3px; font-size: 0.8125rem; }
.content-view .cd-heat th { padding: 4px 8px 4px 0; text-align: start; font-weight: 500; white-space: nowrap; }
.content-view .cd-heat thead th { padding: 0 0 4px; text-align: center; color: var(--muted); font-weight: 500; }
.content-view .cd-heat thead th.on { color: var(--ink); font-weight: 700; }
.content-view .cd-heat td { min-inline-size: 38px; block-size: 26px; border-radius: 6px; text-align: center;
  background: color-mix(in srgb, var(--ink) calc(var(--a) * 85%), var(--surface)); color: var(--ink); }
.content-view .cd-heat td span { font-size: 0.75rem; }
.content-view .cd-heat td.dark span { color: var(--bg); }
.content-view .cd-heat td.on { box-shadow: inset 0 0 0 2px var(--accent); }

/* 场次主题 */
.content-view .cd-themes { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 14px; margin-block-start: 16px; }
.content-view .cd-themes > li { padding: 14px; border: 1px solid var(--rule); border-radius: 8px; }
.content-view .cd-th-head { display: flex; justify-content: space-between; gap: 10px; align-items: baseline; }
.content-view .cd-th-head span { color: var(--muted); font-size: 0.75rem; white-space: nowrap; }
.content-view .cd-themes ul { display: grid; gap: 6px; margin-block-start: 8px; font-size: 0.8125rem; line-height: 1.5; }
.content-view .cd-themes ul a { color: var(--ink); }

/* 按机构分组的论文 */
.content-view .cd-groups { margin-block-start: 8px; max-block-size: 640px; overflow-y: auto; }
.content-view .cd-groups details { border-block-end: 1px solid var(--rule); }
.content-view .cd-groups summary { display: flex; justify-content: space-between; gap: 10px; padding-block: 10px; cursor: pointer; font-size: 0.9375rem; }
.content-view .cd-groups summary span { color: var(--muted); font-size: 0.8125rem; }
.content-view .cd-more { margin-block-start: 16px; }
.content-view .cd-more summary { cursor: pointer; font-weight: 600; font-size: 0.9375rem; }
.content-view .cd-papers { margin-block-start: 4px; }
.content-view .cd-more .cd-papers { max-block-size: 420px; overflow-y: auto; }
.content-view .cd-papers li { display: grid; gap: 3px; padding-block: 8px; border-block-start: 1px solid var(--rule); }
.content-view .cd-papers .ol-ai { margin-inline-start: 6px; }

/* 作者与点评人 */
.content-view .cd-people { display: grid; gap: 2px; margin-block-start: 12px; font-size: 0.875rem; }
.content-view .cd-people li { display: grid; grid-template-columns: 1.6em auto minmax(0, 1fr) auto; gap: 8px; align-items: baseline; padding-block: 5px; border-block-end: 1px solid var(--rule); }
.content-view .cd-people b { font-weight: 600; white-space: nowrap; }
.content-view .cd-p-s { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); font-size: 0.8125rem; }

/* 几个会议放在一起 */
.content-view .cd-compare th, .content-view .cd-compare td { padding: 8px 10px; text-align: end; white-space: nowrap; border-block-end: 1px solid var(--rule); }
.content-view .cd-compare thead th { color: var(--muted); font-weight: 500; font-size: 0.75rem; }
.content-view .cd-compare tbody th { text-align: start; }
.content-view .cd-compare tbody th button { font-weight: 600; }
.content-view .cd-compare tr.on { background: var(--surface); }

.content-view .cd-sessions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 32px; margin-block-start: 8px; }
.content-view .cd-sessions li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4px 12px; padding-block: 10px; border-block-end: 1px solid var(--rule); font-size: 0.875rem; }
.content-view .cd-s-n { grid-column: 1 / -1; color: var(--ink); line-height: 1.45; }

@media (max-width: 860px) {
  .content-view .cd-grid, .content-view .cd-sessions { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 640px) {
  .content-view .cd-stats { gap: 12px 28px; }
  .content-view .cd-cols, .content-view .cd-over { gap: 3px; }
  .content-view .cd-col { block-size: 110px; }
  .content-view .cd-over .cd-col { block-size: 80px; }
  .content-view .cd-over .cd-col-y { font-size: 0.625rem; }
  .content-view .cd-over-cn { font-size: 0.625rem; padding-block: 2px; }
  .content-view .cd-bars li { grid-template-columns: minmax(0, 8em) minmax(0, 1fr) 2.2em 3em; gap: 8px; font-size: 0.8125rem; }
  .content-view .cd-rank li { grid-template-columns: minmax(0, 11em) minmax(0, 1fr) 2.2em; }
}
/* 窄屏按年份逐行显示，保留每个数值以及点选年份的功能。 */
@media (max-width: 460px) {
  .content-view .cd-cols, .content-view .cd-over { grid-template-columns: minmax(0, 1fr); }
  .content-view .cd-cols button, .content-view .cd-over button {
    grid-template-columns: 3em minmax(0, 1fr) 3.5em;
    align-items: center;
    gap: 8px;
    min-block-size: 32px;
  }
  .content-view .cd-over button { grid-template-columns: 3em minmax(0, 1fr) 2.5em 3.5em; }
  .content-view .cd-century { display: inline; }
  .content-view .cd-col-y { grid-area: 1 / 1; }
  .content-view .cd-col, .content-view .cd-over .cd-col { grid-area: 1 / 2; block-size: 14px; }
  .content-view .cd-col i { inline-size: var(--fill); min-inline-size: 2px; block-size: 100%; border-radius: 0 4px 4px 0; }
  .content-view .cd-col-v { justify-self: end; }
  .content-view .cd-over .cd-col-y, .content-view .cd-over-cn { font-size: 0.75rem; }
}
</style>
