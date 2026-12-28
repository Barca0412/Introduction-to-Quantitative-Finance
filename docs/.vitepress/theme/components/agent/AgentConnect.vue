<script setup>
// The connecting part of the agent page once the online MCP server is live: one card per AI
// tool with its own way in, and questions to ask afterwards. What connecting gives you and
// how much there is to reach come before it, in AgentShowcase.vue.
// While the new MCP service is held back (mcpSoon), this part is the service online today, as
// on main: no sign-in to the site, the steps without OAuth, and the questions it can answer.
import { computed, nextTick, ref, watch } from 'vue'
import { requireLogin, signedIn } from '../../auth.js'
import { withBase } from 'vitepress'
import { useI18n } from '../../i18n/index.js'
import { connectors, copyText, HOSTED } from './access.mjs'
import { AUTH, authKey } from './signin.mjs'
import { mcpSoon } from '../auth/skillsSoon.mjs'
import { Check, Copy } from 'lucide-vue-next'
import { track } from '../../analytics.js'

const { t: plain, pick } = useI18n()
// Texts that change once the endpoint asks everybody to sign in (signin.mjs, AUTH.required).
const SIGNED = new Set(['agent.eyebrow', 'agent.clientMessage', 'agent.chatMessage', 'agent.hostedOtherHow',
  ...connectors.flatMap(c => ['agent.steps.' + c.id, 'agent.client.' + c.id])])
const t = (key, vars) => {
  if (mcpSoon || !AUTH.required || !SIGNED.has(key)) return plain(key, vars)
  const signed = plain(authKey(key), vars)
  return signed === authKey(key) ? plain(key, vars) : signed
}
const picked = ref(null), way = ref('client'), copied = ref(''), panel = ref(null), snippet = ref(null), address = ref(null)
const tool = computed(() => connectors.find(c => c.id === picked.value))
const viaApp = computed(() => tool.value?.how === 'either' && way.value === 'client')

// The texts with sign-in (agent.auth.*) belong to the new service; the ones without, to today's.
const ns = mcpSoon ? 'agent.' : 'agent.auth.'
const open = computed(() => mcpSoon || signedIn.value)
const text = c => viaApp.value ? t(ns + 'clientMessage', { mcp: HOSTED.mcp }) : c.copy === 'chat' ? t(ns + 'chatMessage', { mcp: HOSTED.mcp }) : c.copy
const isMessage = c => viaApp.value || c.copy === 'chat'
const copyLabel = c => isMessage(c) ? 'agent.copyMessage' : c.how === 'link' || c.how === 'settings' ? 'agent.copyAddress' : 'agent.copyCommand'
const steps = c => t(viaApp.value ? `${ns}client.${c.id}` : `${ns}steps.${c.id}`).split('|')
// The picked card's wash: the tool's first colour as one flat tint (no gradients on this
// site), mixed into the card by at most 26 per cent (less in dark mode, see --p).
const brand = c => ({ '--light': Math.min(c.wash, 26) + '%', '--wash': `color-mix(in srgb, ${c.brand[0]} var(--p), var(--surface))` })

function choose(id) {
  if (mcpSoon) showTool(id)
  else requireLogin('agent', () => showTool(id))
}
const ask = (i, q) => { if (mcpSoon) copy('ask' + i, q, null, 'question'); else requireLogin('agent', () => copy('ask' + i, q, null, 'question')) }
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
  <section class="tools" aria-labelledby="tools-title">
    <h2 id="tools-title">{{ mcpSoon ? t('agent.now.title') : pick('选择你使用的 AI 工具','Choose your AI tool') }}</h2>
    <p v-if="mcpSoon" class="note">{{ t('agent.now.note') }}</p>
    <p v-else class="note">{{ signedIn ? pick('选择工具，按说明在客户端完成 OAuth 授权。请使用和本站相同的账号。','Choose a tool and authorize it via OAuth with the same account.') : pick('点击工具后先用邮箱登录，再查看接入步骤。','Sign in by email to view the connection steps for your tool.') }}</p>
    <div class="grid" role="group" aria-labelledby="tools-title">
      <button v-for="c in connectors" :key="c.id" :style="brand(c)" :aria-pressed="picked === c.id" aria-controls="connect-panel" @click="choose(c.id)">
        <img class="mark" :class="{ mono: c.mono }" :src="withBase(`/agent-logos/${c.id}.svg`)" alt="" width="30" height="30" />
        <strong>{{ c.name }}</strong>
        <small>{{ t(`agent.how.${c.how}`) }}</small>
      </button>
    </div>

    <div v-if="open && tool" id="connect-panel" ref="panel" class="panel" role="region" :aria-label="tool.name">
      <p v-if="!mcpSoon" class="guide-note">{{ pick('本地接入演示。授权步骤仅供预览，技能选择暂未同步到外部客户端。','Local preview. These steps illustrate authorization. Skill choices have not synced to external clients.') }}</p>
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

    <div v-if="open" class="panel other">
      <h3>{{ t('agent.otherTitle') }}</h3>
      <p>{{ t(ns + 'hostedOtherHow') }}</p>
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

  <section class="asks" aria-labelledby="asks-title">
    <h2 id="asks-title">{{ t('agent.examplesTitle') }}</h2>
    <div class="questions">
      <button v-for="(q, i) in t(mcpSoon ? 'agent.now.examples' : 'agent.examples').split('|')" :key="q" @click="ask(i, q)">
        <span>{{ q }}</span>
        <component :is="copied === 'ask' + i ? Check : Copy" :size="15" aria-hidden="true" />
      </button>
    </div>
    <p class="note">{{ open ? t('agent.exampleHint') : pick('登录后可以复制示例问题。','Sign in to copy an example.') }}</p>
  </section>
</template>

<style scoped>
.guide-note { font-size:14px; line-height:1.6; color:var(--muted); margin-bottom:16px; }
.tools { margin-top:44px; padding-top:28px; border-top:1px solid var(--rule); scroll-margin-top:calc(var(--head-h,54px) + 12px); }
h2 { font-size: 1.3rem; font-weight: 600; letter-spacing: -.02em; }
.note { color: var(--muted); font-size: var(--step-small); line-height: 1.55; margin-top: 8px; }
button, .btn { cursor: pointer; }
.grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-top: 18px; }
.grid button { display: grid; justify-items: start; gap: 4px; text-align: left; background: var(--surface); border-radius: 8px; padding: 18px 18px 16px; transition: background .15s; }
.grid button { --p: var(--light); }
.grid button:hover { background: color-mix(in srgb, var(--ink) 5%, var(--surface)); }
/* Picked: a flat tint of the product's own colour. */
.grid button[aria-pressed=true] { background: var(--wash); }
.grid button[aria-pressed=true] small { color: inherit; opacity: .75; }
/* Dark mode: less of the colour, and the two black marks turned white. (Written whole:
   Vue compiles :global(.dark) followed by more selectors down to .dark alone.) */
:global(.dark .tools .grid button) { --p: 28%; }
:global(.dark .tools .grid .mark.mono) { filter: invert(1); }
.mark { width: 30px; height: 30px; margin-bottom: 10px; border-radius: 7px; }
.grid strong { overflow-wrap:anywhere; font-size: 1.05rem; font-weight: 600; line-height: 1.3; }
.grid small { font-size: var(--step-small); color: var(--muted); }
.panel { margin-top: 12px; background: var(--surface); border-radius: 8px; padding: 24px 26px; scroll-margin-bottom: 24px; }
.ways { display: inline-flex; gap: 4px; padding: 4px; margin-bottom: 20px; background: var(--bg); border-radius: var(--radius); }
.ways button { padding: 7px 18px; border-radius: var(--radius); font-weight: 500; color: var(--muted); }
.ways button[aria-pressed=true] { background: var(--ink); color: var(--bg); }
ol { counter-reset: step; display: grid; gap: 12px; list-style: none; margin: 0; padding: 0; }
li { counter-increment: step; display: grid; grid-template-columns: 26px 1fr; gap: 12px; line-height: 1.6; }
li::before { content: counter(step); display: grid; place-items: center; width: 26px; height: 26px; border-radius: 50%; background: var(--accent); color: var(--accent-ink); font-size: .85rem; font-weight: 600; }
.actions { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 20px; }
.actions.linkFirst { flex-direction: column; align-items: flex-start; }
.snippet { display: flex; align-items: center; gap: 10px; flex: 1 1 380px; min-width: 0; background: var(--bg); border-radius: 8px; padding: 6px 6px 6px 16px; }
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
  #connect-panel { scroll-margin-top:calc(var(--head-h,54px) + 12px); scroll-margin-bottom:calc(70px + env(safe-area-inset-bottom)); }
  #connect-panel button { scroll-margin-block:80px; }
  .grid { grid-template-columns: repeat(2, minmax(0,1fr)); gap: 10px; }
  .grid button { padding: 15px 14px 13px; }
  .panel { padding: 20px 18px; }
}
@media (max-width: 540px) {
  .snippet { flex-wrap: wrap; padding: 10px 12px; }
  .snippet .btn { width: 100%; justify-content: center; }
  .actions .btn { justify-content: center; }
  .actions:not(.linkFirst) > a { width: 100%; }
  .questions button { width: 100%; justify-content: space-between; border-radius: 8px; }
}
</style>
