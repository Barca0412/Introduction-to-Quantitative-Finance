<script setup>
// 研报库 → 海外机构研究 → 最新研究: the research overseas institutions published on their own
// sites in the last year (scripts/overseas/, weekly), newest first, grouped by month. Left:
// institution and type filters. Each row: date, institution, type; on Chinese pages the title in
// Chinese with the original under it and the description in Chinese; a link to the original. Nothing is copied from the articles.
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from '../../i18n/index.js'

const props = defineProps({ research: { type: Object, required: true } })
const { t, isZh } = useI18n()
const sources = props.research.sources
const items = props.research.items
const KINDS = ['paper', 'whitepaper', 'memo', 'outlook']
const kinds = KINDS.map((k) => ({ k, n: items.filter((it) => it.k === k).length })).filter((x) => x.n)
const sname = (id) => { const s = sources.find((x) => x.id === id); return s ? (isZh.value ? s.name : s.name_en) : id }

const inst = ref('')
const kind = ref('')
const query = ref('')
const norm = (s) => String(s).toLowerCase().replace(/\s+/g, '')
const shown = computed(() => {
  const q = norm(query.value)
  return items.filter((it) =>
    (!inst.value || it.s === inst.value) && (!kind.value || it.k === kind.value) &&
    (!q || norm(`${it.t} ${it.tz || ''} ${it.z} ${it.e} ${sname(it.s)}`).includes(q)))
})
const months = computed(() => {
  const by = new Map()
  for (const it of shown.value) {
    const m = it.d.slice(0, 7)
    if (!by.has(m)) by.set(m, [])
    by.get(m).push(it)
  }
  return [...by.entries()].map(([m, rows]) => ({ m, rows }))
})
const monthName = (m) => (isZh.value ? `${m.slice(0, 4)} 年 ${Number(m.slice(5))} 月`
  : new Date(`${m}-15`).toLocaleDateString('en', { year: 'numeric', month: 'long' }))
const day = (d) => `${d.slice(5, 7)}/${d.slice(8, 10)}`
const line = (it) => (isZh.value ? it.z || it.e : it.e || it.z)
const filtered = computed(() => inst.value || kind.value || query.value.trim())
function clear() { inst.value = ''; kind.value = ''; query.value = '' }

// Filters in the address (?inst=&type=&q=), like the report list.
const ready = ref(false)
onMounted(() => {
  const p = new URLSearchParams(location.search)
  if (sources.some((s) => s.id === p.get('inst'))) inst.value = p.get('inst')
  if (KINDS.includes(p.get('type'))) kind.value = p.get('type')
  query.value = p.get('q') || ''
  ready.value = true
})
watch([inst, kind, query], () => {
  if (!ready.value) return
  const p = new URLSearchParams(location.search)
  for (const [k, v] of [['inst', inst.value], ['type', kind.value], ['q', query.value.trim()]]) v ? p.set(k, v) : p.delete(k)
  const qs = p.toString()
  history.replaceState(history.state, '', `${location.pathname}${qs ? `?${qs}` : ''}${location.hash}`)
})
</script>

<template>
  <div class="rc-layout">
    <aside class="rc-rail" :aria-label="t('resources.rcFilters')">
      <h2 class="rc-rail-h">{{ t('resources.olInst') }}</h2>
      <ul class="rc-opts">
        <li><button type="button" :aria-pressed="!inst" @click="inst = ''"><span>{{ t('resources.rcAll') }}</span><span class="num">{{ items.length }}</span></button></li>
        <li v-for="s in sources" :key="s.id">
          <button type="button" :aria-pressed="inst === s.id" @click="inst = inst === s.id ? '' : s.id"><span>{{ isZh ? s.name : s.name_en }}</span><span class="num">{{ s.count }}</span></button>
        </li>
      </ul>
      <h2 v-if="kinds.length" class="rc-rail-h">{{ t('resources.olKind') }}</h2>
      <ul v-if="kinds.length" class="rc-opts">
        <li v-for="x in kinds" :key="x.k">
          <button type="button" :aria-pressed="kind === x.k" @click="kind = kind === x.k ? '' : x.k"><span>{{ t(`resources.olKind_${x.k}`) }}</span><span class="num">{{ x.n }}</span></button>
        </li>
      </ul>
    </aside>

    <section class="rc-main" :aria-label="t('resources.olListLabel')">
      <div class="rc-toolbar">
        <label class="rc-search">
          <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" /><path d="m13 13 4 4" /></svg>
          <input v-model="query" type="search" :placeholder="t('resources.olSearch')" :aria-label="t('resources.olSearch')" />
        </label>
      </div>
      <p class="rc-status" aria-live="polite">
        {{ t('resources.olShowing', { n: shown.length, total: items.length }) }}
        <button v-if="filtered" type="button" @click="clear">{{ t('resources.rcClear') }}</button>
      </p>
      <p v-if="!shown.length" class="rc-empty">{{ t('resources.olNone') }}</p>

      <section v-for="g in months" :key="g.m" class="rc-group">
        <header class="rc-group-head"><h2>{{ monthName(g.m) }}</h2><span class="rc-group-n num">{{ g.rows.length }}</span></header>
        <ol class="rc-list">
          <li v-for="it in g.rows" :key="it.u" class="rc-row ol-row">
            <span class="rc-date num">{{ day(it.d) }}</span>
            <div class="rc-body">
              <span class="ol-tags"><b>{{ sname(it.s) }}</b><span v-if="it.k">{{ t(`resources.olKind_${it.k}`) }}</span></span>
              <template v-if="isZh && it.tz">
                <a class="rc-title" :href="it.u" target="_blank" rel="noopener">{{ it.tz }}</a>
                <span class="ol-orig" lang="en">{{ it.t }}</span>
              </template>
              <a v-else class="rc-title" :href="it.u" target="_blank" rel="noopener" lang="en">{{ it.t }}</a>
              <span v-if="line(it)" class="rc-note" :lang="isZh && it.z ? undefined : 'en'">{{ line(it) }}</span>
            </div>
            <span class="rc-acts"><a class="rc-pdf" :href="it.u" target="_blank" rel="noopener" :aria-label="`${t('resources.olOriginal')}: ${it.t}`">{{ t('resources.olOriginal') }} ↗</a></span>
          </li>
        </ol>
      </section>
    </section>
  </div>
</template>
