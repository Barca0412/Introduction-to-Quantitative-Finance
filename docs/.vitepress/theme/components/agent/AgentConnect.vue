<script setup>
// The top of the agent page once the online MCP server is live: what connecting gives
// you and how much there is to reach, one card per AI tool with its own way in, and
// questions to ask afterwards.
import { computed, nextTick, ref, watch } from 'vue'
import { requireLogin, signedIn } from '../../auth.js'
import SkillLab from './SkillLab.vue'
import { withBase } from 'vitepress'
import { useI18n } from '../../i18n/index.js'
import { connectors, copyText, HOSTED } from './access.mjs'
import { AUTH, authKey } from './signin.mjs'
import { Check, Copy } from 'lucide-vue-next'
import { track } from '../../analytics.js'

const props = defineProps({ stats: { type: Object, required: true } })
const { t: plain, fmt, isZh, pick } = useI18n()
// Texts that change once the endpoint asks everybody to sign in (signin.mjs, AUTH.required).
const SIGNED = new Set(['agent.eyebrow', 'agent.clientMessage', 'agent.chatMessage', 'agent.hostedOtherHow',
  ...connectors.flatMap(c => ['agent.steps.' + c.id, 'agent.client.' + c.id])])
const t = (key, vars) => {
  if (!AUTH.required || !SIGNED.has(key)) return plain(key, vars)
  const signed = plain(authKey(key), vars)
  return signed === authKey(key) ? plain(key, vars) : signed
}
const picked = ref(null), way = ref('client'), copied = ref(''), panel = ref(null), snippet = ref(null), address = ref(null)
const tool = computed(() => connectors.find(c => c.id === picked.value))
const viaApp = computed(() => tool.value?.how === 'either' && way.value === 'client')

// Rounded down, so a name spelt two ways never makes a number bigger than it is.
const down = (n, step) => Math.floor(n / step) * step
const plus = (n, step) => n >= step ? fmt.number(down(n, step)) + '+' : fmt.number(n)
const wan = n => +(down(n, 1e3) / 1e4).toFixed(1) + ' 万'

const list = names => names.join(isZh.value ? '、' : ', ')
const cells = computed(() => {
  const s = props.stats
  return [
    { n: fmt.number(s.papers), label: 'papers', notes: [t('agent.stat.papersFrom', { scanned: isZh.value ? wan(s.scanned) : plus(s.scanned, 1e3) })] },
    { n: fmt.number(s.reports), label: 'reports', notes: [t('agent.stat.reportsFrom', { brokers: s.brokers })] },
    { n: plus(s.collected, 100), label: 'news', notes: [t('agent.stat.newsFrom', { sources: s.sources })] },
    { n: fmt.number(s.aiPapers + s.meetings), label: 'meetings', notes: [
      t('agent.stat.aiFrom', { names: list(s.aiVenues.filter(name=>!/ICAIF/i.test(name))), n: fmt.number(s.aiPapers) }),
      t('agent.stat.financeFrom', { names: list(s.financeVenues), n: fmt.number(s.meetings) }),
    ] },
    { n: isZh.value && s.researchers >= 1e4 ? wan(s.researchers) + '+' : plus(s.researchers, 1e3), label: 'people',
      notes: [t('agent.stat.peopleFrom', { places: isZh.value ? down(s.institutions, 100) + ' 多' : plus(s.institutions, 100) })] },
  ].filter(c => c.n !== '0')
})

const text = c => viaApp.value ? t('agent.auth.clientMessage', { mcp: HOSTED.mcp }) : c.copy === 'chat' ? t('agent.auth.chatMessage', { mcp: HOSTED.mcp }) : c.copy
const isMessage = c => viaApp.value || c.copy === 'chat'
const copyLabel = c => isMessage(c) ? 'agent.copyMessage' : c.how === 'link' || c.how === 'settings' ? 'agent.copyAddress' : 'agent.copyCommand'
const steps = c => t(viaApp.value ? `agent.auth.client.${c.id}` : `agent.auth.steps.${c.id}`).split('|')
// The picked card's wash: the tool's own colours, mixed into the card by c.wash per cent
// (less in dark mode, see --p), so its own gradient shows where it has one.
const brand = c => {
  const stops = (c.brand.length > 1 ? c.brand : [c.brand[0], c.brand[0]]).map(s => `color-mix(in srgb, ${s} var(--p), var(--surface))`)
  return { '--light': c.wash + '%', '--wash': `linear-gradient(200deg, ${stops.join(', ')})` }
}

function choose(id) {
  requireLogin('agent', () => showTool(id))
}
function start() {
  requireLogin('agent', () => document.getElementById('tools-title')?.scrollIntoView({block:'center'}))
}
watch(signedIn, logged => {
  if (!logged) { picked.value=null; copied.value=''; way.value='client' }
})
async function showTool(id) {
  picked.value = picked.value === id ? null : id
  if (picked.value) track('agent-pick', { tool: id })
  way.value = 'client'
  copied.value = ''
  await nextTick()
  panel.value?.scrollIntoView({
    block: matchMedia('(max-width: 760px)').matches ? 'start' : 'nearest',
    behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
  })
}
function switchWay(value) {
  way.value = value
  track('agent-way', { tool: picked.value, way: value })
  copied.value = ''
}
// Which copy button, what it copied (command, address, message, example question), and
// whether the clipboard took it or the reader had to copy by hand.
async function copy(key, value, element, what) {
  const result = await copyText(value, element)
  copied.value = result === 'copied' ? key : key + '-manual'
  track('agent-copy', { button: key, what, way: tool.value?.how === 'either' ? way.value : undefined, result })
}
</script>

<template>
  <header class="hero">
    <p class="eyebrow">{{ pick('Agent 接入 · MCP','Agent access · MCP') }}</p>
    <h1>{{ t('agent.connectTitle') }}</h1>
    <p class="lead">{{ pick('用 AI 查论文、对比卖方研报、追踪金融资讯，随时核对原文。','Find papers, compare sell-side research and follow financial news with links back to the sources.') }}</p>
    <button v-if="!signedIn" class="btn btn-accent start" type="button" @click="start">{{ pick('登录后接入','Sign in to connect') }}</button>
  </header>
  <section class="tools" aria-labelledby="tools-title">
    <h2 id="tools-title">{{ pick('选择你使用的 AI 工具','Choose your AI tool') }}</h2>
    <p class="note">{{ signedIn ? pick('选择工具，按说明在客户端完成 OAuth 授权。请使用和本站相同的账号。','Choose a tool and authorize it via OAuth with the same account.') : pick('点击工具后先用邮箱登录，再查看接入步骤。','Sign in by email to view the connection steps for your tool.') }}</p>
    <div class="grid" role="group" aria-labelledby="tools-title">
      <button v-for="c in connectors" :key="c.id" :style="brand(c)" :aria-pressed="picked === c.id" aria-controls="connect-panel" @click="choose(c.id)">
        <img class="mark" :class="{ mono: c.mono }" :src="withBase(`/agent-logos/${c.id}.svg`)" alt="" width="30" height="30" />
        <strong>{{ c.name }}</strong>
        <small>{{ t(`agent.how.${c.how}`) }}</small>
      </button>
    </div>

    <div v-if="signedIn && tool" id="connect-panel" ref="panel" class="panel" role="region" :aria-label="tool.name">
      <p class="guide-note">{{ pick('本地接入演示。授权步骤仅供预览，技能选择暂未同步到外部客户端。','Local preview. These steps illustrate authorization. Skill choices have not synced to external clients.') }}</p>
      <div v-if="tool.how === 'either'" class="ways" role="group" :aria-label="t('agent.wayLabel')">
        <button :aria-pressed="way === 'client'" @click="switchWay('client')">{{ t('agent.wayClient') }}</button>
        <button :aria-pressed="way === 'terminal'" @click="switchWay('terminal')">{{ t('agent.wayTerminal') }}</button>
      </div>
      <ol>
        <li v-for="step in steps(tool)" :key="step">{{ step }}</li>
      </ol>
      <div class="actions" :class="{ linkFirst: tool.how === 'link' }">
        <a v-if="tool.open" class="btn" :class="tool.how === 'link' ? 'btn-accent' : 'btn-line'" :href="tool.open" target="_blank" rel="noopener" @click="track('agent-open', { tool: tool.id })">
          {{ t(`agent.open.${tool.id}`) }}
        </a>
        <div class="snippet" :class="{ wide: isMessage(tool) }">
          <code ref="snippet">{{ text(tool) }}</code>
          <button class="btn" :class="tool.how === 'link' ? 'btn-line' : 'btn-accent'" @click="copy(tool.id, text(tool), snippet, isMessage(tool) ? 'message' : copyLabel(tool).slice(10).toLowerCase())">
            <component :is="copied === tool.id ? Check : Copy" :size="16" aria-hidden="true" />
            {{ t(copied === tool.id ? 'agent.copied' : copyLabel(tool)) }}
          </button>
        </div>
      </div>
      <p v-if="copied === tool.id + '-manual'" class="note" role="status">{{ t('agent.manual') }}</p>
      <p v-if="!isMessage(tool)" class="note">{{ t(tool.how === 'settings' ? 'agent.checkSettings' : 'agent.check') }}</p>
    </div>

    <div v-if="signedIn" class="panel other">
      <h3>{{ t('agent.otherTitle') }}</h3>
      <p>{{ t('agent.auth.hostedOtherHow') }}</p>
      <div class="snippet">
        <code ref="address">{{ HOSTED.mcp }}</code>
        <button class="btn btn-accent" @click="copy('address', HOSTED.mcp, address, 'address')">
          <component :is="copied === 'address' ? Check : Copy" :size="16" aria-hidden="true" />
          {{ t(copied === 'address' ? 'agent.copied' : 'agent.copyAddress') }}
        </button>
      </div>
      <p v-if="copied === 'address-manual'" class="note" role="status">{{ t('agent.manual') }}</p>
    </div>
  </section>

  <SkillLab />
  <details class="reach-details">
    <summary>{{ pick('可检索的研究资料','Explore data coverage') }}</summary>
  <dl class="reach">
    <div v-for="c in cells" :key="c.label">
      <dt>{{ t(`agent.stat.${c.label}`) }}</dt>
      <dd class="num">{{ c.n }}</dd>
      <dd v-for="note in c.notes" :key="note" class="from">{{ note }}</dd>
    </div>
  </dl>
  </details>
  <section class="asks" aria-labelledby="asks-title">
    <h2 id="asks-title">{{ t('agent.examplesTitle') }}</h2>
    <div class="questions">
      <button v-for="(q, i) in t('agent.examples').split('|')" :key="q" @click="requireLogin('agent', () => copy('ask' + i, q, null, 'question'))">
        <span>{{ q }}</span>
        <component :is="copied === 'ask' + i ? Check : Copy" :size="15" aria-hidden="true" />
      </button>
    </div>
    <p class="note">{{ signedIn ? t('agent.exampleHint') : pick('登录后可以复制示例问题。','Sign in to copy an example.') }}</p>
  </section>
</template>

<style scoped>
.start { margin-top:20px; }
.reach-details summary { cursor:pointer; font-size:17px; font-weight:550; min-height:40px; }
.reach-details .reach { margin-top:8px; }
.guide-note { font-size:14px; line-height:1.6; color:var(--muted); margin-bottom:16px; }
.eyebrow { display: inline-block; background: var(--accent); color: var(--accent-ink); border-radius: var(--radius); padding: 5px 14px; font-size: var(--step-small); font-weight: 600; letter-spacing: .02em; }
.hero h1 { margin-top: 18px; font-size:clamp(34px,4vw,48px); font-weight: 600; letter-spacing: -.03em; line-height: 1.12; }
.lead { margin-top: 16px; max-width: 36em; font-size:clamp(16px,1.65vw,19px); line-height: 1.55; color: var(--muted); }
/* The same yellow band as the home page's figures: three across, then two sharing the second row. */
.reach { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); row-gap: 22px; margin: 26px 0 0; padding: 22px 0; background: var(--accent); color: var(--accent-ink); border-radius: var(--box); }
.reach > div { grid-column: span 2; display: flex; flex-direction: column; gap: 3px; min-width: 0; padding-inline: clamp(16px, 2vw, 26px); border-inline-start: 1px solid rgba(13, 42, 28, .22); }
.reach > div:nth-child(n+4) { grid-column: span 3; }
.reach > div:first-child, .reach > div:nth-child(4) { border-inline-start: 0; }
.reach dd { margin: 0; }
.reach .num { order: -1; white-space: nowrap; font-size: clamp(1.6rem, 1.15rem + 1.2vw, 2.25rem); font-weight: 700; letter-spacing: -.02em; line-height: 1.1; }
.reach dt { font-weight: 600; font-size: .95rem; }
.reach .from { font-size: .8125rem; line-height: 1.45; opacity: .82; }
.tools { margin-top:32px; padding-top:26px; border-top:1px solid var(--rule); }
h2 { font-size: 1.3rem; font-weight: 600; letter-spacing: -.02em; }
.note { color: var(--muted); font-size: var(--step-small); line-height: 1.55; margin-top: 8px; }
button, .btn { cursor: pointer; }
.grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-top: 18px; }
.grid button { display: grid; justify-items: start; gap: 4px; text-align: left; background: var(--surface); border-radius: var(--box); padding: 18px 18px 16px; transition: background .15s; }
.grid button { --p: var(--light); }
.grid button:hover { background: color-mix(in srgb, var(--ink) 5%, var(--surface)); }
/* Picked: the product's own colours, its gradient where it has one. */
.grid button[aria-pressed=true] { background: var(--wash); }
.grid button[aria-pressed=true] small { color: inherit; opacity: .75; }
/* Dark mode: less of the colour, and the two black marks turned white. (Written whole:
   Vue compiles :global(.dark) followed by more selectors down to .dark alone.) */
:global(.dark .tools .grid button) { --p: 28%; }
:global(.dark .tools .grid .mark.mono) { filter: invert(1); }
.mark { width: 30px; height: 30px; margin-bottom: 10px; border-radius: 7px; }
.grid strong { overflow-wrap:anywhere; font-size: 1.05rem; font-weight: 600; line-height: 1.3; }
.grid small { font-size: var(--step-small); color: var(--muted); }
.panel { margin-top: 12px; background: var(--surface); border-radius: var(--box); padding: 24px 26px; scroll-margin-bottom: 24px; }
.ways { display: inline-flex; gap: 4px; padding: 4px; margin-bottom: 20px; background: var(--bg); border-radius: var(--radius); }
.ways button { padding: 7px 18px; border-radius: var(--radius); font-weight: 500; color: var(--muted); }
.ways button[aria-pressed=true] { background: var(--ink); color: var(--bg); }
ol { counter-reset: step; display: grid; gap: 12px; list-style: none; margin: 0; padding: 0; }
li { counter-increment: step; display: grid; grid-template-columns: 26px 1fr; gap: 12px; line-height: 1.6; }
li::before { content: counter(step); display: grid; place-items: center; width: 26px; height: 26px; border-radius: 50%; background: var(--accent); color: var(--accent-ink); font-size: .85rem; font-weight: 600; }
.actions { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 20px; }
.actions.linkFirst { flex-direction: column; align-items: flex-start; }
.snippet { display: flex; align-items: center; gap: 10px; flex: 1 1 380px; min-width: 0; background: var(--bg); border-radius: 12px; padding: 6px 6px 6px 16px; }
.actions.linkFirst .snippet { flex: none; align-self: stretch; }
.snippet code { flex: 1; min-width: 0; font-size: .92rem; overflow-wrap: anywhere; user-select: all; line-height: 1.5; padding-block: 6px; }
.snippet.wide code { user-select: text; font-family: var(--font); font-size: .95rem; }
.btn { display: inline-flex; align-items: center; gap: 7px; white-space: nowrap; }
.btn-line { border: 1px solid var(--control); font-weight: 500; }
.snippet .btn { block-size: 42px; padding-inline: 20px; }
.btn-line:hover { border-color: var(--ink); }
.other { margin-top: 20px; }
.other h3 { font-size: 1.05rem; font-weight: 600; }
.other > p:not(.note) { margin: 6px 0 16px; color: var(--muted); line-height: 1.6; }
.asks { margin-top: clamp(34px, 5vw, 52px); }
.questions { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 16px; }
.questions button { display: inline-flex; align-items: center; gap: 10px; text-align: left; border: 1px solid var(--control); border-radius: var(--radius); padding: 10px 18px; line-height: 1.45; }
.questions button:hover { border-color: var(--ink); }
.questions svg { flex: none; color: var(--muted); }
@media (max-width: 760px) {
  .hero h1 { font-size:clamp(29px,8.7vw,40px); text-wrap:balance; }
  #connect-panel { scroll-margin-top:calc(var(--head-h,54px) + 12px); scroll-margin-bottom:calc(70px + env(safe-area-inset-bottom)); }
  #connect-panel button { scroll-margin-block:80px; }
  .grid { grid-template-columns: repeat(2, minmax(0,1fr)); gap: 10px; }
  .grid button { padding: 15px 14px 13px; }
  .panel { padding: 20px 18px; }
}
@media (max-width: 540px) {
  /* Two by two, with the conferences, the longest, on a row of their own at the end. */
  .reach { grid-template-columns: 1fr 1fr; grid-auto-flow: row dense; }
  .reach > div, .reach > div:nth-child(n+4) { grid-column: auto; }
  .reach > div:nth-child(4) { grid-column: 1 / -1; order: 1; }
  .reach > div:nth-child(3) { border-inline-start: 0; }
  .reach > div:nth-child(5) { border-inline-start: 1px solid rgba(13, 42, 28, .22); }
  .snippet { flex-wrap: wrap; padding: 10px 12px; }
  .snippet .btn { width: 100%; justify-content: center; }
  .actions .btn { justify-content: center; }
  .actions:not(.linkFirst) > a { width: 100%; }
  .questions button { width: 100%; justify-content: space-between; border-radius: var(--box); }
}
</style>
