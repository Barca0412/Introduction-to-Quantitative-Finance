<script setup>
// 研报库 → 海外机构研究 → 最新研究: the research overseas institutions published on their own
// sites in the last year (scripts/overseas/, weekly), newest first, grouped by month. Left:
// institution and type filters. Each row: date, institution, type; on Chinese pages the title in
// Chinese with the original under it and the description in Chinese; a link to the original. Nothing is copied from the articles.
// kind="journals": 研报库 → 学术论文 → 顶刊新论文 (scripts/journals/): the same list for journal papers,
// filtered by journal (overseas and Chinese journals apart), with the authors under the title.
// Journal papers tagged the way finance scholars search (scripts/journals/tags.yaml) get four more
// filters at the top of the left column (field, method, data, region; each folds) and a row of small
// tags under the summary; clicking a tag filters by it.
// A journal paper also has its own page on the site (/library/paper/<slug>/, the paper's `p`):
// its title opens that paper in a panel on the right (JournalPaperDrawer.vue) instead of leaving
// for the journal, and the address carries #paper=<slug>. Rows without `p` (data written before
// papers had pages, and the other two kinds) keep the link to the original.
import SearchMark from '../SearchMark.vue'
import { pageSearch } from '../../pageSearch.mjs'
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { withBase } from 'vitepress'
import { useI18n } from '../../i18n/index.js'
import { requireLogin, gateFocus } from '../../auth.js'
import JournalPaperDrawer from './JournalPaperDrawer.vue'
import { authorLine, journalSitePath } from './journalPaper.mjs'
import { authorSitePath } from './journalAuthor.mjs'

const props = defineProps({ research: { type: Object, required: true }, kind: { type: String, default: 'overseas' } })
const journals = props.kind === 'journals'
const conferences = props.kind === 'conferences'
// Text keys: ol* for overseas research, jl* for journal papers, cl* for conference papers.
const L = (key, vars) => t(`resources.${conferences ? 'cl' : journals ? 'jl' : 'ol'}${key}`, vars)
const { t, isZh, link, code } = useI18n()
const sources = props.research.sources
const items = props.research.items
const KINDS = ['paper', 'whitepaper', 'memo', 'outlook']
const kinds = KINDS.map((k) => ({ k, n: items.filter((it) => it.k === k).length })).filter((x) => x.n)
// Journals: overseas and Chinese ones under their own heading.
const groups = journals && !conferences
  ? ['overseas', 'conference', 'domestic'].map((g) => ({ g, list: sources.filter((s) => (s.group || 'overseas') === g) })).filter((x) => x.list.length)
  : [{ g: '', list: sources }]
const sname = (id) => { const s = sources.find((x) => x.id === id); return s ? (isZh.value ? s.name : s.name_en) : id }

const inst = ref('')
const kind = ref('')
const query = ref('')
// Journal papers the model marked as using or studying AI (it.ai): a yellow tag, and a toggle.
const aiCount = items.filter((it) => it.ai).length
const aiOnly = ref(false)
// Conference papers: filter by meeting year too.
const yearList = conferences ? [...new Set(items.map((it) => it.y))].sort((a, b) => b - a) : []
const year = ref(0)
// Scholar tags: key on each paper -> the word in the address.
const tagData = journals && !conferences ? props.research.tags : null
// Who funded a paper and where it was presented (rk, read from what the paper prints: scripts/journals/recognition.py).
const recogData = tagData ? props.research.recognition || [] : []
const FACETS = tagData ? [['f', 'field'], ['m', 'method'], ['dt', 'data'], ['r', 'region'], ['rk', 'recog']].map(([key, param]) => ({ key, param, options: key === 'rk' ? recogData : tagData[key] || [] })).filter((x) => x.options.length) : []
const picked = reactive({ f: '', m: '', dt: '', r: '', rk: '' })
const open = reactive({ f: false, m: false, dt: false, r: false, rk: false })
const tagName = (key, id) => { const o = (key === 'rk' ? recogData : tagData?.[key] || []).find((x) => x.id === id); return o ? (isZh.value ? o.zh : o.en) : id }
// Fields come in two blocks (finance, economics); the other groups are one list.
const blocks = (facet) => (facet.key === 'f'
  ? ['finance', 'economics'].map((g) => ({ g, list: facet.options.filter((o) => o.g === g) })).filter((b) => b.list.length)
  : facet.key === 'rk'
    ? ['f', 'c', 'w'].map((g) => ({ g, sub: `jlRecogGroup_${g}`, list: facet.options.filter((o) => o.g === g) })).filter((b) => b.list.length)
    : [{ g: '', list: facet.options }])
// "Not stated" says nothing on a row; it stays in the filter.
const QUIET = { dt: ['unstated'], r: ['none'] }
const chips = (it) => FACETS.filter(({ key }) => key !== 'rk').flatMap(({ key }) => (it[key] || []).filter((id) => !(QUIET[key] || []).includes(id)).map((id) => ({ key, id })))
const theory = (it) => (isZh.value ? it.th : it.the) || ''
const tagWords = (it) => (tagData && it.f ? `${FACETS.filter(({ key }) => key !== 'rk').flatMap(({ key }) => (it[key] || []).map((id) => tagName(key, id))).join(' ')} ${it.th || ''} ${it.the || ''} ${(it.ds || []).join(' ')} ${it.dz || ''} ${it.de || ''}` : '')
// 12-28 用户定：筛选和搜索要登录
const gateReason = journals ? 'journalFilter' : conferences ? 'conferences' : 'overseas'
const gate = (action) => requireLogin(gateReason, action)
function pick(key, id) { gate(() => { picked[key] = picked[key] === id ? '' : id }) }
// Every word, in either language (pageSearch.mjs): titles, authors, summaries, the source, the session, the tags.
const search = pageSearch((it) => [it.t, it.tz, it.te, it.a, it.ae, it.z, it.e, sname(it.s), it.se, it.see, tagWords(it)],
  (it) => [it.t, it.tz, it.te])
const passesFilters = (it) => (!inst.value || it.s === inst.value) && (!kind.value || it.k === kind.value) && (!aiOnly.value || it.ai) && (!year.value || it.y === year.value) &&
  FACETS.every(({ key }) => !picked[key] || (it[key] || []).includes(picked[key]))
const shown = computed(() => {
  const has = search.matcher(query.value)
  return items.filter((it) => passesFilters(it) && has(it))
})
// Nothing found only because of the filters: how many the words alone find.
const narrowed = computed(() => inst.value || kind.value || aiOnly.value || year.value || FACETS.some(({ key }) => picked[key]))
const looser = computed(() => (!shown.value.length && narrowed.value && query.value.trim() ? items.filter(search.matcher(query.value)).length : 0))
function dropFilters() { inst.value = ''; kind.value = ''; aiOnly.value = false; year.value = 0; for (const { key } of FACETS) picked[key] = '' }
const months = computed(() => {
  const by = new Map()
  for (const it of shown.value) {
    const m = it.d.slice(0, 7)
    if (!by.has(m)) by.set(m, [])
    by.get(m).push(it)
  }
  // Within a month, papers whose title has the words first.
  return [...by.entries()].map(([m, rows]) => ({ m, rows: search.titleFirst(rows, query.value) }))
})
const monthName = (m) => (isZh.value ? `${m.slice(0, 4)} 年 ${Number(m.slice(5))} 月`
  : new Date(`${m}-15`).toLocaleDateString('en', { year: 'numeric', month: 'long' }))
const day = (d) => `${d.slice(5, 7)}/${d.slice(8, 10)}`
const line = (it) => (isZh.value ? it.z || it.e : it.e || it.z)
// The title in this page's language first, the original under it: overseas papers have a Chinese
// translation (tz), Chinese papers an English one (te).
const title = (it) => (isZh.value ? it.tz || it.t : it.te || it.t)
const original = (it) => (title(it) !== it.t ? it.t : '')
const sessionName = (it) => (isZh.value ? it.se : it.see || it.se)
const zhText = (text) => /[㐀-鿿]/.test(text)
const filtered = computed(() => inst.value || kind.value || aiOnly.value || year.value || query.value.trim() || FACETS.some(({ key }) => picked[key]))
function clear() { inst.value = ''; kind.value = ''; aiOnly.value = false; year.value = 0; query.value = ''; for (const { key } of FACETS) picked[key] = '' }

// The paper open in the panel, by its slug; '' when the panel is closed.
const paged = journals && !conferences
const bySlug = new Map(paged ? items.filter((it) => it.p).map((it) => [it.p, it]) : [])
const openSlug = ref('')
const openItem = computed(() => bySlug.get(openSlug.value) || null)
const openIndex = computed(() => (openItem.value ? shown.value.indexOf(openItem.value) : -1))
const pageHref = (it) => withBase(journalSitePath(it.p, code.value))
// Authors with a page of their own (it.ap, the ids in the authors' order): their names on the row link to it.
const rowAuthors = (it) => authorLine(it, code.value)
const authorHref = (id) => withBase(authorSitePath(id, code.value))
// A plain click opens the panel; with a modifier key (or the middle button) the link opens the paper's page.
function onTitle(event, it) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  openSlug.value = it.p
}
function step(direction) {
  const next = shown.value[openIndex.value + direction]
  if (openIndex.value >= 0 && next?.p) openSlug.value = next.p
}
// A tag clicked in the panel: back to the list, filtered by it.
function filterBy(key, id) { openSlug.value = ''; picked[key] = id; open[key] = true }
function slugInAddress() {
  try { return location.hash.startsWith('#paper=') ? decodeURIComponent(location.hash.slice(7)) : '' } catch { return '' }
}
function fromAddress() { const slug = slugInAddress(); openSlug.value = bySlug.has(slug) ? slug : '' }

// Filters in the address (?inst=&type=&q=), like the report list.
const ready = ref(false)
onMounted(() => {
  const p = new URLSearchParams(location.search)
  if (sources.some((s) => s.id === p.get('inst'))) inst.value = p.get('inst')
  if (KINDS.includes(p.get('type'))) kind.value = p.get('type')
  aiOnly.value = aiCount > 0 && p.get('ai') === '1'
  if (yearList.includes(Number(p.get('year')))) year.value = Number(p.get('year'))
  query.value = p.get('q') || ''
  for (const { key, param, options } of FACETS) {
    if (options.some((o) => o.id === p.get(param))) { picked[key] = p.get(param); open[key] = true }
  }
  if (paged) {
    fromAddress()
    window.addEventListener('hashchange', fromAddress)
    window.addEventListener('popstate', fromAddress)
  }
  ready.value = true
})
onBeforeUnmount(() => {
  window.removeEventListener('hashchange', fromAddress)
  window.removeEventListener('popstate', fromAddress)
})
// The open paper goes in the address, so a reload or a shared link opens it again.
watch(openSlug, (slug) => {
  if (!ready.value || slug === slugInAddress()) return
  history.replaceState(history.state, '', `${location.pathname}${location.search}${slug ? `#paper=${encodeURIComponent(slug)}` : ''}`)
})
watch([inst, kind, query, aiOnly, year, picked], () => {
  if (!ready.value) return
  const p = new URLSearchParams(location.search)
  for (const [k, v] of [['inst', inst.value], ['type', kind.value], ['ai', aiOnly.value ? '1' : ''], ['year', year.value ? String(year.value) : ''], ['q', query.value.trim()],
    ...FACETS.map(({ key, param }) => [param, picked[key]])]) v ? p.set(k, v) : p.delete(k)
  const qs = p.toString()
  history.replaceState(history.state, '', `${location.pathname}${qs ? `?${qs}` : ''}${location.hash}`)
})
</script>

<template>
  <div class="rc-layout">
    <aside class="rc-rail" :aria-label="t('resources.rcFilters')">
      <template v-if="FACETS.length">
        <h2 class="rc-rail-h">{{ t('resources.jlFacets') }}</h2>
        <p v-if="tagData.tagged < items.length" class="rc-rail-note">{{ t('resources.jlTagged', { n: tagData.tagged, total: items.length }) }}</p>
        <details v-for="facet in FACETS" :key="facet.key" class="rc-fold" :open="open[facet.key]" @toggle="open[facet.key] = $event.target.open">
          <summary><span>{{ t(`resources.jlTag_${facet.key}`) }}</span><span class="rc-fold-v">{{ picked[facet.key] ? tagName(facet.key, picked[facet.key]) : t('resources.rcAll') }}</span></summary>
          <template v-for="b in blocks(facet)" :key="b.g">
            <p v-if="b.g" class="rc-rail-sub">{{ t(b.sub ? `resources.${b.sub}` : `resources.jlFieldGroup_${b.g}`) }}</p>
            <ul class="rc-opts">
              <li v-for="o in b.list" :key="o.id">
                <button type="button" :aria-pressed="picked[facet.key] === o.id" @click="pick(facet.key, o.id)"><span>{{ isZh ? o.zh : o.en }}</span><span class="num">{{ o.n }}</span></button>
              </li>
            </ul>
          </template>
        </details>
      </template>
      <h2 class="rc-rail-h">{{ L('Inst') }}</h2>
      <ul class="rc-opts">
        <li><button type="button" :aria-pressed="!inst" @click="gate(() => { inst = '' })"><span>{{ t('resources.rcAll') }}</span><span class="num">{{ items.length }}</span></button></li>
      </ul>
      <template v-for="x in groups" :key="x.g">
        <p v-if="x.g" class="rc-rail-sub">{{ t(`resources.jlGroup_${x.g}`) }}</p>
        <ul class="rc-opts">
          <li v-for="s in x.list" :key="s.id">
            <button type="button" :aria-pressed="inst === s.id" @click="gate(() => { inst = inst === s.id ? '' : s.id })"><span>{{ isZh ? s.name : s.name_en }}</span><span class="num">{{ s.count }}</span></button>
          </li>
        </ul>
      </template>
      <template v-if="yearList.length">
        <h2 class="rc-rail-h">{{ t('resources.clYears') }}</h2>
        <ul class="rc-opts">
          <li v-for="y in yearList" :key="y">
            <button type="button" :aria-pressed="year === y" @click="gate(() => { year = year === y ? 0 : y })"><span class="num">{{ y }}</span><span class="num">{{ items.filter((it) => it.y === y).length }}</span></button>
          </li>
        </ul>
      </template>
      <h2 v-if="kinds.length" class="rc-rail-h">{{ t('resources.olKind') }}</h2>
      <ul v-if="kinds.length" class="rc-opts">
        <li v-for="x in kinds" :key="x.k">
          <button type="button" :aria-pressed="kind === x.k" @click="gate(() => { kind = kind === x.k ? '' : x.k })"><span>{{ t(`resources.olKind_${x.k}`) }}</span><span class="num">{{ x.n }}</span></button>
        </li>
      </ul>
    </aside>

    <section class="rc-main" :aria-label="L('ListLabel')">
      <div class="rc-toolbar">
        <label class="rc-search">
          <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" /><path d="m13 13 4 4" /></svg>
          <input v-model="query" type="search" :data-results="shown.length" :placeholder="L('Search')" :aria-label="L('Search')" @focus="gateFocus(gateReason, $event)" />
        </label>
        <button v-if="aiCount" type="button" class="rc-toggle" :aria-pressed="aiOnly" @click="gate(() => { aiOnly = !aiOnly })">
          <span class="rc-dot" aria-hidden="true"></span>{{ t('resources.jlAiOnly', { n: aiCount }) }}
        </button>
      </div>
      <p class="rc-status" aria-live="polite">
        {{ L('Showing', { n: shown.length, total: items.length }) }}
        <button v-if="filtered" type="button" @click="clear">{{ t('resources.rcClear') }}</button>
      </p>
      <p v-if="!shown.length && looser" class="rc-empty">{{ t('resources.searchLooser', { n: looser }) }} <button type="button" class="rc-looser" @click="dropFilters">{{ t('resources.searchLooserShow') }}</button></p>
      <p v-else-if="!shown.length" class="rc-empty">{{ L('None') }}</p>

      <section v-for="g in months" :key="g.m" class="rc-group">
        <header class="rc-group-head"><h2>{{ monthName(g.m) }}</h2><span class="rc-group-n num">{{ g.rows.length }}</span></header>
        <ol class="rc-list">
          <li v-for="it in g.rows" :key="it.p || it.u" class="rc-row ol-row">
            <span class="rc-date num">{{ it.dm ? '' : day(it.d) }}</span>
            <div class="rc-body">
              <span class="ol-tags"><b>{{ sname(it.s) }}</b><span v-if="it.ai" class="ol-ai">AI</span><span v-if="it.k">{{ t(`resources.olKind_${it.k}`) }}</span></span>
              <a v-if="paged && it.p" class="rc-title vp-raw" :href="pageHref(it)" :lang="zhText(title(it)) ? 'zh' : 'en'" @click="onTitle($event, it)"><SearchMark :text="title(it)" :q="query" /></a>
              <a v-else class="rc-title" :href="it.u" target="_blank" rel="noopener" :lang="zhText(title(it)) ? 'zh' : 'en'"><SearchMark :text="title(it)" :q="query" /></a>
              <span v-if="original(it)" class="ol-orig" :lang="zhText(it.t) ? 'zh' : 'en'">{{ original(it) }}</span>
              <span v-if="it.a && it.ap" class="ol-orig ol-authors"><template v-for="(name, index) in rowAuthors(it).names" :key="index"><template v-if="index">, </template><a v-if="it.ap[index]" class="ol-author" :href="authorHref(it.ap[index])" :title="t('resources.jaLink', { name })">{{ name }}</a><template v-else>{{ name }}</template></template>{{ rowAuthors(it).more }}</span>
              <span v-else-if="it.a" class="ol-orig ol-authors">{{ rowAuthors(it).names.join(', ') }}{{ rowAuthors(it).more }}</span>
              <span v-if="it.se" class="ol-orig">{{ t('resources.clSession') }}<a v-if="it.si" class="ol-session" :href="`${link('/library/session')}?m=${it.s}-${it.y}&s=${encodeURIComponent(it.si)}`">{{ sessionName(it) }}</a><template v-else>{{ sessionName(it) }}</template></span>
              <span v-if="line(it)" class="rc-note" :lang="isZh && it.z ? undefined : 'en'">{{ line(it) }}</span>
              <span v-if="tagData && it.f" class="ol-facets">
                <button v-for="c in chips(it)" :key="c.key + c.id" type="button" :class="`ol-facet ol-facet-${c.key}`" :aria-pressed="picked[c.key] === c.id" :title="t(`resources.jlTag_${c.key}`)" @click="pick(c.key, c.id)">{{ tagName(c.key, c.id) }}</button>
                <span v-if="it.nd" class="ol-facet ol-new">{{ t('resources.jlNewData') }}</span>
                <span v-if="theory(it)" class="ol-fact"><i>{{ t('resources.jlTheory') }}</i>{{ theory(it) }}</span>
                <span v-if="it.ds" class="ol-fact"><i>{{ t('resources.jlDatasets') }}</i>{{ it.ds.join(isZh ? '、' : ', ') }}</span>
              </span>
            </div>
            <span class="rc-acts"><a v-if="it.u" class="rc-pdf" :href="it.u" target="_blank" rel="noopener" :aria-label="`${t('resources.olOriginal')}: ${it.t}`">{{ t('resources.olOriginal') }}</a></span>
          </li>
        </ol>
      </section>
    </section>
    <JournalPaperDrawer v-if="paged" :item="openItem" :research="research" :index="openIndex" :total="shown.length" @close="openSlug = ''" @step="step" @open="openSlug = $event" @filter="filterBy" />
  </div>
</template>
