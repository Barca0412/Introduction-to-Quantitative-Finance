<script setup>
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { withBase } from 'vitepress'
import { useI18n } from '../../i18n/index.js'
import { data as initial } from '../../agent.data.js'
import { argsFor, browserSearch, clients, instructions, repo } from './access.mjs'
import { recordDate } from './research.mjs'
import { ArrowUpRight, Check, Copy, Search } from 'lucide-vue-next'

const { t, code, fmt, link } = useI18n()
const collections = ['reports', 'news', 'papers', 'meetings']
const pages = { reports: '/library/', news: '/news/', papers: '/arxiv/papers', meetings: '/library/conferences' }
const client = ref(clients[0]), setup = ref(false), local = ref(false)
const catalog = ref('https://quant.hfthnu.com/data/v1/catalog.json')
const text = ref(null), copied = ref(''), input = ref(initial.q), topic = ref(initial.q)
const groups = shallowRef(initial.groups), selected = ref('reports')
const busy = ref(false), failed = ref(false)
const active = computed(() => groups.value[selected.value])
const prompt = computed(() => instructions(t, { client: client.value, setup: setup.value, catalog: catalog.value, q: input.value.trim() || topic.value }))
const search = browserSearch(withBase('/data/v1/'))
const safeLink = url => /^https?:\/\//i.test(url || '') ? url : undefined
const title = item => selected.value === 'news' ? item.summary[code.value] || item.title
  : code.value === 'zh' && item.title_zh || item.title

onMounted(() => {
  local.value = ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)
  if (local.value || location.protocol === 'https:') catalog.value = new URL(withBase('/data/v1/catalog.json'), location.origin).href
})
watch([client, prompt], () => { copied.value = '' })
async function copy() {
  const value = prompt.value
  try {
    await navigator.clipboard.writeText(value)
    if (value === prompt.value) copied.value = 'ok'
  } catch {
    const range = document.createRange()
    range.selectNodeContents(text.value)
    const selection = window.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
    copied.value = 'manual'
  }
}
async function run(value) {
  const q = value.trim()
  if (!q || busy.value) return
  input.value = q
  busy.value = true
  failed.value = false
  try {
    const result = q === initial.q ? initial.groups : await search(q)
    groups.value = result
    if (!Object.keys(result).length) failed.value = true
    if (!active.value?.total) selected.value = collections.find(key => result[key]?.total) || collections.find(key => result[key]) || 'reports'
  } catch {
    groups.value = {}
    failed.value = true
  } finally {
    topic.value = q
    busy.value = false
  }
}
</script>

<template>
  <div class="page agent-access">
    <header>
      <h1>{{ t('agent.title') }}</h1>
      <p>{{ t('agent.intro') }}</p>
    </header>
    <div class="workspace">
      <section class="instructions" aria-labelledby="client">
        <h2 id="client">{{ t('agent.clients') }}</h2>
        <div class="choices" role="group" aria-labelledby="client">
          <button v-for="name in clients" :key="name" :aria-pressed="name === client" @click="client = name">{{ name }}</button>
        </div>
        <div class="modes" role="group" :aria-label="t('agent.action')">
          <button v-for="mode in ['ask', 'setup']" :key="mode" :aria-pressed="setup === (mode === 'setup')" @click="setup = mode === 'setup'">{{ t('agent.' + mode) }}</button>
        </div>
        <p class="note">{{ t(setup ? 'agent.setupNote' : 'agent.askNote') }}</p>
        <div class="prompt">
          <div class="actions">
            <button class="btn btn-accent" @click="copy">
              <component :is="copied === 'ok' ? Check : Copy" :size="17" aria-hidden="true" />
              {{ t(copied === 'ok' ? 'agent.copied' : setup ? 'agent.copySetup' : 'agent.copyAsk') }}
            </button>
            <span role="status">{{ t(copied === 'ok' ? 'agent.copiedHint' : copied === 'manual' ? 'agent.manual' : 'agent.paste', { client }) }}</span>
          </div>
          <p ref="text">{{ prompt }}</p>
        </div>
        <p v-if="local && !setup" class="note">{{ t('agent.preview') }}</p>
        <a v-if="setup" class="guide" :href="repo + '/tree/main/agent'" target="_blank" rel="noopener">{{ t('agent.guide') }} ↗</a>
      </section>
      <section class="trial" aria-labelledby="try">
        <h2 id="try">{{ t('agent.trial') }}</h2>
        <form role="search" @submit.prevent="run(input)">
          <Search :size="19" aria-hidden="true" />
          <input v-model="input" type="search" maxlength="160" required :aria-label="t('agent.input')" :placeholder="t('agent.input')" />
          <button class="btn btn-ink" :disabled="busy || !input.trim()">{{ t(busy ? 'agent.trying' : 'agent.search') }}</button>
        </form>
        <div class="examples">
          <button v-for="q in t('agent.suggested').split('|')" :key="q" :disabled="busy" @click="run(q)">{{ q }}</button>
        </div>
        <p class="note">{{ t('agent.hint') }}</p>
        <div class="choices tabs" role="group" :aria-label="t('agent.results')">
          <button v-for="name in collections" :key="name" :aria-pressed="selected === name" @click="selected = name">
            {{ t('agent.' + name) }} <span>{{ fmt.number(groups[name]?.total ?? '—') }}</span>
          </button>
        </div>
        <div class="results" aria-live="polite" :aria-busy="busy">
          <p v-if="busy" role="status">{{ t('agent.trying') }}</p>
          <p v-else-if="!active">{{ t(failed ? 'agent.allFailed' : 'agent.unavailable') }} <button @click="run(topic)">{{ t('agent.retry') }}</button></p>
          <p v-else-if="!active.total">{{ t('agent.none') }}</p>
          <template v-else>
            <article v-for="item in active.items" :key="item.id">
              <small>{{ [item.broker || item.provider || item.name || item.venue?.name || item.sources?.join(' / '), selected === 'meetings' && t('agent.scheduled'), recordDate(selected, item) || t('agent.notDated'), item.has_code && t('agent.withCode')].filter(Boolean).join(' · ') }}</small>
              <a :href="safeLink(item.url)" target="_blank" rel="noopener noreferrer">{{ title(item) }} <ArrowUpRight :size="15" aria-hidden="true" /></a>
            </article>
            <p v-if="active.next_offset !== null" class="note">{{ t('agent.showing', { shown: active.items.length, count: fmt.number(active.total) }) }}</p>
          </template>
        </div>
        <details v-if="active && !busy">
          <summary>{{ t('agent.json') }}</summary>
          <pre>{{ JSON.stringify({ tool: 'search_research', arguments: argsFor(topic), dataset: selected, ...active }, null, 2) }}</pre>
        </details>
      </section>
    </div>
    <section class="coverage">
      <div class="row"><h2>{{ t('agent.scope') }}</h2><a :href="withBase('/data/v1/catalog.json')" target="_blank" rel="noopener">{{ t('agent.catalog') }} ↗</a></div>
      <div class="collections">
        <div v-for="name in collections" :key="name">
          <a :href="link(pages[name])">{{ t('agent.' + name) }} ↗</a>
          <strong>{{ fmt.number(initial.groups[name]?.count ?? '—') }}</strong>
          <p>{{ t('agent.' + name + 'Info') }}</p>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.agent-access { max-width: 1220px; padding-block: clamp(28px,5vw,76px) 88px; }
h1, h2 { font-weight: 600; letter-spacing: -.025em; line-height: 1.25; }
h1 { font-size: clamp(2rem,4vw,3.5rem); }
h2 { font-size: 1.3rem; }
header p { font-size: var(--step-body); color: var(--muted); margin-top: 12px; }
.workspace { display: grid; grid-template-columns: 1.08fr 1fr; gap: clamp(36px,6vw,84px); margin-block: 40px 50px; }
.workspace > section { min-width: 0; }
.choices, .examples, .modes, form, .actions, .row { display: flex; align-items: center; gap: 10px; }
.choices { margin-top: 17px; flex-wrap: wrap; }
button { cursor: pointer; }
.choices button { display: inline-flex; align-items: center; justify-content: center; gap: 7px; border: 1px solid var(--control); border-radius: var(--radius); padding: 8px 19px; font-weight: 500; min-height: 42px; }
.choices button:hover { border-color: var(--ink); }
.choices button[aria-pressed=true] { background: var(--ink); border-color: var(--ink); color: var(--bg); }
.modes { margin-top: 22px; gap: 28px; border-bottom: 1px solid var(--rule); }
.modes button { padding: 8px 0; color: var(--muted); border-bottom: 2px solid transparent; }
.modes button[aria-pressed=true] { color: var(--ink); font-weight: 600; border-color: currentColor; }
.note, .actions span, small, .coverage p, details { color: var(--muted); font-size: var(--step-small); line-height: 1.55; }
.note, .guide, details { margin-top: 12px; }
.prompt { margin-top: 18px; background: var(--surface); padding: 23px 24px; border-radius: var(--box); }
.prompt p { white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.65; user-select: text; }
.actions { margin-bottom: 17px; gap: 15px; flex-wrap: wrap; }
.actions button { gap: 8px; }
.guide { display: inline-block; font-size: .95rem; }
form { padding: 4px 4px 4px 16px; margin-top: 17px; border: 1px solid var(--control); border-radius: var(--radius); }
form:focus-within { border-color: var(--ink); }
form input { min-width: 0; flex: 1; font-size: 1rem; outline: none; background: transparent; }
form .btn { height: 38px; padding: 0 22px; }
button:disabled { opacity: .55; cursor: default; }
.examples { flex-wrap: wrap; gap: 8px 20px; margin-top: 11px; font-size: .94rem; }
.examples button, .coverage a, .results button, .guide { text-decoration: underline; text-underline-offset: 4px; text-decoration-color: var(--control); }
.examples button:hover, a:hover { text-decoration-color: currentColor; }
.tabs { gap: 6px; margin: 24px 0 0; }
.tabs button { flex: auto; font-size: .94rem; padding: 6px 10px; min-height: 38px; }
.tabs span { font-variant-numeric: tabular-nums; }
.tabs button[aria-pressed=true] span { color: var(--accent); }
:global(.dark) .tabs button[aria-pressed=true] span { color: inherit; }
.results > p:not(.note) { margin-block: 26px; }
article { display: grid; gap: 5px; padding: 17px 0; border-bottom: 1px solid var(--rule); }
article a { font-size: 1.04rem; font-weight: 500; line-height: 1.5; overflow-wrap: anywhere; }
article a:hover, summary:hover { text-decoration: underline; text-underline-offset: 4px; }
article svg { display: inline; vertical-align: middle; }
summary { cursor: pointer; }
pre { background: var(--surface); margin-top: 8px; padding: 14px; border-radius: 10px; white-space: pre-wrap; overflow-wrap: anywhere; overflow: auto; max-height: 310px; font-size: 13px; color: var(--ink); }
.coverage { border-top: 1px solid var(--rule); padding-top: 28px; }
.row { justify-content: space-between; flex-wrap: wrap; }
.row a { font-size: .94rem; }
.collections { display: grid; grid-template-columns: repeat(4,1fr); gap: 24px; margin-top: 22px; }
.collections strong { display: block; margin: 4px 0; font-size: 2rem; line-height: 1.32; font-weight: 500; }
@media (max-width: 900px) {
  .workspace { grid-template-columns: 1fr; margin-top: 28px; }
  .collections { grid-template-columns: 1fr 1fr; }
  .agent-access { max-width: 730px; }
}
@media (max-width: 540px) {
  .choices { gap: 5px; }
  .choices button { padding: 6px 10px; font-size: .88rem; gap: 4px; }
  .prompt { padding: 16px; }
  .prompt p { font-size: .94rem; }
  .actions { gap: 8px; }
  .tabs button { padding: 6px; }
  .collections { gap: 19px; }
}
</style>
