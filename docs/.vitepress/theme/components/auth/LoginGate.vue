<script setup>
// 墙上的那张卡片（登录墙样稿）：一句话说后面还有什么，一句话说登录后能怎样，一个黄色按钮。
// 论文页、PDF 阅读页、代码页、列表右侧面板共用。文字直接写在页面里（不靠脚本生成），
// 这样 AI 来读页面时也能读到，并转告读者后面要登录。
import { openLogin } from '../../auth.js'

const props = defineProps({
  title: { type: String, required: true },
  text: { type: String, default: '' },
  button: { type: String, required: true },
  reason: { type: String, default: 'default' },
  vars: { type: Object, default: () => ({}) },
  compact: { type: Boolean, default: false },
})
</script>

<template>
  <div class="login-gate" :class="{ compact }">
    <p class="lg-gate-title">{{ title }}</p>
    <p v-if="text" class="lg-gate-text">{{ text }}</p>
    <button type="button" class="lg-gate-btn" @click="openLogin(reason, vars)">{{ button }}</button>
  </div>
</template>

<style scoped>
.login-gate { margin-block: 24px; padding: 18px 20px; border: 1px solid var(--control); border-radius: 8px; background: var(--bg); font-family: var(--font); }
.login-gate.compact { margin-block: 14px; padding: 14px 16px; }
.lg-gate-title { margin: 0 !important; color: var(--ink); font-size: 1rem; font-weight: 600; line-height: 1.55; }
.lg-gate-text { margin: 4px 0 0 !important; color: var(--muted); font-size: 0.9375rem; line-height: 1.6; }
.compact .lg-gate-title { font-size: 0.9375rem; }
.compact .lg-gate-text { font-size: 0.875rem; }
.lg-gate-btn { display: inline-flex; align-items: center; margin-block-start: 12px; block-size: 38px; padding-inline: 18px; border-radius: var(--radius); background: var(--accent); color: var(--accent-ink); font-weight: 600; font-size: 0.9375rem; }
.lg-gate-btn:hover { background: var(--accent-hover); }
.lg-gate-btn:active { transform: scale(0.97); }
</style>
