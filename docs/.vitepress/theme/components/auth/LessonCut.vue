<script setup>
// 教程和方法笔记的登录墙（用户 12-28 定，和资讯单条同一套）：讲义正文照常渲染（网页源码里有全文），
// 没登录时往下约一屏半处、对齐到最近的标题或段落开头，渐渐盖毛玻璃，正中是登录表单。
// 放在默认主题的 doc-before 插槽里，截断的是它后面的正文（.content-container 里的 main）。
import { onMounted, ref } from 'vue'
import { useI18n } from '../../i18n/index.js'
import LoginCut from './LoginCut.vue'
import { screensFromTop } from './cut.mjs'

const { t } = useI18n()
const anchor = ref(null)
const target = ref(null)
onMounted(() => { target.value = anchor.value?.parentElement?.querySelector(':scope > main') || null })
const cutAt = () => screensFromTop(target.value, 1.5, 'h2, h3, p, pre, table, ul, ol')
</script>

<template>
  <span ref="anchor" hidden></span>
  <LoginCut :target="target" :cut="cutAt" :title="t('auth.read_tutorial')" :lead="t('auth.prompt_tutorial')" />
</template>
