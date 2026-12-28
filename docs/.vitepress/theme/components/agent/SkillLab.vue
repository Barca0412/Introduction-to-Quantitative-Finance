<script setup>
import { computed, ref, watch } from 'vue'
import { ArrowUpRight, SlidersHorizontal, Copy, Check } from 'lucide-vue-next'
import { auth, openAccount, requireLogin, hasAccount as signedIn } from '../../auth.js'
import { selectedSkills } from '../../../../../agent/reader-skills.mjs'
import { useI18n } from '../../i18n/index.js'
import { copyText } from './access.mjs'

defineProps({ dashboard: Boolean })
const { pick, code, link } = useI18n()
const enabled = computed(()=>selectedSkills(auth.user))
const active=ref(''), result=ref(''), busy=ref(false), error=ref(false), copied=ref(''), snippet=ref(null)
let ticket=0
function reset() {
  ticket++
  active.value=result.value=copied.value=''
  busy.value=error.value=false
}
watch([enabled, code],reset)
function manage() {
  requireLogin('agent',()=>openAccount('skills'))
}
async function trySkill(id) {
  const close = id===active.value
  reset()
  if (!import.meta.env.DEV || close || !signedIn.value || !enabled.value.some(s=>s.id===id)) return
  const request=ticket
  active.value=id
  busy.value=true
  try {
    const {previewSkill}=await import('../../../../../agent/skill-preview.mjs')
    if (request!==ticket) return
    const text=await previewSkill({skills:enabled.value.map(s=>s.id),language:code.value},id)
    if (request===ticket) result.value=text
  } catch {
    if(request===ticket) error.value=true
  } finally {
    if(request===ticket) busy.value=false
  }
}
async function copy() {
  const request=ticket
  const state=await copyText(result.value,snippet.value)
  if(request===ticket) copied.value=state
}
</script>

<template>
  <section class="skill-lab" aria-labelledby="skill-lab-title">
    <div class="lab-head">
      <h2 id="skill-lab-title">{{ signedIn ? pick('我的研究技能','My research skills') : pick('让 Agent 按你的研究方法工作','Choose how your Agent works') }}</h2>
      <button v-if="signedIn" class="lab-manage" type="button" @click="manage"><SlidersHorizontal :size="16" aria-hidden="true"/>{{ pick('管理技能','Edit skills') }}</button>
    </div>
    <template v-if="signedIn">
      <p class="lab-note">{{ enabled.length ? pick('点选技能，试用本地 MCP 研究指令。','Choose a skill to retrieve its instructions over local MCP.') : pick('还没启用技能。可以按研究方向选，也可以逐项添加。','Select a research area or choose individual skills to get started.') }}</p>
      <div v-if="enabled.length" class="skill-list">
        <button v-for="s in enabled" :key="s.id" :data-skill="s.id" :aria-expanded="active===s.id" @click="trySkill(s.id)">{{ s[code] }}</button>
      </div>
      <div v-if="active" class="lab-example" role="status">
        <p v-if="busy">{{ pick('正在读取技能…','Loading skill…') }}</p>
        <p v-else-if="error">{{ pick('暂时无法读取技能，请重新选择。','Skill unavailable. Select it again to retry.') }}</p>
        <template v-else-if="result">
          <p ref="snippet">{{ result }}</p>
          <button type="button" @click="copy"><component :is="copied==='copied'?Check:Copy" :size="15" aria-hidden="true"/>{{ copied==='copied' ? pick('已复制','Copied') : copied ? pick('已选中，请手动复制','Selected, copy manually') : pick('复制研究指令','Copy instructions') }}</button>
        </template>
      </div>
      <a v-if="dashboard" :href="link('/agent/')">{{ pick('接入我的 AI 工具','Connect my AI tool') }} <ArrowUpRight :size="16" aria-hidden="true" /></a>
    </template>
    <template v-else>
      <p class="lab-note">{{ pick('做实证研究时，让它梳理因果识别和变量构建。做量化投研时，让它检查因子检验中的前视偏差和交易成本。','Choose causal inference and variable construction for empirical work, or check factor studies for look-ahead bias and trading costs.') }}</p>
      <button type="button" class="btn btn-accent" @click="manage">{{ pick('登录并选择技能','Sign in to choose skills') }}</button>
    </template>
  </section>
</template>

<style scoped>
.skill-lab { margin:32px 0; padding-block:26px; border-block:1px solid var(--rule); color:var(--ink); }
.lab-head,.skill-list { display:flex; align-items:center; flex-wrap:wrap; gap:8px; }
.lab-head { justify-content:space-between; }
.lab-head h2 { font-size:21px; font-weight:600; line-height:1.45; margin:0; }
.lab-note { line-height:1.7; font-size:15px; margin:8px 0 0; color:var(--muted); }
.skill-lab :is(button,a) { display:inline-flex; align-items:center; gap:7px; font-size:14px; line-height:1.45; min-height:38px; }
.lab-manage:hover,.skill-lab a:hover,.lab-example button:hover { text-decoration:underline; text-underline-offset:4px; }
.skill-list,.skill-lab .btn,.skill-lab a { margin-top:16px; }
.skill-list button { border:1px solid var(--control); border-radius:7px; padding:7px 13px; }
.skill-list button:hover { border-color:var(--ink); }
.skill-list button[aria-expanded=true] { background:var(--ink); border-color:var(--ink); color:var(--bg); }
.lab-example { background:var(--surface); margin-top:16px; padding:16px 20px; border-radius:10px; font-size:15px; line-height:1.75; }
.lab-example button { font-weight:550; margin-block:6px -6px; }
.skill-lab a { font-weight:550; }
</style>
