<script setup>
import { computed, reactive } from 'vue'
import { auth, closeLogin, updateReader } from '../../auth.js'
import { useI18n } from '../../i18n/index.js'
import TopicGrid from '../TopicGrid.vue'
import PreferenceGroups from './PreferenceGroups.vue'
import { channels } from './preferences.mjs'
import { packs, selectedSkills } from '../../../../../agent/reader-skills.mjs'

const { t, isZh, pick } = useI18n()
const weekly = computed(() => auth.dialog?.section === 'weekly')
const skills = computed(() => auth.dialog?.section === 'skills')
const user = auth.user
const draft = reactive({
  role: user.role || 'other',
  org: user.org || '',
  subscribed: Boolean(user.subscribed),
  language: user.language || (isZh.value ? 'zh' : 'en'),
  topics: [...(user.topics || [])],
  feeds: [...(user.feeds || [])],
  skills: selectedSkills(user).map(s=>s.id),
})
const mailChanged = computed(() => draft.subscribed !== Boolean(user.subscribed))
const submitLabel = computed(() => {
  if (mailChanged.value) return draft.subscribed ? pick('确认订阅', 'Subscribe') : pick('确认退订', 'Unsubscribe')
  return weekly.value && !draft.subscribed ? pick('仅保存偏好', 'Save preferences') : t('auth.save')
})
function save() {
  if (!draft.org.trim()) {
    auth.dialog.section = 'profile'
    return
  }
  updateReader({ ...draft, org: draft.org.trim(), topics: [...draft.topics], feeds:[...draft.feeds], skills:[...draft.skills] })
  closeLogin()
}
</script>

<template>
  <div class="account-scrim" @click.self="closeLogin">
    <form class="account-main" :class="{ expanded: weekly || skills }"
      aria-labelledby="settings-heading" role="dialog" aria-modal="true" @submit.prevent="save">
      <header>
        <div>
          <h2 id="settings-heading">{{ t('auth.settings') }}</h2>
          <p>{{ user.email }}</p>
        </div>
        <button class="account-x" type="button" :aria-label="t('auth.close')" @click="closeLogin">×</button>
      </header>
      <nav :aria-label="t('auth.settings')">
        <button v-for="section in ['profile', 'weekly','skills']" :key="section" type="button"
          :aria-pressed="auth.dialog.section === section" @click="auth.dialog.section = section">
          {{ t('auth.' + section) }}
        </button>
      </nav>
      <div v-if="weekly" class="settings-body" key="weekly">
        <label class="opt">
          <input type="checkbox" v-model="draft.subscribed">
          <span>{{ t('auth.mailOn') }}</span>
          <small>{{ mailChanged ? pick('待确认','Pending') : t(user.subscribed ? 'auth.activeMail' : 'auth.inactiveMail') }}</small>
        </label>
        <div>
          <label class="language">{{ t('auth.language') }}
            <select v-model="draft.language"><option value="zh">中文</option><option value="en">English</option></select>
          </label>
          <p>{{ !draft.subscribed ? pick('可以先保存偏好，勾选上方订阅并确认后才会收到周报。','You can save your preferences first. Check the box above and confirm to receive the digest.') : pick('选择想在周报里多看的内容。留空则接收综合精选。','Pick the updates to prioritize. Leave blank for a balanced digest.') }}</p>
          <PreferenceGroups v-model="draft.feeds" :groups="channels" />
          <details class="matrix" :open="Boolean(user.topics?.length)">
            <summary>{{ pick('细选论文方向','Fine-tune papers') }} · {{ pick('金融领域 × 研究任务','Field × task') }} ({{ draft.topics.length }}/9)</summary>
            <TopicGrid v-model="draft.topics" />
          </details>
        </div>
      </div>
      <div v-else-if="skills" class="settings-body" key="skills">
        <p>{{ pick('按需选择一个或多个研究技能。保存后可在 Agent 接入页试用，随时可以调整。','Select research skills, then save to try them on the Agent page. You can change them at any time.') }}</p>
        <PreferenceGroups v-model="draft.skills" :groups="packs" />
      </div>
      <div v-else class="settings-body" key="profile">
        <p>{{ t('auth.accountHint') }}</p>
        <label>{{ t('auth.role') }}
          <select v-model="draft.role">
            <option v-for="k in ['student','faculty','industry','other']" :value="k" :key="k">{{ t('auth.' + k) }}</option>
          </select>
        </label>
        <label>{{ t('auth.affiliation') }}
          <input type="text" required maxlength="100" v-model="draft.org" autocomplete="off" :placeholder="t('auth.orgHint')">
        </label>
      </div>
      <footer>
        <small>{{ skills ? pick('本地预览 · 已选 ' + draft.skills.length + ' 项', 'Local preview · ' + draft.skills.length + ' selected') : t('auth.previewOnly') }}</small>
        <button type="submit" class="btn btn-accent" :disabled="!weekly && !skills && !draft.org.trim()">{{ submitLabel }}</button>
      </footer>
    </form>
  </div>
</template>

<style scoped>
.account-scrim {position:fixed;inset:0;z-index:1500;display:grid;place-items:center;background:#001c1a52;backdrop-filter:blur(3px);padding:16px}
.account-main {box-sizing:border-box;display:flex;flex-direction:column;background:var(--bg);color:var(--ink);width:min(465px,calc(100vw - 32px));max-height:calc(100dvh - 36px);min-width:0;box-shadow:0 15px 45px #0002;border-radius:16px;font-family:var(--font);--pad:28px}
.account-main.expanded {width:min(700px,calc(100vw - 32px))}
.account-main header,.account-main footer {display:flex;align-items:center;justify-content:space-between;gap:10px;flex:none;padding:20px var(--pad)}
.account-main header {padding-bottom:12px}
.account-x {align-self:start;flex:none;width:44px;height:44px;font-size:23px;margin:-8px -10px 0 0}
.account-main h2 {font-size:22px;font-weight:600;line-height:1.4;margin:0;padding:0;border:0}
.account-main p,.account-main small {color:var(--muted);font-size:13px;line-height:1.55;overflow-wrap:anywhere;margin:0}
.account-main nav {display:flex;flex:none;gap:22px;margin-inline:var(--pad);border-bottom:1px solid var(--rule)}
.account-main nav button {color:var(--muted);border-bottom:2px solid transparent;padding:10px 0;font-size:15px;min-height:44px}
.account-main nav button[aria-pressed=true] {border-color:var(--ink);color:var(--ink);font-weight:600}
.settings-body {overflow-y:auto;overscroll-behavior:contain;min-height:0;padding:20px var(--pad)}
.matrix {margin-top:24px;border-top:1px solid var(--rule)}
.matrix summary {cursor:pointer;font-size:14px;padding:16px 0;line-height:1.55;font-weight:550}
.account-main nav {gap:clamp(12px,3vw,22px);flex-wrap:wrap;row-gap:0}
.account-main label {display:block;margin-top:16px;font-size:14px}
.account-main .opt,.account-main .language {display:flex;align-items:center;gap:9px;margin:0 0 10px}
.opt small {margin-left:auto;text-align:right}
.opt input {appearance:auto;accent-color:var(--ink);width:18px;height:18px;flex:none}
.account-main input[type=text],.account-main select {width:100%;box-sizing:border-box;border:1px solid var(--control);background:var(--bg);color:var(--ink);padding:8px 12px;margin-top:6px;min-height:44px;font-size:16px;border-radius:7px;appearance:auto}
.account-main .language select {margin:0 0 0 auto;width:auto}
.account-main footer {padding-block:14px;border-top:1px solid var(--rule)}
.account-main footer button {flex:none}
@media(max-width:540px){
  .account-scrim {padding:0}
  .account-main,.account-main.expanded {--pad:18px;width:100vw;height:100dvh;max-height:100dvh;border-radius:0}
  .account-main header {padding-top:max(18px,env(safe-area-inset-top));padding-bottom:7px}
  .account-main footer {padding-bottom:max(16px,env(safe-area-inset-bottom));margin-top:auto}
  .account-main h2 {font-size:20px}
  .account-main small {font-size:12px}
}
@media(max-height:450px){
  .account-main {overflow-y:auto}
  .settings-body {overflow:visible}
  .account-main > * {flex:none}
}
</style>
