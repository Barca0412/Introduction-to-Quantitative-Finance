<script setup>
// The top of the agent page: what it is, how much there is to reach, and what changes once
// the site is connected (the 12-29 test, what was read in full, what an AI can do, research
// skills, the vote on what comes next). The text is in showcase.mjs; the tools, the steps and
// the example questions follow in AgentConnect.vue.
// While the new MCP service is held back (mcpSoon), all of this is the version to come: a
// countdown follows the header, and nothing here asks the reader to sign in or choose skills.
import { computed, onMounted, ref } from 'vue'
import { useI18n } from '../../i18n/index.js'
import { hasAccount, openAccount, requireLogin, sendWish, signedIn } from '../../auth.js'
import { packs } from '../../../../../agent/reader-skills.mjs'
import { track } from '../../analytics.js'
import SkillLab from './SkillLab.vue'
import SkillsSoon from '../auth/SkillsSoon.vue'
import RequestEntry from '../auth/RequestEntry.vue'
import { mcpSoon } from '../auth/skillsSoon.mjs'
import { SHOWCASE, STRIP, TASK_ICONS, VOTE_IDS, VOTE_MAX, figures, fill } from './showcase.mjs'

const props = defineProps({ counts: { type: Object, default: () => ({}) }, stats: { type: Object, default: () => ({}) } })
const { code, fmt } = useI18n()
const c = computed(() => SHOWCASE[code.value] || SHOWCASE.en)
const n = computed(() => figures({ counts: props.counts, stats: props.stats }, fmt.number))

const toTools = () => document.getElementById('tools-title')?.scrollIntoView({ block: 'center' })
const start = () => requireLogin('agent', toTools)
const chooseSkills = () => requireLogin('agent', () => openAccount('skills'))

// The vote: which options were picked is counted (analytics event agent-vote, ids only);
// nothing typed is sent. The choice is remembered in this browser so the thanks stays.
const KEY = 'iqf:agent-vote'
const picks = ref([]), voted = ref(false)
const full = computed(() => picks.value.length >= VOTE_MAX)
const names = computed(() => picks.value.map(id => c.value.vote.options[id][0]).join(c.value.vote.sep))
onMounted(() => {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || 'null')
    const kept = Array.isArray(saved) ? saved.filter(id => VOTE_IDS.includes(id)).slice(0, VOTE_MAX) : []
    if (kept.length) { picks.value = kept; voted.value = true }
  } catch { /* private mode */ }
})
function toggle(id) {
  if (picks.value.includes(id)) picks.value = picks.value.filter(x => x !== id)
  else if (!full.value) picks.value = [...picks.value, id]
}
function vote() {
  if (!picks.value.length) return
  track('agent-vote', { picks: [...picks.value].sort().join(','), signed: hasAccount.value ? 'yes' : 'no' })
  sendWish({ area: 'agent-vote', items: [...picks.value] })
  try { localStorage.setItem(KEY, JSON.stringify(picks.value)) } catch { /* private mode */ }
  voted.value = true
}
</script>

<template>
  <header class="hero">
    <div>
      <p class="lab">{{ c.hero.label }}</p>
      <h1>{{ c.hero.title }}</h1>
      <p class="lead">{{ c.hero.lead }}</p>
    </div>
    <div v-if="!mcpSoon" class="act">
      <template v-if="!signedIn">
        <button class="btn btn-accent" type="button" @click="start">{{ c.hero.signIn }}</button>
        <small>{{ c.hero.signInNote[0] }}<b>{{ c.hero.signInNote[1] }}</b></small>
      </template>
      <button v-else class="btn btn-accent" type="button" @click="toTools">{{ c.hero.choose }}</button>
    </div>
  </header>

  <SkillsSoon v-if="mcpSoon" class="soon-block" :title="c.soon.block" :text="c.soon.blockText" />
  <p v-if="mcpSoon" class="strip-label">{{ c.soon.stripLabel }}</p>
  <dl class="strip" :class="{ labelled: mcpSoon }">
    <div v-for="name in STRIP" :key="name"><dd>{{ n[name] }}</dd><dt>{{ c.strip[name] }}</dt></div>
  </dl>

  <section class="new" aria-labelledby="showcase-title">
    <h2 id="showcase-title">{{ mcpSoon ? c.soon.title : c.title }}</h2>
    <p class="sub">{{ mcpSoon ? c.soon.sub : c.sub }}</p>

    <div class="part">
      <h3><span class="n">{{ c.nums[0] }}</span>{{ c.test.title }}</h3>
      <p class="plead">{{ c.test.lead }}<template v-if="mcpSoon">{{ c.soon.testNote }}</template></p>
      <div class="big">
        <div v-for="b in c.test.big" :key="b.k" class="bc">
          <p class="k">{{ b.k }}</p>
          <p class="v">{{ b.from }}<span class="sl">→</span>{{ b.to }}</p>
          <p class="d">{{ b.d }}</p>
        </div>
        <div class="bc">
          <table>
            <thead><tr><th v-for="h in c.test.head" :key="h">{{ h }}</th></tr></thead>
            <tbody>
              <tr v-for="r in c.test.rows" :key="r.name">
                <td>{{ r.name }}<small>{{ r.model }}<br>{{ r.n }}</small></td><td>{{ r.time }}</td><td>{{ r.web }}</td>
              </tr>
            </tbody>
          </table>
          <p class="tnote">{{ c.test.tnote }}</p>
        </div>
      </div>
      <p class="how"><b>{{ c.test.howLabel }}</b>　{{ c.test.how }}</p>
      <div class="ex2">
        <p class="q"><span>{{ c.test.ex.tag }}</span>{{ c.test.ex.q }}</p>
        <div class="cols">
          <div class="col"><h4>{{ c.test.ex.webTitle }}</h4><p>{{ c.test.ex.web }}</p></div>
          <div class="col ours"><h4>{{ c.test.ex.oursTitle }}</h4><p>{{ c.test.ex.ours }}</p></div>
        </div>
        <p class="bottom">{{ c.test.ex.bottom }}</p>
      </div>
      <div class="why4">
        <div v-for="[k, v] in c.test.why" :key="k"><b>{{ k }}</b>{{ v }}</div>
      </div>
    </div>

    <div class="part">
      <h3><span class="n">{{ c.nums[1] }}</span>{{ c.deep.title }}</h3>
      <p class="plead">{{ c.deep.lead }}</p>
      <div class="deep">
        <div class="l">
          <div class="num">{{ n.studies }}<small v-if="c.deep.unit">{{ c.deep.unit }}</small></div>
          <div class="nm">{{ c.deep.name }}</div>
          <ul><li v-for="item in c.deep.items" :key="item">{{ item }}</li></ul>
        </div>
        <div class="r">
          <p class="src">{{ c.deep.src }}</p>
          <table>
            <tbody>
              <tr v-for="[k, v, p] in c.deep.rows" :key="k"><td class="k">{{ k }}</td><td>{{ v }}</td><td class="p">{{ p }}</td></tr>
            </tbody>
          </table>
          <p class="tot">{{ c.deep.tot }}</p>
        </div>
      </div>
      <div class="minis">
        <div v-for="m in c.deep.minis" :key="m.name" class="mini">
          <div class="num">{{ n[m.n] }}<small v-if="m.unit">{{ m.unit }}</small></div>
          <b>{{ m.name }}</b>
          <span>{{ fill(m.text, n) }}</span>
          <span v-if="m.eg" class="eg">{{ m.eg }}</span>
        </div>
      </div>
    </div>

    <div class="part">
      <h3><span class="n">{{ c.nums[2] }}</span>{{ c.tasks.title }}</h3>
      <div class="tasks">
        <div v-for="([k, v], i) in c.tasks.items" :key="k" class="task">
          <span class="ic"><svg viewBox="0 0 24 24" aria-hidden="true" v-html="TASK_ICONS[i]" /></span>
          <b>{{ k }}</b>
          <span>{{ v }}</span>
        </div>
      </div>
      <p class="ptsline"><b>{{ (mcpSoon ? c.soon : c.tasks).points[0] }}</b>{{ (mcpSoon ? c.soon : c.tasks).points[1] }}</p>
    </div>

    <div class="part">
      <h3><span class="n">{{ c.nums[3] }}</span>{{ c.skills.title }}</h3>
      <p class="plead">{{ c.skills.lead }}</p>
      <div class="layers">
        <div v-for="([lv, k, v], i) in c.skills.layers" :key="lv"><span class="lv">{{ lv }}</span><b>{{ k }}</b><span>{{ mcpSoon && !i ? c.soon.layer0 : v }}</span></div>
      </div>
      <p class="sublab">{{ c.skills.packs }}</p>
      <div class="skills">
        <div v-for="pack in packs" :key="pack.id" class="sk">
          <b>{{ pack[code] || pack.en }}</b>
          <ul><li v-for="s in pack.items" :key="s.id">{{ s[code] || s.en }}</li></ul>
        </div>
      </div>
      <template v-if="mcpSoon" />
      <div v-else-if="hasAccount" class="mine"><SkillLab /></div>
      <div v-else class="skfoot">
        <button class="btn btn-line" type="button" @click="chooseSkills">{{ c.skills.signIn }}</button>
        <span>{{ c.skills.foot }}</span>
      </div>
    </div>

    <div class="part">
      <h3><span class="n">{{ c.nums[4] }}</span>{{ c.vote.title }}</h3>
      <div class="vote">
        <h4>{{ c.vote.head }}</h4>
        <template v-if="!voted">
          <p class="why">{{ c.vote.why }}</p>
          <div class="opts" role="group" :aria-label="c.vote.head">
            <button v-for="id in VOTE_IDS" :key="id" type="button" class="opt" :aria-pressed="picks.includes(id)" :disabled="full && !picks.includes(id)" @click="toggle(id)">
              <i aria-hidden="true" />
              <span><b>{{ c.vote.options[id][0] }}</b><span>{{ c.vote.options[id][1] }}</span></span>
            </button>
          </div>
          <div class="vfoot">
            <button class="btn btn-accent" type="button" :disabled="!picks.length" @click="vote">{{ c.vote.submit }}</button>
            <span role="status">{{ full ? c.vote.full : c.vote.hint }}</span>
          </div>
        </template>
        <div v-else class="done" role="status">
          <p class="ok">{{ fill(c.vote.thanks, { picks: names }) }}</p>
          <button type="button" class="again" @click="voted = false">{{ c.vote.again }}</button>
        </div>
      </div>
      <RequestEntry />
    </div>
  </section>
</template>

<style scoped>
/* Boxes here are thin-lined with small corners (8px); grid lines are drawn with 1px gaps
   over the rule colour, so no box carries a coloured edge. */
.hero, .strip, .new { --tint: color-mix(in srgb, var(--surface) 45%, var(--bg)); --warm: color-mix(in srgb, var(--accent) 16%, var(--bg)); --warm-rule: color-mix(in srgb, var(--accent) 62%, var(--rule)); }
h1, h2, h3, h4, p, dl, dd, dt, ul { margin: 0; padding: 0; }
ul { list-style: none; }
button { cursor: pointer; font: inherit; color: inherit; }
/* `button { font: inherit; color: inherit }` above outranks the site's .btn rules, so their weight and the
   dark text on yellow are stated again here (in the dark theme the yellow button had light text). */
.btn { block-size: 40px; padding-inline: 20px; font-size: 14px; font-weight: 600; gap: 7px; }
.btn-accent { color: var(--accent-ink); }
.btn-line { border: 1px solid var(--control); font-weight: 600; background: none; }
.btn-line:hover { border-color: var(--ink); }
.btn:disabled { opacity: .45; cursor: default; }

.hero { display: flex; align-items: flex-end; justify-content: space-between; gap: 32px; }
.hero .lab { font-size: 13px; font-weight: 500; color: var(--muted); }
.hero h1 { margin-top: 4px; font-size: 36px; font-weight: 600; line-height: 1.3; letter-spacing: -.01em; }
.hero .lead { margin-top: 6px; font-size: 16px; color: var(--muted); line-height: 1.6; }
.act { display: flex; flex-direction: column; align-items: flex-end; gap: 6px; flex: none; }
.act small { font-size: 12.5px; color: var(--muted); }
.act small b { color: var(--ink); font-weight: 600; }

.soon-block { margin-top: 24px; }
.strip-label { margin-top: 22px; font-size: 13px; color: var(--muted); }
.strip.labelled { margin-top: 8px; }
.strip { display: grid; grid-template-columns: repeat(5, 1fr); gap: 1px; margin-top: 26px; border: 1px solid var(--rule); border-radius: 8px; background: var(--rule); overflow: hidden; }
.strip > div { display: flex; flex-direction: column; padding: 10px 16px; background: var(--tint); line-height: 1.35; min-width: 0; }
.strip dd { font-size: 19px; font-weight: 600; font-variant-numeric: tabular-nums; }
.strip dt { font-size: 12.5px; color: var(--muted); }

.new { margin-top: 40px; padding-top: 28px; border-top: 1px solid var(--rule); font-size: 15px; line-height: 1.7; }
.new > h2 { font-size: 24px; font-weight: 600; line-height: 1.35; }
.sub { margin-top: 4px; color: var(--muted); }
.part { margin-top: 34px; }
.part h3 { display: flex; align-items: baseline; gap: 12px; font-size: 19px; font-weight: 600; line-height: 1.4; }
.part h3 .n { color: var(--muted); flex: none; }
.plead { margin-top: 4px; font-size: 14px; color: var(--muted); }

.big { display: grid; grid-template-columns: .7fr .8fr 1.75fr; gap: 12px; margin-top: 14px; }
.bc { border: 1px solid var(--rule); border-radius: 8px; padding: 16px 20px; min-width: 0; }
.bc .k { font-size: 13.5px; color: var(--muted); line-height: 1.5; }
.bc .v { margin-top: 2px; font-size: 30px; font-weight: 600; line-height: 1.25; white-space: nowrap; }
.bc .sl { margin: 0 4px; color: var(--muted); font-weight: 400; }
.bc .d { margin-top: 6px; font-size: 14px; font-weight: 600; }
.bc table { width: 100%; border-collapse: collapse; font-size: 13.5px; }
.bc th { padding: 4px 0; font-size: 12px; font-weight: 500; color: var(--muted); text-align: left; }
.bc td { padding: 7px 10px 7px 0; border-top: 1px solid var(--rule); white-space: nowrap; vertical-align: top; }
.bc td:first-child { font-weight: 600; white-space: normal; }
.bc td small { display: block; font-size: 12px; font-weight: 400; color: var(--muted); white-space: nowrap; }
.tnote { margin-top: 8px; font-size: 12.5px; color: var(--muted); }
.how { margin-top: 10px; font-size: 13px; line-height: 1.75; color: var(--muted); }
.how b { color: var(--ink); font-weight: 600; }

.ex2 { margin-top: 14px; border: 1px solid var(--warm-rule); border-radius: 8px; overflow: hidden; }
.ex2 .q { padding: 12px 18px; background: var(--warm); font-size: 14.5px; }
.ex2 .q span, .ex2 .ours h4 { display: inline-block; background: var(--accent); color: var(--accent-ink); border-radius: 999px; padding: 0 10px; font-size: 12.5px; font-weight: 600; }
.ex2 .q span { margin-right: 10px; }
.cols { display: grid; grid-template-columns: 1fr 1fr; gap: 1px; background: var(--warm-rule); border-block: 1px solid var(--warm-rule); }
.col { padding: 14px 18px; font-size: 14px; background: var(--bg); }
.col.ours { background: color-mix(in srgb, var(--accent) 8%, var(--bg)); }
.col h4 { margin-bottom: 6px; font-size: 13px; font-weight: 600; color: var(--muted); }
.ex2 .bottom { padding: 10px 18px; font-size: 13.5px; font-weight: 500; }

.why4 { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-top: 12px; }
.why4 div { border: 1px solid var(--rule); border-radius: 8px; padding: 12px 16px; font-size: 13.5px; color: var(--muted); }
.why4 b { display: block; margin-bottom: 2px; font-size: 14.5px; font-weight: 600; color: var(--ink); }

.deep { display: grid; grid-template-columns: .9fr 1.6fr; margin-top: 14px; border: 1px solid var(--rule); border-radius: 8px; overflow: hidden; }
.deep .l { padding: 18px 20px; background: var(--tint); }
.num { font-weight: 600; font-variant-numeric: tabular-nums; }
.num small { font-weight: 500; color: var(--muted); }
.deep .l .num { font-size: 32px; line-height: 1.1; }
.deep .l .num small { margin-left: 3px; font-size: 14px; }
.deep .nm { margin-top: 4px; font-weight: 600; }
.deep .l ul { margin-top: 10px; font-size: 13.5px; }
.deep .l li { padding: 5px 0; border-top: 1px solid var(--rule); }
.deep .r { padding: 16px 20px; font-size: 13.5px; min-width: 0; }
.deep .src, .deep .tot { font-size: 13px; color: var(--muted); }
.deep .r table { width: 100%; margin-top: 8px; border-collapse: collapse; }
.deep .r td { padding: 8px 10px 8px 0; border-top: 1px solid var(--rule); vertical-align: top; }
.deep .r td.k { width: 96px; font-weight: 600; white-space: nowrap; }
.deep .r td.p { width: 58px; padding-right: 0; text-align: right; white-space: nowrap; color: var(--muted); }
.deep .tot { margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--rule); }

.minis { display: grid; grid-template-columns: repeat(5, 1fr); gap: 12px; margin-top: 12px; }
.mini { display: flex; flex-direction: column; border: 1px solid var(--rule); border-radius: 8px; padding: 14px 16px; font-size: 13.5px; color: var(--muted); min-width: 0; }
.mini .num { font-size: 22px; line-height: 1.2; color: var(--ink); }
.mini .num small { margin-left: 2px; font-size: 12.5px; }
.mini b { display: block; margin: 2px 0 4px; font-weight: 600; color: var(--ink); }
.mini .eg { margin-top: auto; font-size: 12.5px; }
.mini .eg::before { content: ''; display: block; margin: 10px 0 8px; border-top: 1px solid var(--rule); }

.tasks { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-top: 14px; }
.task { border: 1px solid var(--rule); border-radius: 8px; padding: 16px 18px; }
.ic { display: inline-flex; align-items: center; justify-content: center; width: 30px; height: 30px; border-radius: 7px; background: var(--accent); }
.ic svg { width: 16px; height: 16px; fill: none; stroke: var(--accent-ink); stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
.task b { display: block; margin-top: 10px; font-size: 15px; font-weight: 600; }
.task > span:last-child { display: block; margin-top: 4px; font-size: 13.5px; color: var(--muted); }
.ptsline { margin-top: 12px; font-size: 13.5px; color: var(--muted); }
.ptsline b { color: var(--ink); font-weight: 600; }

.layers { display: grid; grid-template-columns: 1fr 1.15fr 1.7fr; gap: 12px; margin-top: 14px; }
.layers div { border: 1px solid var(--rule); border-radius: 8px; padding: 14px 16px; font-size: 13.5px; color: var(--muted); }
.lv { display: inline-block; background: var(--accent); color: var(--accent-ink); border-radius: 999px; padding: 0 9px; font-size: 12px; font-weight: 600; }
.layers b { display: block; margin: 8px 0 2px; font-size: 15px; font-weight: 600; color: var(--ink); }
.sublab { margin-top: 16px; font-size: 13px; color: var(--muted); }
.skills { display: grid; grid-template-columns: repeat(5, 1fr); gap: 12px; margin-top: 8px; }
.sk { border: 1px solid var(--rule); border-radius: 8px; padding: 14px 16px; background: var(--tint); }
.sk b { display: block; font-size: 15px; font-weight: 600; }
.sk ul { margin-top: 8px; font-size: 13.5px; }
.sk li { padding: 5px 0; border-top: 1px solid var(--rule); }
.sk li:first-child { border-top: 0; }
.skfoot { display: flex; align-items: center; flex-wrap: wrap; gap: 14px; margin-top: 12px; font-size: 13.5px; color: var(--muted); }
.skfoot span { flex: 1 1 260px; }
.mine :deep(.skill-lab) { margin: 16px 0 0; padding-block: 18px 0; border-bottom: 0; }

.vote { margin-top: 12px; border: 1px solid var(--ink); border-radius: 8px; padding: 20px 22px; }
.vote h4 { font-size: 16px; font-weight: 600; }
.why { margin-top: 2px; font-size: 14px; color: var(--muted); }
.opts { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px 14px; margin-top: 14px; }
.opt { display: flex; align-items: flex-start; gap: 10px; border: 1px solid var(--rule); border-radius: 8px; padding: 10px 12px; font-size: 14px; text-align: left; line-height: 1.55; }
.opt:hover:not(:disabled) { border-color: var(--control); }
.opt i { flex: none; width: 16px; height: 16px; margin-top: 3px; border: 1.5px solid var(--control); border-radius: 4px; }
.opt[aria-pressed=true] { border-color: var(--ink); }
.opt[aria-pressed=true] i { background: var(--ink); border-color: var(--ink); }
.opt:disabled { opacity: .45; cursor: default; }
.opt b { display: block; font-weight: 600; }
.opt span span { display: block; font-size: 13px; color: var(--muted); }
.vfoot { display: flex; align-items: center; flex-wrap: wrap; gap: 14px; margin-top: 14px; font-size: 13px; color: var(--muted); }
.done { display: flex; align-items: baseline; flex-wrap: wrap; gap: 6px 16px; margin-top: 10px; }
.ok { font-weight: 600; }
.again { font-size: 14px; text-decoration: underline; text-underline-offset: 4px; text-decoration-color: var(--control); }
.again { color: var(--muted); }
.again:hover { text-decoration-color: currentColor; }

@media (max-width: 1000px) {
  .big { grid-template-columns: 1fr 1fr; }
  .big .bc:last-child { grid-column: span 2; }
  .why4, .minis, .tasks, .skills, .opts { grid-template-columns: 1fr 1fr; }
  .layers, .deep { grid-template-columns: 1fr; }
}
@media (max-width: 760px) {
  .hero { flex-direction: column; align-items: flex-start; gap: 14px; }
  .hero h1 { font-size: 27px; }
  .act { align-items: flex-start; }
  .strip { grid-template-columns: 1fr 1fr; }
  .new > h2 { font-size: 21px; }
  .part h3 { font-size: 17px; gap: 8px; }
  .big, .cols, .why4, .minis, .opts { grid-template-columns: 1fr; }
  .big .bc:last-child { grid-column: auto; }
  .bc .v { font-size: 26px; }
  .bc table { font-size: 12.5px; }
  .bc td { padding-right: 8px; white-space: normal; }
  .deep .r table, .deep .r tbody, .deep .r tr { display: block; }
  .deep .r tr { padding: 8px 0; border-top: 1px solid var(--rule); }
  .deep .r td { display: inline; padding: 0; border: 0; }
  .deep .r td.k { display: block; width: auto; }
  .deep .r td.p { display: inline-block; width: auto; margin-left: 6px; font-size: 12.5px; }
  .tasks { grid-template-columns: 1fr; gap: 8px; }
  .task { display: grid; grid-template-columns: 30px 1fr; column-gap: 12px; padding: 12px 14px; }
  .task .ic { grid-row: span 2; }
  .task b, .task > span:last-child { margin-top: 0; }
  .vote { padding: 16px; }
}
</style>
