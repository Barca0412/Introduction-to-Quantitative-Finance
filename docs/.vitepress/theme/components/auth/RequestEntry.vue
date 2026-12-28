<script setup>
// 「没找到你要的技能或方法？告诉我们」：读者提需求的入口，一行。点开是全站共用的表单（RequestForm.vue，
// 挂在主题的 Layout 里），没登录先走登录框，登录后直接打开表单。
// 用法：import RequestEntry from '.../components/auth/RequestEntry.vue'，在技能清单下面放 <RequestEntry />。
// 关着登录的站点（VITE_ACCOUNT 不是 live，也不是本机预览）不显示。
import { accountEnabled, auth, openRequests } from '../../auth.js'
import { useI18n } from '../../i18n/index.js'
const { pick } = useI18n()
</script>

<template>
  <div v-if="accountEnabled && !auth.unavailable" class="rq-entry">
    <div>
      <b>{{ pick('没找到你要的技能或方法？', 'Can’t find the skill or method you need?') }}</b>
      <span>{{ pick('下一个技能，由你来提。新的研究方向、方法或数据都可以。', 'The next skill is yours to propose: a research area, a method or a kind of data.') }}</span>
    </div>
    <button type="button" @click="openRequests">{{ pick('告诉我们', 'Tell us') }}</button>
  </div>
</template>

<style scoped>
.rq-entry { display:flex; align-items:center; gap:8px 16px; flex-wrap:wrap; margin-top:20px; padding:12px 16px; border:1px solid var(--rule); border-radius:8px; background:var(--bg); color:var(--ink); font-size:14px; line-height:1.6; }
.rq-entry > div { flex:1 1 260px; min-width:0; }
.rq-entry b { display:block; font-weight:600; }
.rq-entry span { display:block; font-size:13px; color:var(--muted); }
.rq-entry button { flex:none; min-height:36px; color:var(--ink); font-size:14px; text-decoration:underline; text-decoration-color:var(--control); text-underline-offset:4px; white-space:nowrap; }
.rq-entry button:hover { text-decoration-color:var(--ink); }
</style>
