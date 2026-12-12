<script setup>
// /library/reports: every sell-side report, with its date and broker read from the file name
// (reportMeta.mjs). Left: series and brokers to filter by. Right: search, "by series / by
// date", "with code only", and the list. The full list is rendered at build time (grouped by
// series, with the old #anchors), so search engines and readers without scripts see it all.
import { computed, onMounted, ref, watch } from 'vue'
import { useData } from 'vitepress'
import { data as lib } from '../../library.data.js'
import { useI18n } from '../../i18n/index.js'
import { groupName } from '../../libraryNames.mjs'
import { codeQuery, readerQuery } from '../../../../../scripts/site/library_files.mjs'
import './catalog.css'

const { t, link, isZh, code } = useI18n()
const { frontmatter } = useData()
const { groups, items } = lib.catalog

const QPB = '研报复现'
// A report opens in the site's reader when this build serves it (it.h), else on GitHub (new tab).
// Reproduction code opens in the site's code page (the main site's, on builds without the files).
const codeHref = (dir) => (lib.hosting ? link('/library/code') : `${lib.siteOrigin}/library/code`) + codeQuery(dir)
const open = (it) => (it.h ? { href: link('/library/read') + readerQuery(it.p) } : { href: it.u, target: '_blank', rel: 'noopener' })
const gname = (name) => groupName(name, code.value).name
const zhLang = (text) => (!isZh.value && /[㐀-鿿]/.test(text) ? 'zh' : undefined)
// Rail labels: the 研报复现 folders show as their last part, under one heading.
const label = (name) => {
  const g = gname(name)
  return name.startsWith(QPB + ' / ') ? g.split(' / ').at(-1) : g
}
const railGroups = computed(() => {
  const plain = [], qpb = []
  groups.forEach((g, i) => (g.name.startsWith(QPB) ? qpb : plain).push({ ...g, i }))
  return { plain, qpb }
})
const qpbHead = computed(() => gname(QPB))

// Brokers by number of reports; reports whose file name names none are counted apart.
const brokers = (() => {
  const n = new Map()
  for (const it of items) if (it.b) n.set(it.b, (n.get(it.b) || 0) + 1)
  return [...n.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'))
})()
const BROKERS_SHOWN = 8
const allBrokers = ref(false)
const years = items.map((it) => it.d.slice(0, 4)).filter(Boolean).sort()
const withCode = items.filter((it) => it.c.length).length

// Filters, kept in the address (?series=&broker=&code=1&view=date&q=) so a view can be shared.
const series = ref(-1)
const broker = ref('')
const codeOnly = ref(false)
const view = ref('series')
const query = ref('')

const norm = (s) => String(s).toLowerCase().replace(/\s+/g, '')
const shown = computed(() => {
  const q = norm(query.value)
  return items.filter((it) =>
    (series.value < 0 || it.g === series.value) &&
    (!broker.value || it.b === broker.value) &&
    (!codeOnly.value || it.c.length) &&
    (!q || norm(`${it.t} ${it.b} ${groups[it.g].name}`).includes(q)))
})
const filtered = computed(() => series.value >= 0 || broker.value || codeOnly.value || query.value.trim())

// "By series": the folders in order. "By date": newest first, grouped by year; undated last.
const sections = computed(() => {
  if (view.value === 'series') {
    return groups
      .map((g, i) => ({ key: g.id, id: g.id, name: g.name, url: g.url, total: g.count, rows: shown.value.filter((it) => it.g === i) }))
      .filter((s) => s.rows.length)
  }
  const byYear = new Map()
  for (const it of [...shown.value].sort((a, b) => (b.d || '0').localeCompare(a.d || '0'))) {
    const y = it.d.slice(0, 4) || ''
    if (!byYear.has(y)) byYear.set(y, [])
    byYear.get(y).push(it)
  }
  return [...byYear.entries()].map(([y, rows]) => ({ key: `y${y || 'none'}`, year: y, rows }))
})

function clear() {
  series.value = -1; broker.value = ''; codeOnly.value = false; query.value = ''
}
function pickSeries(i) {
  series.value = series.value === i ? -1 : i
}
function pickBroker(b) {
  broker.value = broker.value === b ? '' : b
}

const ready = ref(false)
onMounted(() => {
  const p = new URLSearchParams(location.search)
  const s = groups.findIndex((g) => g.id === p.get('series'))
  if (s >= 0) series.value = s
  if (brokers.some(([b]) => b === p.get('broker'))) broker.value = p.get('broker')
  codeOnly.value = p.get('code') === '1'
  if (p.get('view') === 'date') view.value = 'date'
  query.value = p.get('q') || ''
  ready.value = true
})
watch([series, broker, codeOnly, view, query], () => {
  if (!ready.value) return
  const p = new URLSearchParams()
  if (series.value >= 0) p.set('series', groups[series.value].id)
  if (broker.value) p.set('broker', broker.value)
  if (codeOnly.value) p.set('code', '1')
  if (view.value === 'date') p.set('view', 'date')
  if (query.value.trim()) p.set('q', query.value.trim())
  const qs = p.toString()
  history.replaceState(history.state, '', `${location.pathname}${qs ? `?${qs}` : ''}${location.hash}`)
})
</script>

<template>
  <div class="content-view">
    <main class="page rc-page" id="main">
      <nav class="crumbs" :aria-label="t('site.crumbsLabel')"><a :href="link('/library/')">{{ t('site.navLibrary') }}</a></nav>
      <header class="rc-head">
        <h1>{{ frontmatter.title }}</h1>
        <p class="rc-lead">{{ t('resources.rcLead') }}</p>
        <dl class="rc-stats">
          <div><dt>{{ t('resources.rcStatReports') }}</dt><dd class="num">{{ items.length }}</dd></div>
          <div><dt>{{ t('resources.rcStatBrokers') }}</dt><dd class="num">{{ brokers.length }}</dd></div>
          <div v-if="years.length"><dt>{{ t('resources.rcStatYears') }}</dt><dd class="num">{{ years[0] }}–{{ years.at(-1) }}</dd></div>
          <div><dt>{{ t('resources.rcStatCode') }}</dt><dd class="num"><span class="rc-dot" aria-hidden="true"></span>{{ withCode }}</dd></div>
        </dl>
      </header>

      <div class="rc-layout">
        <aside class="rc-rail" :aria-label="t('resources.rcFilters')">
          <h2 class="rc-rail-h">{{ t('resources.rcSeries') }}</h2>
          <ul class="rc-opts">
            <li><button type="button" :aria-pressed="series < 0" @click="series = -1"><span>{{ t('resources.rcAll') }}</span><span class="num">{{ items.length }}</span></button></li>
            <li v-for="g in railGroups.plain" :key="g.id">
              <button type="button" :aria-pressed="series === g.i" @click="pickSeries(g.i)"><span :lang="zhLang(label(g.name))">{{ label(g.name) }}</span><span class="num">{{ g.count }}</span></button>
            </li>
          </ul>
          <template v-if="railGroups.qpb.length">
            <p class="rc-rail-sub">{{ qpbHead }}</p>
            <ul class="rc-opts">
              <li v-for="g in railGroups.qpb" :key="g.id">
                <button type="button" :aria-pressed="series === g.i" @click="pickSeries(g.i)"><span :lang="zhLang(label(g.name))">{{ label(g.name) }}</span><span class="num">{{ g.count }}</span></button>
              </li>
            </ul>
          </template>

          <h2 class="rc-rail-h">{{ t('resources.rcBroker') }}</h2>
          <ul class="rc-opts">
            <li v-for="([b, n], k) in brokers" v-show="allBrokers || k < BROKERS_SHOWN || broker === b" :key="b">
              <button type="button" :aria-pressed="broker === b" @click="pickBroker(b)"><span lang="zh">{{ b }}</span><span class="num">{{ n }}</span></button>
            </li>
          </ul>
          <button v-if="brokers.length > BROKERS_SHOWN" type="button" class="rc-more" @click="allBrokers = !allBrokers">
            {{ allBrokers ? t('resources.rcFewer') : t('resources.rcMore', { n: brokers.length - BROKERS_SHOWN }) }}
          </button>
        </aside>

        <section class="rc-main" :aria-label="t('resources.rcListLabel')">
          <div class="rc-toolbar">
            <label class="rc-search">
              <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" /><path d="m13 13 4 4" /></svg>
              <input v-model="query" type="search" :placeholder="t('resources.rcSearch')" :aria-label="t('resources.rcSearch')" />
            </label>
            <div class="rc-seg" role="group" :aria-label="t('resources.rcView')">
              <button type="button" :aria-pressed="view === 'series'" @click="view = 'series'">{{ t('resources.rcBySeries') }}</button>
              <button type="button" :aria-pressed="view === 'date'" @click="view = 'date'">{{ t('resources.rcByDate') }}</button>
            </div>
            <button type="button" class="rc-toggle" :aria-pressed="codeOnly" @click="codeOnly = !codeOnly">
              <span class="rc-dot" aria-hidden="true"></span>{{ t('resources.rcCodeOnly') }}
            </button>
          </div>
          <p class="rc-status" aria-live="polite">
            {{ t('resources.rcShowing', { n: shown.length, total: items.length }) }}
            <button v-if="filtered" type="button" @click="clear">{{ t('resources.rcClear') }}</button>
          </p>

          <p v-if="!shown.length" class="rc-empty">{{ t('resources.rcNone') }}</p>

          <section v-for="s in sections" :key="s.key" :id="s.id" class="rc-group">
            <header class="rc-group-head">
              <h2 v-if="s.year !== undefined">{{ s.year || t('resources.rcNoDate') }}</h2>
              <h2 v-else :lang="zhLang(gname(s.name))">{{ gname(s.name) }}</h2>
              <span class="rc-group-n num">{{ s.rows.length }}<template v-if="s.total && s.total !== s.rows.length"> / {{ s.total }}</template></span>
              <a v-if="s.url" class="rc-folder" :href="s.url" target="_blank" rel="noopener">{{ t('resources.rcFolder') }}</a>
            </header>
            <ol class="rc-list">
              <li v-for="it in s.rows" :key="it.u" class="rc-row">
                <span class="rc-date num">{{ it.d || '—' }}</span>
                <div class="rc-body">
                  <a class="rc-title" v-bind="open(it)" :lang="zhLang(it.t)">{{ it.t }}</a>
                  <span class="rc-meta">
                    <span v-if="it.b" lang="zh">{{ it.b }}</span>
                    <span v-if="view === 'date'" :lang="zhLang(label(groups[it.g].name))">{{ label(groups[it.g].name) }}</span>
                  </span>
                </div>
                <span class="rc-acts">
                  <a v-for="c in it.c" :key="c" class="rc-code" :href="codeHref(c)"><span class="rc-dot" aria-hidden="true"></span>{{ t('resources.libReproCode') }}</a>
                  <a class="rc-pdf" v-bind="open(it)" :aria-label="`PDF: ${it.t}`">PDF</a>
                </span>
              </li>
            </ol>
          </section>
        </section>
      </div>

      <p class="fine">{{ t('resources.libFineBefore') }}<a :href="link('/contact')">{{ t('site.navContact') }}</a>{{ t('resources.libFineAfter') }}</p>
    </main>
  </div>
</template>
