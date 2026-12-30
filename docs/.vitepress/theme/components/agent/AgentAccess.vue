<script setup>
import { computed, nextTick, onMounted, ref, shallowRef, watch } from 'vue'
import { withBase } from 'vitepress'
import { useI18n } from '../../i18n/index.js'
import { data as initial } from '../../agent.data.js'
import { argsFor, browserSearch, clients, instructions, otherPages, repo, HOSTED } from './access.mjs'
import { recordDate } from './research.mjs'
import AgentConnect from './AgentConnect.vue'
import AgentShowcase from './AgentShowcase.vue'
import { signedIn, requireLogin } from '../../auth.js'
import { AUTH, authKey } from './signin.mjs'
import { mcpSoon } from '../auth/skillsSoon.mjs'
import { Check, Copy, Search } from 'lucide-vue-next'
import { track } from '../../analytics.js'

const { t: plain, code, fmt, link, pick } = useI18n()
// While the new MCP service is held back (mcpSoon), everything below the showcase is the service
// online today, as on main: nothing waits for a site sign-in, the four collections it searches,
// and the texts as they were before the other collections were added (agent.now.*).
const NOW = new Set(['agent.hint', 'agent.question', 'agent.verify'])
const t = (key, vars) => plain(mcpSoon && NOW.has(key) ? key.replace('agent.', 'agent.now.') : key, vars)
const open = computed(() => mcpSoon || signedIn.value)
// What "what we record" says: with accounts only once the endpoint asks for sign-in, and not while it is held back.
const recordKey = key => t(AUTH.required && !mcpSoon ? authKey(key) : key)
const collections = ['reports', 'news', 'papers', 'meetings']
const pages = { reports: '/library/', news: '/news/', papers: '/arxiv/papers', meetings: '/library/conferences' }
// The other collections the MCP server searches (the page's own trial covers the four above).
const more = Object.keys(otherPages).filter(name => initial.counts?.[name])
const client = ref(clients[0]), setup = ref(false), local = ref(false)
const catalog = ref('https://quant.hfthnu.com/data/v1/catalog.json')
const text = ref(null), full = ref(null), copied = ref(''), input = ref(initial.q), topic = ref(initial.q)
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
// Which folded section was opened (only when it opens, not when it closes).
const opened = section => event => { if (event.target.open) track('agent-section', { section }) }
// Copies the instructions. Where the clipboard is refused, the text is
// selected instead so the reader can copy it by hand.
async function copy(key, value, element) {
  try {
    await navigator.clipboard.writeText(value)
    if (key !== 'prompt' || value === prompt.value) copied.value = key
    track('agent-copy', { button: 'local', what: setup.value ? 'setup' : 'ask', client: client.value, result: 'copied' })
  } catch {
    track('agent-copy', { button: 'local', what: setup.value ? 'setup' : 'ask', client: client.value, result: 'manual' })
    if (key === 'prompt' && full.value) full.value.open = true
    await nextTick()
    const range = document.createRange()
    range.selectNodeContents(element)
    const selection = window.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
    copied.value = key + '-manual'
  }
}
// The search on this page: counted, never what was typed (the page promises that).
async function run(value, from = 'typed') {
  const q = value.trim()
  if (!q || busy.value) return
  track('agent-try', { from })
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
    <template v-if="HOSTED.live">
      <AgentShowcase :counts="initial.counts" :stats="initial.stats" />
      <AgentConnect />
    </template>
    <header v-else>
      <h1>{{ t('agent.title') }}</h1>
      <p>{{ t('agent.intro') }}</p>
      <button v-if="!open" class="btn btn-accent" @click="requireLogin('agent')">{{ pick('登录后接入','Sign in to connect') }}</button>
    </header>
    <component v-if="open" :is="HOSTED.live ? 'details' : 'section'" class="instructions" :class="{ fold: HOSTED.live }" aria-labelledby="client" @toggle="opened('local')($event)">
      <summary v-if="HOSTED.live">{{ t('agent.localTitle') }}</summary>
        <h2 id="client">{{ t('agent.clients') }}</h2>
        <div class="choices" role="group" aria-labelledby="client">
          <button v-for="name in clients" :key="name" :aria-pressed="name === client" @click="client = name; track('agent-local', { client: name })">{{ name }}</button>
        </div>
        <div class="modes" role="group" :aria-label="t('agent.action')">
          <button v-for="mode in ['ask', 'setup']" :key="mode" :aria-pressed="setup === (mode === 'setup')" @click="setup = mode === 'setup'; track('agent-local', { mode })">{{ t('agent.' + mode) }}</button>
        </div>
        <p class="note">{{ t(setup ? 'agent.setupNote' : 'agent.askNote') }}</p>
        <div class="actions">
          <button class="btn btn-accent" @click="copy('prompt', prompt, text)">
            <component :is="copied === 'prompt' ? Check : Copy" :size="17" aria-hidden="true" />
            {{ t(copied === 'prompt' ? 'agent.copied' : setup ? 'agent.copySetup' : 'agent.copyAsk') }}
          </button>
          <span role="status">{{ t(copied === 'prompt' ? 'agent.copiedHint' : copied === 'prompt-manual' ? 'agent.manual' : 'agent.paste', { client }) }}</span>
        </div>
        <details ref="full" class="raw">
          <summary>{{ t('agent.fullText') }}</summary>
          <p ref="text" class="prompt">{{ prompt }}</p>
        </details>
        <p v-if="local && !setup" class="note">{{ t('agent.preview') }}</p>
        <a v-if="setup" class="guide" :href="repo + '/tree/main/agent'" target="_blank" rel="noopener">{{ t('agent.guide') }}</a>
          </component>
    <details v-if="open" class="fold trial" @toggle="opened('trial')($event)">
      <summary>{{ t('agent.trial') }}</summary>
        <form role="search" @submit.prevent="run(input)">
          <Search :size="19" aria-hidden="true" />
          <input v-model="input" type="search" data-no-track maxlength="160" required :aria-label="t('agent.input')" :placeholder="t('agent.input')" />
          <button class="btn btn-ink" :disabled="busy || !input.trim()">{{ t(busy ? 'agent.trying' : 'agent.search') }}</button>
        </form>
        <div class="examples">
          <button v-for="q in t('agent.suggested').split('|')" :key="q" :disabled="busy" @click="run(q, 'example')">{{ q }}</button>
        </div>
        <p class="note">{{ t('agent.hint') }}</p>
        <div class="choices tabs" role="group" :aria-label="t('agent.results')">
          <button v-for="name in collections" :key="name" :aria-pressed="selected === name" @click="selected = name; track('agent-tab', { dataset: name })">
            {{ t('agent.' + name) }} <span>{{ fmt.number(groups[name]?.total ?? '—') }}</span>
          </button>
        </div>
        <div class="results" aria-live="polite" :aria-busy="busy">
          <p v-if="busy" role="status">{{ t('agent.trying') }}</p>
          <p v-else-if="!active">{{ t(failed ? 'agent.allFailed' : 'agent.unavailable') }} <button @click="run(topic)">{{ t('agent.retry') }}</button></p>
          <p v-else-if="!active.total">{{ t('agent.none') }}</p>
          <template v-else>
            <article v-for="item in active.items" :key="item.id">
              <small>{{ [item.broker || item.provider || item.name || item.venue?.name || item.sources?.join(' / '), selected === 'meetings' && t('agent.scheduled'), recordDate(selected, item) || t('agent.notDated'), item.has_code && t('agent.withCode')].filter(Boolean).join('　') }}</small>
              <a :href="safeLink(item.url)" target="_blank" rel="noopener noreferrer" @click="track('agent-result', { dataset: selected })">{{ title(item) }}</a>
            </article>
            <p v-if="active.next_offset !== null" class="note">{{ t('agent.showing', { shown: active.items.length, count: fmt.number(active.total) }) }}</p>
          </template>
        </div>
        <details v-if="active && !busy" class="raw">
          <summary>{{ t('agent.json') }}</summary>
          <pre>{{ JSON.stringify({ tool: 'search_research', arguments: argsFor(topic), dataset: selected, ...active }, null, 2) }}</pre>
        </details>
          </details>
    <details class="fold coverage" @toggle="opened('coverage')($event)">
      <summary>{{ t('agent.scope') }}</summary>
      
      <div class="collections">
        <div v-for="name in collections" :key="name">
          <a :href="link(pages[name])">{{ t('agent.' + name) }}</a>
          <strong>{{ fmt.number(initial.groups[name]?.count ?? '—') }}</strong>
          <p>{{ t('agent.' + name + 'Info') }}</p>
        </div>
      </div>
      <template v-if="more.length">
        <h3 class="more-title">{{ t('agent.moreTitle') }}</h3>
        <ul class="more">
          <li v-for="name in more" :key="name">
            <a :href="link(otherPages[name])">{{ t(`agent.ds.${name}`) }}</a>
            <span class="count">{{ fmt.number(initial.counts[name]) }}</span>
            <p>{{ t(`agent.ds.${name}Info`, { read: fmt.number(initial.stats.journalsRead) }) }}</p>
          </li>
        </ul>
      </template>
      <p class="note"><a :href="link('/arxiv/topic/')">{{ t('agent.topics') }}</a></p>
          <p v-if="open" class="note"><a :href="withBase('/data/v1/catalog.json')" target="_blank" rel="noopener">{{ t('agent.catalog') }}</a></p>
    </details>
    <details v-if="HOSTED.live && open" class="fold" @toggle="opened('api')($event)">
      <summary>{{ t('agent.hostedApi') }}</summary>
      <p class="note"><code>{{ HOSTED.example }}</code></p>
      <p class="note"><a :href="HOSTED.api" target="_blank" rel="noopener">{{ t('agent.hostedTools') }}</a>　<a :href="HOSTED.openapi" target="_blank" rel="noopener">OpenAPI</a></p>
    </details>
    <details id="record" class="fold record" @toggle="opened('record')($event)">
      <summary>{{ t('agent.recordTitle') }}</summary>
      <dl>
        <template v-if="HOSTED.live">
          <dt>{{ t('agent.recordHosted') }}</dt>
          <dd>
            <p>{{ recordKey('agent.recordKept') }}</p>
            <p>{{ recordKey('agent.recordNotKept') }}</p>
            <p>{{ t('agent.recordHow') }}</p>
            <p v-if="open">{{ t('agent.recordOff') }}<code>{{ HOSTED.quiet }}</code>{{ t('agent.recordOffRest') }}</p>
          </dd>
        </template>
        <dt>{{ t('agent.recordPage') }}</dt><dd>{{ t('agent.recordPageWhat') }}</dd>
        <dt>{{ t('agent.recordLocal') }}</dt><dd>{{ t('agent.recordLocalWhat') }}</dd>
      </dl>
    </details>
  </div>
</template>

<style scoped>
.agent-access { max-width: 1160px; padding-block: clamp(28px,4vw,52px) 88px; }
h1, h2 { font-weight: 600; letter-spacing: -.025em; line-height: 1.25; }
h1 { font-size: clamp(2rem,4vw,3.5rem); }
h2 { font-size: 1.3rem; }
header p { font-size: var(--step-body); color: var(--muted); margin-top: 12px; }
.fold .note code, dd code { font-size: .92em; background: var(--surface); padding: 2px 6px; border-radius: 6px; overflow-wrap: anywhere; user-select: all; }
section.instructions { margin-top: 30px; padding-bottom: 30px; }
.asks + .fold, section.instructions + .fold { margin-top: 34px; }
.fold { border-top: 1px solid var(--rule); }
.fold:last-child { border-bottom: 1px solid var(--rule); }
.fold > summary { padding: 15px 0; font-size: 1.05rem; font-weight: 600; }
.fold[open] { padding-bottom: 26px; }
.choices, .examples, .modes, form, .actions, .row { display: flex; align-items: center; gap: 10px; }
.choices { margin-top: 17px; flex-wrap: wrap; }
button { cursor: pointer; }
.choices button { display: inline-flex; align-items: center; justify-content: center; gap: 7px; border: 1px solid var(--control); border-radius: var(--radius); padding: 8px 19px; font-weight: 500; min-height: 42px; }
.choices button:hover { border-color: var(--ink); }
.choices button[aria-pressed=true] { background: var(--ink); border-color: var(--ink); color: var(--bg); }
.modes { margin-top: 22px; gap: 28px; border-bottom: 1px solid var(--rule); }
.modes button { padding: 8px 0; color: var(--muted); border-bottom: 2px solid transparent; }
.modes button[aria-pressed=true] { color: var(--ink); font-weight: 600; border-color: currentColor; }
.note, .actions span, small, .coverage p, .raw { color: var(--muted); font-size: var(--step-small); line-height: 1.55; }
.note, .guide, .raw { margin-top: 12px; }
.prompt { margin-top: 10px; background: var(--surface); padding: 18px 20px; border-radius: 8px; color: var(--ink); white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.65; user-select: text; }
.record dl { margin: 0; }
.record dt { margin-top: 14px; font-weight: 600; }
.record dt:first-child { margin-top: 0; }
.record dd { margin: 4px 0 0; line-height: 1.65; overflow-wrap: anywhere; }
.record dd p + p { margin-top: 6px; }
.actions { margin-top: 18px; gap: 15px; flex-wrap: wrap; }
.actions button { gap: 8px; }
.guide { display: inline-block; font-size: .95rem; }
form { padding: 4px 4px 4px 16px; margin-top: 4px; border: 1px solid var(--control); border-radius: var(--radius); }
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
pre { background: var(--surface); margin-top: 8px; padding: 14px; border-radius: 8px; white-space: pre-wrap; overflow-wrap: anywhere; overflow: auto; max-height: 310px; font-size: 13px; color: var(--ink); }
.collections { display: grid; grid-template-columns: repeat(4,1fr); gap: 24px; margin-top: 6px; }
.collections strong { display: block; margin: 4px 0; font-size: 2rem; line-height: 1.32; font-weight: 500; }
.more-title { margin-top: 30px; font-size: 1rem; font-weight: 600; }
.more { list-style: none; margin: 8px 0 0; padding: 0; display: grid; grid-template-columns: 1fr 1fr; column-gap: 28px; }
.more li { display: grid; grid-template-columns: 1fr auto; align-items: baseline; gap: 2px 12px; padding: 12px 0; border-bottom: 1px solid var(--rule); }
.more a { font-weight: 500; }
.more .count { font-variant-numeric: tabular-nums; color: var(--muted); }
.more p { grid-column: 1 / -1; }
@media (max-width: 900px) {
  .collections { grid-template-columns: 1fr 1fr; }
}
@media (max-width: 640px) {
  .more { grid-template-columns: 1fr; }
}
@media (max-width: 540px) {
  .choices { gap: 5px; }
  .choices button { padding: 6px 10px; font-size: .88rem; gap: 4px; }
  .prompt { padding: 16px; font-size: .94rem; }
  .actions { gap: 8px; }
  .tabs button { padding: 6px; }
  .collections { gap: 19px; }
}
</style>
