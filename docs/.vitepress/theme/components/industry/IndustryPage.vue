<script setup>
// 产业专题（/industry/ 下六页，中英文）：概览、科技企业与金融机构、实验室与行业人物、金融 AI 应用、智能体商务与支付、产业指标。
// 一个组件按 view 切换；数据构建时读入（industry.data.js），静态 HTML 里就有全部条目。
// 筛选只在浏览器里起作用，可以从网址带进来（?task=research、?level=user、?kind=firm、?region=US、?step=pay），
// 单条用锚点定位（/industry/companies/#rogo），所以每条都有固定网址。
import { computed, onMounted, reactive, watch } from 'vue'
import { ArrowRight, Check, Search } from 'lucide-vue-next'
import { useI18n } from '../../i18n/index.js'
import { pageSearch } from '../../pageSearch.mjs'
import { requireLogin, gateFocus } from '../../auth.js'
import { data } from '../../industry.data.js'
import { sectors, tech, regions, roles, labTypes, evidence, steps, VIEWS, pages, tabName, captions, route, UI } from './industry.mjs'
import './industry.css'

const props = defineProps({ view: { type: String, default: 'home' } })
const { code, link } = useI18n()
const zh = computed(() => code.value === 'zh')
const pick = (pair) => (pair ? pair[zh.value ? 0 : 1] : '')
const ui = (key, vars = {}) => pick(UI[key]).replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '')
const unit = (n, key) => `${n} ${pick(UI[key])}`
const go = (view, hash = '', query = '') => link(route(view)) + (query ? `?${query}` : '') + (hash ? `#${hash}` : '')

const company = Object.fromEntries(data.companies.map((c) => [c.id, c]))
const orgName = (c) => (zh.value ? c.zh : c.en)
const otherName = (c) => (zh.value ? c.en : c.zh)

// ---- 筛选 -------------------------------------------------------------------------------------------
const FIELDS = { companies: ['task', 'region'], labs: ['kind'], applications: ['task', 'level'], 'agentic-commerce': ['step'] }
const f = reactive({ task: '', region: '', kind: '', level: '', step: '', q: '' })
const tables = { task: sectors, region: regions, kind: labTypes, level: evidence }
const rowsOf = { companies: data.companies, labs: data.labs, applications: data.applications, 'agentic-commerce': data.protocols }
const filterRows = computed(() => (FIELDS[props.view] || []).filter((k) => k !== 'step').map((key) => ({
  key, items: Object.entries(tables[key]).map(([id, label]) => ({ id, label, n: rowsOf[props.view].filter((r) => r[key] === id).length })).filter((x) => x.n),
})))
const filterName = { task: ['业务', 'Business'], region: ['地区', 'Region'], kind: ['类型', 'Type'], level: ['依据', 'Evidence'] }
// Every word, in either language (pageSearch.mjs); entries whose name has them first.
const search = pageSearch((r) => [r.zh, r.en, r.name, r.owner, r.person, r.project, r.title, r.summary, r.role,
  sectors[r.task], (r.companies || []).map((id) => [company[id]?.zh, company[id]?.en])], (r) => [r.zh, r.en, r.name])
const passesFilters = (r) => (FIELDS[props.view] || []).every((k) => (k === 'step' ? !f.step || r.steps.includes(f.step) : !f[k] || r[k] === f[k]))
const shown = computed(() => {
  const has = search.matcher(f.q)
  return search.titleFirst((rowsOf[props.view] || []).filter((r) => passesFilters(r) && has(r)), f.q)
})
// Nothing found only because of the filters: how many the words alone find.
const looser = computed(() => (!shown.value.length && f.q.trim() && Object.entries(f).some(([k, v]) => k !== 'q' && v)
  ? (rowsOf[props.view] || []).filter(search.matcher(f.q)).length : 0))
const dropFilters = () => Object.keys(f).forEach((k) => { if (k !== 'q') f[k] = '' })
const filtered = computed(() => Object.values(f).some(Boolean))
const clear = () => Object.keys(f).forEach((k) => { f[k] = '' })
// 12-28 用户定：筛选和搜索要登录
const toggle = (key, id) => requireLogin('industry', () => { f[key] = f[key] === id ? '' : id })
const pickAll = (key) => requireLogin('industry', () => { f[key] = '' })

onMounted(() => {
  // 手机上切换条可以左右滑：把当前这一页滚到看得见的位置
  const bar = document.querySelector('.in-tabs'), on = bar?.querySelector('[aria-current]')
  if (bar && on) bar.scrollLeft += on.getBoundingClientRect().left - bar.getBoundingClientRect().left - (bar.clientWidth - on.offsetWidth) / 2
  const params = new URLSearchParams(location.search)
  for (const k of FIELDS[props.view] || []) if (params.get(k)) f[k] = params.get(k)
  // 筛选写回网址，便于分享；不加历史记录
  watch(() => ({ ...f }), (v) => {
    const p = new URLSearchParams()
    for (const k of FIELDS[props.view] || []) if (v[k]) p.set(k, v[k])
    history.replaceState(history.state, '', location.pathname + (p.size ? `?${p}` : '') + location.hash)
  })
})

// ---- 各页用到的组合 -----------------------------------------------------------------------------------
const stats = [
  ['companies', data.companies.length, 'orgs'], ['applications', data.applications.length, 'apps'],
  ['labs', data.labs.length, 'teams'], ['agentic-commerce', data.protocols.length, 'protocols'],
]
const byTask = Object.keys(sectors).map((id) => ({
  id, orgs: data.companies.filter((c) => c.task === id).length,
  apps: data.applications.filter((a) => a.task === id),
})).filter((x) => x.orgs || x.apps.length)
const appsOf = (id) => data.applications.filter((a) => a.companies.includes(id))
const protocolsOf = (id) => data.protocols.filter((p) => p.companies.includes(id))
const labsOf = (id) => data.labs.filter((l) => l.company === id)
const dealsOf = (id) => data.deals.filter((d) => d.company === id)
const money = (n, currency) => (n == null ? ui('undisclosed')
  : new Intl.NumberFormat(zh.value ? 'zh-CN' : 'en-US', { style: 'currency', currency, notation: 'compact', maximumFractionDigits: 2 }).format(n))
const stepCount = (k) => data.protocols.filter((p) => p.steps.includes(k)).length
const dist = computed(() => [
  ['companies', 'task', sectors, 'distCompanies', data.companies],
  ['applications', 'level', evidence, 'distApps', data.applications],
  ['labs', 'kind', labTypes, 'distLabs', data.labs],
].map(([view, key, labels, title, rows]) => ({
  view, key, title, total: rows.length,
  bars: Object.entries(labels).map(([id, label]) => ({ id, label, n: rows.filter((r) => r[key] === id).length })).filter((b) => b.n).sort((a, b) => b.n - a.n),
})))
const host = (u) => u.split('/')[2].replace(/^www\./, '')
</script>

<template>
  <div class="page industry">
    <header class="in-head">
      <h1>{{ pick(pages[view]) }}</h1>
      <p class="in-lead">{{ pick(captions[view]) }}</p>
      <dl v-if="view === 'home'" class="in-stats">
        <div v-for="[v, n, u] in stats" :key="v"><dt><a :href="go(v)">{{ pick(pages[v]) }}</a></dt><dd><b>{{ n }}</b> {{ pick(UI[u]) }}</dd></div>
        <div><dt>{{ ui('checked') }}</dt><dd><b>{{ data.checked }}</b></dd></div>
      </dl>
    </header>

    <nav class="in-tabs" :aria-label="ui('tabs')">
      <a v-for="v in VIEWS" :key="v" :href="go(v)" :aria-current="v === view ? 'page' : undefined">{{ pick(tabName[v]) }}</a>
    </nav>

    <!-- 概览 -->
    <template v-if="view === 'home'">
      <div class="in-home">
        <section class="in-tasks" aria-labelledby="in-by-task">
          <div class="in-block-head"><h2 id="in-by-task">{{ ui('byTask') }}</h2><p>{{ ui('byTaskLead') }}</p></div>
          <a v-for="x in byTask" :key="x.id" class="in-task" :href="go('applications', '', `task=${x.id}`)">
            <div>
              <h3>{{ pick(sectors[x.id]) }}</h3>
              <p>{{ x.apps.slice(0, 3).map((a) => pick(a.title)).join(' · ') }}</p>
            </div>
            <small>{{ unit(x.apps.length, 'apps') }} · {{ unit(x.orgs, 'orgs') }}</small>
            <ArrowRight :size="18" aria-hidden="true" />
          </a>
        </section>
        <section class="in-spot" aria-labelledby="in-spot">
          <p class="in-kicker">{{ ui('spotKicker') }}</p>
          <h2 id="in-spot">{{ ui('spotTitle') }}</h2>
          <p>{{ ui('spotText') }}</p>
          <ol class="in-flow"><li v-for="(s, k) in steps" :key="k">{{ pick(s) }}</li></ol>
          <a class="in-spot-link" :href="go('agentic-commerce')">{{ ui('spotLink') }} <ArrowRight :size="16" aria-hidden="true" /></a>
        </section>
      </div>
      <section class="in-block" aria-labelledby="in-teams">
        <div class="in-block-head row"><h2 id="in-teams">{{ ui('teamsTitle') }}</h2><a :href="go('labs')">{{ ui('teamsMore') }} →</a></div>
        <ul class="in-people">
          <li v-for="l in data.labs" :key="l.id"><a :href="go('labs', l.id)"><b>{{ l.person }}</b><span>{{ l.owner }} · {{ l.name }}</span></a></li>
        </ul>
      </section>
    </template>

    <!-- 产业指标 -->
    <template v-else-if="view === 'indicators'">
      <div class="in-dist">
        <section v-for="g in dist" :key="g.view" class="in-card">
          <h2>{{ ui(g.title) }}</h2>
          <p class="in-small">{{ ui('sample') }} {{ g.total }} · {{ ui('checked') }} {{ data.checked }}</p>
          <a v-for="b in g.bars" :key="b.id" class="in-bar" :href="go(g.view, '', `${g.key}=${b.id}`)">
            <span>{{ pick(b.label) }}</span><i><b :style="{ inlineSize: (100 * b.n / g.total) + '%' }"></b></i><strong>{{ b.n }}</strong>
          </a>
        </section>
        <section class="in-card">
          <h2>{{ ui('method') }}</h2>
          <p class="in-text">{{ ui('methodText') }}</p>
        </section>
      </div>
    </template>

    <!-- 四个列表页 -->
    <template v-else>
      <div v-if="view === 'agentic-commerce'" class="in-steps" role="group" :aria-label="pick(pages[view])">
        <button v-for="(s, k, i) in steps" :key="k" type="button" :aria-pressed="f.step === k" @click="toggle('step', k)">
          <span class="num">0{{ i + 1 }}</span><strong>{{ pick(s) }}</strong><small>{{ stepCount(k) }} {{ ui('stepDocumented') }}</small>
        </button>
      </div>
      <div class="in-filters">
        <div v-for="g in filterRows" :key="g.key" class="in-filter">
          <span class="in-filter-name">{{ pick(filterName[g.key]) }}</span>
          <button type="button" :aria-pressed="!f[g.key]" @click="pickAll(g.key)">{{ ui('all') }}</button>
          <button v-for="x in g.items" :key="x.id" type="button" :aria-pressed="f[g.key] === x.id" @click="toggle(g.key, x.id)">{{ pick(x.label) }}<small>{{ x.n }}</small></button>
        </div>
        <div class="in-filter-foot">
          <label class="in-search"><Search :size="16" aria-hidden="true" /><input v-model="f.q" type="search" :data-results="shown.length" @focus="gateFocus('industry', $event)" :placeholder="ui('search')" :aria-label="ui('search')" /></label>
          <span class="in-count">{{ unit(shown.length, { companies: 'orgs', labs: 'teams', applications: 'apps', 'agentic-commerce': 'protocols' }[view]) }}</span>
          <button v-if="filtered" type="button" class="in-clear" @click="clear">{{ ui('clear') }}</button>
          <span class="in-checked">{{ ui('checked') }} {{ data.checked }}</span>
        </div>
      </div>

      <!-- 协议对照表 -->
      <div v-if="view === 'agentic-commerce' && shown.length" class="in-matrix" tabindex="0">
        <table>
          <thead><tr><th scope="col">{{ ui('matrixHead') }}</th><th v-for="(s, k) in steps" :key="k" scope="col" :class="{ on: f.step === k }">{{ pick(s) }}</th></tr></thead>
          <tbody>
            <tr v-for="p in shown" :key="p.id">
              <th scope="row"><a :href="`#p-${p.id}`">{{ p.name }}</a><small>{{ p.companies.map((id) => orgName(company[id])).join(' · ') }}</small></th>
              <td v-for="(s, k) in steps" :key="k" :class="{ on: f.step === k }">
                <Check v-if="p.steps.includes(k)" :size="16" :aria-label="ui('documented')" /><span v-else aria-hidden="true">—</span>
              </td>
            </tr>
          </tbody>
        </table>
        <p class="in-small">{{ ui('matrixNote') }}</p>
      </div>

      <p v-if="!shown.length && looser" class="in-empty">{{ ui('looser', { n: looser }) }} <button type="button" class="in-looser" @click="dropFilters">{{ ui('looserShow') }}</button></p>
      <p v-else-if="!shown.length" class="in-empty">{{ ui('none') }}</p>
      <ul v-else class="in-grid">
        <!-- 机构 -->
        <template v-if="view === 'companies'">
          <li v-for="c in shown" :id="c.id" :key="c.id" class="in-item">
            <p class="in-meta">{{ pick(sectors[c.task]) }} · {{ pick(regions[c.region]) }}</p>
            <h2>{{ orgName(c) }}<small v-if="otherName(c) !== orgName(c)">{{ otherName(c) }}</small></h2>
            <p class="in-text">{{ pick(c.summary) }}</p>
            <p class="in-tags"><span>{{ pick(roles[c.role]) }}</span><span>{{ pick(tech[c.tech]) }}</span></p>
            <div v-for="d in dealsOf(c.id)" :key="d.id" class="in-deal">
              <p>{{ ui('funding') }} · {{ d.round ? ui('round', { r: d.round }) : ui('roundNone') }} · {{ d.announced }}</p>
              <dl><div><dt>{{ ui('amount') }}</dt><dd>{{ money(d.amount, d.currency) }}</dd></div><div><dt>{{ ui('valuation') }}</dt><dd>{{ money(d.valuation, d.currency) }}</dd></div></dl>
              <p class="in-small">{{ ui('lead') }} {{ d.lead.join(' · ') }} · <a :href="d.source" target="_blank" rel="noopener">{{ host(d.source) }}</a></p>
            </div>
            <p class="in-links">
              <a v-for="a in appsOf(c.id)" :key="a.id" :href="go('applications', a.id)">{{ pick(a.title) }} →</a>
              <a v-for="p in protocolsOf(c.id)" :key="p.id" :href="go('agentic-commerce', `p-${p.id}`)">{{ p.name }} →</a>
              <a v-for="l in labsOf(c.id)" :key="l.id" :href="go('labs', l.id)">{{ l.name }} →</a>
              <a class="src" :href="c.source" target="_blank" rel="noopener">{{ ui('source') }}</a>
            </p>
          </li>
        </template>
        <!-- 研究团队 -->
        <template v-else-if="view === 'labs'">
          <li v-for="l in shown" :id="l.id" :key="l.id" class="in-item">
            <p class="in-meta">{{ pick(labTypes[l.kind]) }} · {{ pick(sectors[l.task]) }}</p>
            <h2>{{ l.person }}<small>{{ pick(l.role) }}</small></h2>
            <p class="in-text"><b>{{ l.owner }}</b> · {{ l.name }}</p>
            <p class="in-links">
              <a v-if="l.projectURL" :href="l.projectURL" target="_blank" rel="noopener">{{ ui('project') }} · {{ l.project }}</a>
              <a v-if="l.company" :href="go('companies', l.company)">{{ orgName(company[l.company]) }} →</a>
              <a class="src" :href="l.source" target="_blank" rel="noopener">{{ ui('source') }}</a>
            </p>
          </li>
        </template>
        <!-- 应用 -->
        <template v-else-if="view === 'applications'">
          <li v-for="a in shown" :id="a.id" :key="a.id" class="in-item">
            <p class="in-meta"><span class="in-level" :data-level="a.level">{{ pick(evidence[a.level]) }}</span> {{ pick(sectors[a.task]) }}</p>
            <h2>{{ pick(a.title) }}</h2>
            <p class="in-text">{{ pick(a.summary) }}</p>
            <p class="in-links">
              <a v-for="id in a.companies" :key="id" :href="go('companies', id)">{{ orgName(company[id]) }} →</a>
              <a class="src" :href="a.source" target="_blank" rel="noopener">{{ ui('source') }}</a>
            </p>
          </li>
        </template>
        <!-- 协议与产品 -->
        <template v-else>
          <li v-for="p in shown" :id="`p-${p.id}`" :key="p.id" class="in-item">
            <p class="in-meta">{{ pick(evidence[p.kind]) }} · {{ p.companies.map((id) => orgName(company[id])).join(' · ') }}</p>
            <h2>{{ p.name }}</h2>
            <p class="in-text">{{ pick(p.summary) }}</p>
            <p class="in-tags"><span v-for="k in p.steps" :key="k">{{ pick(steps[k]) }}</span></p>
            <p class="in-links">
              <a v-for="id in p.companies" :key="id" :href="go('companies', id)">{{ orgName(company[id]) }} →</a>
              <a class="src" :href="p.source" target="_blank" rel="noopener">{{ ui('source') }}</a>
              <a v-for="u in p.more || []" :key="u" class="src" :href="u" target="_blank" rel="noopener">{{ host(u) }}</a>
            </p>
          </li>
        </template>
      </ul>
    </template>
  </div>
</template>
