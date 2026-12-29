<script setup>
// 「没找到你要的技能或方法？告诉我们」：读者提需求的入口，一行。点开是全站共用的表单（RequestForm.vue，
// 挂在主题的 Layout 里），没登录先走登录框，登录后直接打开表单。
// 用法：import RequestEntry from '.../components/auth/RequestEntry.vue'，在技能清单下面放 <RequestEntry />。
// 开源与数据页放 <RequestEntry topic="open" />：问的是数据、工具和代码，表单的措辞跟着换。
// 关着登录的站点（VITE_ACCOUNT 不是 live，也不是本机预览）不显示。
import { accountEnabled, auth, openRequests } from '../../auth.js'
import { useI18n } from '../../i18n/index.js'
const props = defineProps({ topic: { type: String, default: '' } })
const { pick } = useI18n()
</script>

<template>
  <div v-if="accountEnabled && !auth.unavailable" class="rq-entry" :class="{ wide: props.topic === 'open' }">
    <div>
      <template v-if="props.topic === 'open'">
        <b>{{ pick('没找到你要的数据或工具？', 'Can’t find the data or tool you need?') }}</b>
        <span>{{ pick('需要哪类数据源、开源项目、因子或研报复现代码，写给我们。评估结果和上线进展会回复给你。', 'Tell us which data source, open-source project, factor or reproduction code you need. Our assessment and progress come back to you.') }}</span>
      </template>
      <template v-else>
        <b>{{ pick('没找到你要的技能或方法？', 'Can’t find the skill or method you need?') }}</b>
        <span>{{ pick('下一个技能，由你来提。新的研究方向、方法或数据都可以。', 'The next skill is yours to propose: a research area, a method or a kind of data.') }}</span>
      </template>
    </div>
    <button type="button" :class="{ 'btn btn-accent': props.topic === 'open' }" @click="openRequests(props.topic)">{{ pick('告诉我们', 'Tell us') }}</button>
  </div>
</template>

<style scoped>
.rq-entry { display:flex; align-items:center; gap:8px 16px; flex-wrap:wrap; margin-top:20px; padding:12px 16px; border:1px solid var(--rule); border-radius:8px; background:var(--bg); color:var(--ink); font-size:14px; line-height:1.6; }
.rq-entry > div { flex:1 1 260px; min-width:0; }
.rq-entry b { display:block; font-weight:600; }
.rq-entry span { display:block; font-size:13px; color:var(--muted); }
.rq-entry button { flex:none; min-height:36px; color:var(--ink); font-size:14px; text-decoration:underline; text-decoration-color:var(--control); text-underline-offset:4px; white-space:nowrap; }
.rq-entry button:hover { text-decoration-color:var(--ink); }
/* 开源与数据页：和上面的栏目块同宽、同圆角、同字号，按钮用点缀色，在一页大块中间不会被看漏 */
.rq-entry.wide { margin-top:18px; padding:22px 26px; border-radius:var(--box); font-size:1rem; }
.rq-entry.wide b { font-size:1.125rem; }
.rq-entry.wide span { margin-top:4px; font-size:1rem; line-height:1.75; }
.rq-entry.wide button { block-size:44px; padding-inline:22px; color:var(--accent-ink); text-decoration:none; }
@media (max-width: 640px) { .rq-entry.wide { padding:18px 20px; } .rq-entry.wide button { inline-size:100%; } }
</style>
