<script setup>
// 读者提需求的表单（样稿 reports/account-purpose-onboarding-20261229/request.html，12-29）：三项输入，
// 下面直接列「我提过的需求」。全站只挂一个（主题 Layout），由 auth.requests 开关；入口是 RequestEntry.vue。
// 个人主页「意见与需求」放的是同一个组件的整页样子（inline）：不是浮层，多两类（网站问题、改进建议），记录是同一份。
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { auth, closeRequests, hasAccount, updateReader } from '../../auth.js'
import { useI18n } from '../../i18n/index.js'
import { skills as ALL_SKILLS, selectedSkills } from '../../../../../agent/reader-skills.mjs'
import { skillsSoon } from './skillsSoon.mjs'
import { KINDS, SITE_KINDS, STATUSES, TEXT_MAX, REF_MAX, SHOWN, requestDay, listRequests, createRequest, updateRequest, withdrawRequest } from './requests.mjs'

const { t, pick, code } = useI18n()
const props = defineProps({ inline: { type: Boolean, default: false } })
const open = computed(() => (props.inline || Boolean(auth.requests)) && hasAccount.value)
// 从开源与数据页点进来的（auth.js 的 openRequests('open')）：问的是数据、工具和代码，类别先选「一类数据」
const forOpen = computed(() => !props.inline && auth.requests === 'open')
// 浮层里只给和技能、数据有关的四类；整页多「网站问题」「改进建议」。历史记录里六类都认。
const kinds = computed(() => (props.inline ? [...SITE_KINDS, ...KINDS] : KINDS))
const box = ref(null), first = ref(null)
const text = ref(''), kind = ref(''), reference = ref('')
const list = ref([]), loaded = ref(false), all = ref(false), opened = ref('')
const busy = ref(false), note = ref(''), error = ref(''), blocked = ref('')
const editing = ref(''), withdrawing = ref('')

const shown = computed(() => (all.value ? list.value : list.value.slice(0, SHOWN)))
const kindName = (id) => { const row = [...SITE_KINDS, ...KINDS].find(([key]) => key === id); return row ? pick(row[1], row[2]) : '' }
const statusName = (id) => pick(...(STATUSES[id] || STATUSES.received))
const day = (iso) => requestDay(iso, code.value)
const safeUrl = (url) => (typeof url === 'string' && /^(?:\/(?!\/)|https:\/\/)/.test(url) ? url : '')
// 已上线的那条对应的技能里，读者还没开的；待上线期间不给启用
const toEnable = (r) => {
  if (skillsSoon) return []
  const on = new Set(selectedSkills(auth.user).map((s) => s.id))
  return ALL_SKILLS.filter((s) => (r.skill_ids || []).includes(s.id) && !on.has(s.id))
}
function enable(r) {
  const ids = [...new Set([...selectedSkills(auth.user).map((s) => s.id), ...toEnable(r).map((s) => s.id)])]
  updateReader({ skills: ids })
}

async function load() {
  loaded.value = false
  const answer = await listRequests()
  list.value = answer.ok ? answer.requests : []
  error.value = answer.ok ? '' : t('auth.' + answer.error)
  loaded.value = true
}
function reset() { text.value = ''; kind.value = ''; reference.value = ''; editing.value = '' }
async function submit() {
  const words = text.value.trim()
  if (!words || busy.value) { first.value?.focus(); return }
  busy.value = true; note.value = ''; error.value = ''
  const fields = { text: words, kind: kind.value || 'other', ref: reference.value.trim() }
  const changing = editing.value
  const answer = changing ? await updateRequest({ id: changing, ...fields }) : await createRequest(fields)
  busy.value = false
  if (!answer.ok) {
    if (answer.error === 'requestDaily' || answer.error === 'requestOpen') blocked.value = answer.error
    else error.value = t('auth.' + answer.error)
    if (answer.error === 'requestLocked') { reset(); load() }
    return
  }
  const request = answer.request
  list.value = [request, ...list.value.filter((r) => r.id !== request.id)].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
  opened.value = request.id
  note.value = answer.duplicate ? pick('这条你在一天内提过，已在下面。', 'You sent this within the last day; it is listed below.')
    : changing ? pick('已保存修改。', 'Changes saved.')
      : pick('已收到，谢谢。评估结果和上线进展会显示在下面。', 'Received, thank you. Our assessment and progress will appear below.')
  reset()
}
function edit(r) {
  editing.value = r.id; text.value = r.text; kind.value = r.kind; reference.value = r.ref || ''
  note.value = ''; error.value = ''; withdrawing.value = ''
  nextTick(() => { first.value?.focus(); if (props.inline) box.value?.scrollIntoView({ block: 'start', behavior: 'smooth' }); else document.querySelector('.rq-scrim')?.scrollTo?.({ top: 0, behavior: 'smooth' }) })
}
async function withdraw(r) {
  busy.value = true
  const answer = await withdrawRequest(r.id)
  busy.value = false
  withdrawing.value = ''
  if (!answer.ok) { error.value = t('auth.' + answer.error); load(); return }
  list.value = list.value.filter((x) => x.id !== r.id)
  if (editing.value === r.id) reset()
  if (blocked.value === 'requestOpen') blocked.value = ''
}

let oldOverflow, previous
function restore() { if (oldOverflow !== undefined) { document.body.style.overflow = oldOverflow; oldOverflow = undefined } }
watch(open, async (now) => {
  if (typeof document === 'undefined') return
  if (props.inline) { if (now) load(); return }   // 整页：不锁滚动、不抢焦点
  if (!now) { restore(); if (previous?.isConnected) previous.focus({ preventScroll: true }); return }
  previous = document.activeElement
  oldOverflow = document.body.style.overflow
  document.body.style.overflow = 'hidden'
  reset(); note.value = ''; error.value = ''; blocked.value = ''; all.value = false; opened.value = ''; withdrawing.value = ''
  if (forOpen.value) kind.value = 'data'
  load()
  await nextTick()
  first.value?.focus({ preventScroll: true })
}, { immediate: props.inline })
function onKey(event) {
  if (!open.value || props.inline) return
  if (event.key === 'Escape') { event.preventDefault(); closeRequests(); return }
  if (event.key !== 'Tab' || !box.value) return
  const els = [...box.value.querySelectorAll('a[href],button,input,select,textarea')].filter((el) => !el.disabled && el.getClientRects().length)
  if (!els.length) return
  const a = els[0], z = els.at(-1)
  if (!box.value.contains(document.activeElement) || (event.shiftKey && document.activeElement === a) || (!event.shiftKey && document.activeElement === z)) {
    event.preventDefault(); (event.shiftKey ? z : a).focus()
  }
}
onMounted(() => document.addEventListener('keydown', onKey))
onBeforeUnmount(() => { document.removeEventListener('keydown', onKey); restore() })
</script>

<template>
  <Teleport to="body" :disabled="inline">
    <Transition name="rq-fade">
      <div v-if="open" :class="inline ? 'rq-page' : 'rq-scrim'" @click.self="inline || closeRequests()">
        <div ref="box" class="rq-card" :class="{ flat: inline }" :role="inline ? undefined : 'dialog'" :aria-modal="inline ? undefined : 'true'" :aria-labelledby="inline ? undefined : 'rq-title'">
          <div v-if="!inline" class="rq-top">
            <h2 id="rq-title">{{ pick('告诉我们你需要什么', 'Tell Us What You Need') }}</h2>
            <button type="button" class="rq-x" :aria-label="t('auth.close')" @click="closeRequests">×</button>
          </div>
          <p v-if="forOpen" class="rq-intro">{{ pick('数据源、因子目录和研报复现代码正在陆续上线。你想先用上哪一块、缺哪类数据或工具，写在这里；评估结果和上线进展会显示在下面。', 'Data sources, the factor catalog and reproduction code are going live in stages. Tell us which you want first and what data or tools you are missing; our assessment and progress will appear below.') }}</p>
          <p v-else-if="!inline" class="rq-intro">{{ pick('技能库按读者需求持续更新。你提出问题，我们来找答案：背后是顶刊论文库、方法卡和全球知名学者的意见，每个答案都注明出处。', 'The skill library grows with readers’ requests. You bring the question and we find the answer, drawing on our library of top-journal papers, method notes and the views of leading scholars worldwide. Every answer cites its sources.') }}</p>

          <form novalidate @submit.prevent="submit">
            <label class="rq-f" for="rq-text">{{ inline ? pick('你想告诉我们什么', 'What would you like to tell us') : forOpen ? pick('你需要什么数据、工具或代码', 'What data, tool or code do you need') : pick('想让 Agent 帮你做什么', 'What should your Agent do for you') }}<em>{{ pick('一句话就行', 'One sentence is enough') }}</em></label>
            <textarea id="rq-text" ref="first" v-model="text" rows="3" :maxlength="TEXT_MAX" :placeholder="inline ? pick('例：论文页的 PDF 打不开；希望期刊列表能按年份筛选；需要港股分钟数据', 'e.g. The PDF on a paper page does not open; a year filter for the journal list; minute data for Hong Kong stocks') : forOpen ? pick('例：分钟级行情的免费数据源；某篇金工研报里因子的复现代码', 'e.g. A free source of minute-level quotes; reproduction code for the factors in a sell-side report') : pick('例：帮我做事件研究，A 股日度数据，要处理停牌和涨跌停', 'e.g. Run an event study on daily stock data, handling trading halts and price limits')"></textarea>
            <p class="rq-f" id="rq-kind">{{ pick('属于哪一类', 'What kind of request') }}</p>
            <div class="rq-kinds" role="radiogroup" aria-labelledby="rq-kind">
              <button v-for="[id, zh, en] in kinds" :key="id" type="button" role="radio" :aria-checked="kind === id" @click="kind = kind === id ? '' : id">{{ pick(zh, en) }}</button>
            </div>
            <label class="rq-f" for="rq-ref">{{ pick('参考', 'References') }}<em>{{ pick('论文、网址或你现在的做法都可以', 'A paper, a link or how you do it now') }}</em></label>
            <textarea id="rq-ref" v-model="reference" rows="1" :maxlength="REF_MAX"></textarea>
            <div class="rq-act">
              <button type="submit" class="btn btn-accent" :disabled="busy || !text.trim() || (!editing && Boolean(blocked))">{{ editing ? pick('保存修改', 'Save changes') : pick('提交', 'Send') }}</button>
              <button v-if="editing" type="button" class="rq-lnk" @click="reset">{{ pick('取消修改', 'Cancel') }}</button>
              <span v-if="blocked && !editing" class="rq-wait" role="status">{{ blocked === 'requestDaily' ? pick('今天已经提了 5 条，明天还可以再提。已经提的会一条条看。', 'You have sent 5 today; you can send more tomorrow. Each one will be read.') : pick('有 10 条还在等待查看，其中一些有了结果后可以再提。', 'Ten of your requests are still waiting to be read; send more once some have an answer.') }}</span>
              <span v-else-if="error" class="rq-bad" role="alert">{{ error }}</span>
              <span v-else-if="note" class="rq-ok" role="status">{{ note }}</span>
            </div>
          </form>

          <section v-if="loaded && list.length" class="rq-hist">
            <div class="rq-hist-h"><h3>{{ inline ? pick('我提过的', 'What I have sent') : pick('我提过的需求', 'My Requests') }}</h3><span>{{ pick(list.length + ' 条', String(list.length)) }}</span></div>
            <div v-for="r in shown" :key="r.id" class="rq-item" :class="{ open: opened === r.id }">
              <button type="button" class="rq-row" :aria-expanded="opened === r.id" @click="opened = opened === r.id ? '' : r.id">
                <time :datetime="r.created_at">{{ day(r.created_at) }}</time>
                <span class="rq-t">{{ r.text }}</span>
                <span class="rq-st" :data-status="r.status">{{ statusName(r.status) }}</span>
              </button>
              <dl v-if="opened === r.id" class="rq-more">
                <template v-if="kindName(r.kind)"><dt>{{ pick('类别', 'Kind') }}</dt><dd>{{ kindName(r.kind) }}</dd></template>
                <template v-if="r.ref"><dt>{{ pick('参考', 'References') }}</dt><dd>{{ r.ref }}</dd></template>
                <template v-if="r.reply"><dt>{{ pick('我们的回复', 'Our reply') }}</dt><dd>{{ r.reply }}</dd></template>
                <template v-if="r.status === 'declined' && r.reason"><dt>{{ pick('原因', 'Reason') }}</dt><dd>{{ r.reason }}</dd></template>
                <div v-if="r.status === 'received'" class="rq-acts">
                  <template v-if="withdrawing === r.id">
                    <span>{{ pick('撤回后这条记录会删除。', 'Withdrawing deletes this request.') }}</span>
                    <button type="button" class="rq-lnk" :disabled="busy" @click="withdraw(r)">{{ pick('确定撤回', 'Withdraw') }}</button>
                    <button type="button" class="rq-lnk" @click="withdrawing = ''">{{ pick('不撤回', 'Keep it') }}</button>
                  </template>
                  <template v-else>
                    <button type="button" class="rq-lnk" @click="edit(r)">{{ pick('修改', 'Edit') }}</button>
                    <button type="button" class="rq-lnk" @click="withdrawing = r.id">{{ pick('撤回', 'Withdraw') }}</button>
                    <span>{{ pick('进入评估后就不能改了', 'Editing closes once review starts') }}</span>
                  </template>
                </div>
                <div v-else-if="r.status === 'live' && (toEnable(r).length || safeUrl(r.live_url))" class="rq-acts">
                  <button v-if="toEnable(r).length" type="button" class="btn btn-accent rq-on" @click="enable(r)">{{ pick('启用这个技能', 'Turn this skill on') }}</button>
                  <a v-if="safeUrl(r.live_url)" class="rq-lnk" :href="safeUrl(r.live_url)">{{ pick('看技能说明', 'Read about the skill') }}</a>
                </div>
              </dl>
            </div>
            <p v-if="list.length > SHOWN" class="rq-all"><button type="button" class="rq-lnk" @click="all = !all">{{ all ? pick('只看最近 ' + SHOWN + ' 条', 'Show the latest ' + SHOWN) : pick('全部 ' + list.length + ' 条', 'All ' + list.length) }}</button></p>
          </section>
          <p v-else-if="inline && loaded" class="rq-none">{{ pick('你还没有提交过。提交后，这里会列出每一条和它的处理进展。', 'Nothing sent yet. Each item and its progress will be listed here.') }}</p>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.rq-scrim { position:fixed; inset:0; z-index:1350; display:flex; padding:24px 16px; overflow:auto; overscroll-behavior:contain; background:var(--scrim); }
.rq-card { position:relative; box-sizing:border-box; width:min(620px,100%); margin:auto; padding:26px 28px 24px; border-radius:8px; background:var(--bg); color:var(--ink); font-family:var(--font); font-size:14px; line-height:1.6; box-shadow:0 20px 48px rgb(0 0 0 / .18); }
.rq-card * { box-sizing:border-box; }
/* 整页（个人主页「意见与需求」）：没有浮层的底、边和阴影，宽度跟着栏走 */
.rq-card.flat { width:min(720px,100%); margin:0; padding:0; border:0; border-radius:0; background:none; box-shadow:none; }
.rq-none { margin:24px 0 0; padding-top:14px; border-top:1px solid var(--rule); font-size:14px; color:var(--muted); }
.rq-top { display:flex; align-items:center; gap:12px; }
.rq-top h2 { margin:0; padding:0; border:0; font-size:20px; font-weight:600; line-height:1.4; }
.rq-x { margin:-6px -10px -6px auto; width:40px; height:40px; border-radius:50%; font-size:24px; line-height:1; font-weight:300; color:var(--muted); }
.rq-x:hover { background:var(--surface); color:var(--ink); }
.rq-intro { margin:6px 0 0; font-size:14px; line-height:1.7; color:var(--muted); }
.rq-f { display:block; margin:16px 0 0; font-size:13.5px; font-weight:600; }
.rq-f em { font-style:normal; font-weight:400; color:var(--muted); margin-left:8px; }
.rq-card textarea { display:block; width:100%; margin-top:6px; padding:9px 12px; border:1px solid var(--control); border-radius:6px; background:var(--bg); color:var(--ink); font:inherit; font-size:16px; line-height:1.6; resize:vertical; min-height:44px; }
.rq-card textarea::placeholder { color:var(--muted); opacity:.75; }
.rq-card textarea:focus-visible { outline:2px solid var(--focus); outline-offset:0; }
.rq-kinds { display:flex; flex-wrap:wrap; gap:8px; margin-top:6px; }
.rq-kinds button { min-height:34px; padding:5px 13px; border:1px solid var(--control); border-radius:999px; font-size:13.5px; line-height:1.5; color:var(--ink); }
.rq-kinds button:hover { border-color:var(--ink); }
.rq-kinds button[aria-checked=true] { background:var(--ink); border-color:var(--ink); color:var(--bg); }
.rq-act { display:flex; align-items:center; flex-wrap:wrap; gap:8px 14px; margin-top:18px; }
.rq-act .btn { block-size:38px; padding-inline:20px; font-size:14px; }
.rq-act .btn:disabled { opacity:.45; cursor:default; }
.rq-ok { color:#1d5b37; font-size:13.5px; flex:1 1 220px; }
.rq-bad { color:#ac3e25; font-size:13.5px; flex:1 1 220px; }
.rq-wait { color:var(--muted); font-size:13px; flex:1 1 220px; }
.rq-lnk { color:var(--ink); font-size:13.5px; text-decoration:underline; text-decoration-color:var(--control); text-underline-offset:3px; }
.rq-lnk:hover { text-decoration-color:var(--ink); }
.rq-hist { margin-top:24px; padding-top:12px; border-top:1px solid var(--ink); }
.rq-hist-h { display:flex; align-items:baseline; justify-content:space-between; gap:12px; }
.rq-hist-h h3 { margin:0; padding:0; border:0; font-size:14px; font-weight:600; }
.rq-hist-h span { font-size:13px; color:var(--muted); }
.rq-item { border-bottom:1px solid var(--rule); }
.rq-row { display:grid; grid-template-columns:74px minmax(0,1fr) auto; gap:12px; align-items:baseline; width:100%; padding:10px 0; text-align:left; font-size:14px; color:var(--ink); }
.rq-row time { font-size:13px; color:var(--muted); white-space:nowrap; }
.rq-t { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.rq-item.open .rq-t { white-space:normal; overflow-wrap:anywhere; }
.rq-row:hover .rq-t { text-decoration:underline; text-decoration-color:var(--control); text-underline-offset:3px; }
.rq-st { font-size:12px; font-weight:600; line-height:1.6; padding:1px 8px; border-radius:999px; white-space:nowrap; background:var(--surface); color:var(--ink); }
.rq-st[data-status=reviewing] { background:#e6eef7; color:#24476e; }
.rq-st[data-status=scheduled] { background:#f8e7c8; color:#7a4a05; }
.rq-st[data-status=live] { background:#dcefe3; color:#1d5b37; }
.rq-st[data-status=declined] { background:#f1e2e2; color:#7a2e2e; }
.rq-more { margin:0 0 12px 86px; font-size:13.5px; }
.rq-more dt { margin-top:6px; font-size:12.5px; color:var(--muted); }
.rq-more dd { margin:0; overflow-wrap:anywhere; }
.rq-acts { display:flex; align-items:center; flex-wrap:wrap; gap:6px 16px; margin-top:10px; }
.rq-acts span { font-size:13px; color:var(--muted); }
.rq-acts .rq-on { block-size:32px; padding-inline:14px; font-size:13.5px; }
.rq-all { margin:10px 0 0; }
.rq-fade-enter-active, .rq-fade-leave-active { transition:opacity 160ms ease-out; }
.rq-fade-enter-from, .rq-fade-leave-to { opacity:0; }
/* 深色：浮层抬亮一档加细边，遮罩用黑色（和站里其他浮层一致） */
:global(html.dark .rq-scrim) { background:rgb(0 0 0 / .55); }
:global(html.dark .rq-card:not(.flat)) { --bg:#161619; --surface:#222226; --rule:#303036; --control:#4a4a50; border:1px solid #34343a; box-shadow:0 24px 64px rgb(0 0 0 / .6); }
:global(html.dark .rq-card .rq-ok) { color:#8fd3a8; }
:global(html.dark .rq-card .rq-bad) { color:#ffb1a1; }
:global(html.dark .rq-card .rq-st[data-status=reviewing]) { background:#1d2a3a; color:#a9c8ec; }
:global(html.dark .rq-card .rq-st[data-status=scheduled]) { background:#3a2c12; color:#f0cf8e; }
:global(html.dark .rq-card .rq-st[data-status=live]) { background:#173323; color:#9bdcb4; }
:global(html.dark .rq-card .rq-st[data-status=declined]) { background:#3a1f1f; color:#f0b3b3; }
@media (prefers-reduced-motion:reduce) { .rq-fade-enter-active, .rq-fade-leave-active { transition:none; } }
/* 手机：铺满整屏；日期单独一行，下面是那句话和状态 */
@media (max-width:640px) {
  .rq-scrim { padding:0; }
  .rq-card { width:100%; min-height:100dvh; margin:0; border-radius:0; padding:20px 18px 28px; box-shadow:none; }
  .rq-row { grid-template-columns:minmax(0,1fr) auto; gap:2px 12px; }
  .rq-row time { grid-column:1 / -1; }
  .rq-more { margin-left:0; }
}
</style>
