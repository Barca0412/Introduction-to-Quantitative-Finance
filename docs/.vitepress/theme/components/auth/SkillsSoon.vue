<script setup>
// 「待上线」加倒计时：VITE_SKILLS_SOON=1 时代替新版 MCP 相关的一切（选研究技能、点数余额、接入的客户端），见 skillsSoon.mjs。
// 用法：<SkillsSoon v-if="mcpSoon" />；可传 title（默认「研究技能与点数」）和 heading（标题用的标签，默认 h2）。
// 数字只在浏览器里挂载后才算：静态生成的页面里没有数字，免得和打开时的时间对不上。
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from '../../i18n/index.js'
import { skillsLiveAt, countdownParts } from './skillsSoon.mjs'
defineProps({ heading: { type: String, default: 'h2' }, title: String, text: String })
const { pick } = useI18n()
const state = ref('wait')   // 'wait' 还没挂载 | 'count' 倒计时 | 'due' 时间到了
const left = ref(null)
let timer
function tick() {
  left.value = countdownParts(skillsLiveAt, Date.now())
  state.value = left.value ? 'count' : 'due'
  if (!left.value) clearInterval(timer)
}
onMounted(() => { tick(); if (left.value) timer = setInterval(tick, 20000) })
onBeforeUnmount(() => clearInterval(timer))
const two = (n) => String(n).padStart(2, '0')
</script>

<template>
  <section class="soon" aria-live="off">
    <component :is="heading" class="soon-title">{{ title || pick('研究技能与点数', 'Research skills and points') }}<span class="soon-tag">{{ state === 'due' ? pick('即将上线', 'Opening soon') : pick('待上线', 'Not open yet') }}</span></component>
    <p class="soon-text">{{ text || pick('新版 Agent 接入正在做上线前的检查。上线后可以在这里选择研究技能、查看点数余额和已接入的客户端。', 'The new Agent connection is in its final checks. Once it opens, you can choose research skills here and see your points and connected clients.') }}</p>
    <p v-if="state === 'count'" class="soon-count">
      <span>{{ pick('距上线', 'Opens in') }}</span>
      <b>{{ left.days }}</b><i>{{ pick('天', left.days === 1 ? 'day' : 'days') }}</i>
      <b>{{ two(left.hours) }}</b><i>{{ pick('小时', left.hours === 1 ? 'hour' : 'hours') }}</i>
      <b>{{ two(left.minutes) }}</b><i>{{ pick('分', 'min') }}</i>
    </p>
    <p v-else-if="state === 'due'" class="soon-count soon-due">{{ pick('即将上线，请稍候。', 'Opening shortly.') }}</p>
    <p v-else class="soon-count" aria-hidden="true">&nbsp;</p>
  </section>
</template>

<style scoped>
.soon { border:1px solid var(--rule); border-radius:8px; padding:18px 20px; background:var(--bg); color:var(--ink); }
.soon-title { margin:0; padding:0; border:0; font-size:18px; font-weight:600; line-height:1.5; display:flex; align-items:center; flex-wrap:wrap; gap:10px; }
.soon-tag { font-size:12px; font-weight:600; line-height:1.6; padding:1px 9px; border-radius:999px; background:var(--surface); color:var(--ink); white-space:nowrap; }
.soon-text { margin:6px 0 0; font-size:14px; line-height:1.7; color:var(--muted); }
.soon-count { margin:14px 0 0; min-height:38px; display:flex; align-items:baseline; flex-wrap:wrap; gap:0 6px; font-family:var(--font); font-size:14px; color:var(--muted); }
.soon-count span { margin-right:6px; }
.soon-count b { font-size:28px; font-weight:500; line-height:1.3; color:var(--ink); font-variant-numeric:tabular-nums; }
.soon-count i { font-style:normal; margin-right:8px; }
.soon-due { color:var(--ink); align-items:center; }
</style>
