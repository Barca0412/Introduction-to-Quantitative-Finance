<script setup>
import { computed, onMounted, ref } from 'vue'
import { useData } from 'vitepress'
import { useI18n } from '../i18n/index.js'
const { frontmatter, page } = useData()
const { t, link } = useI18n()
const open = ref(true)
// 只有一个小标题的页面不显示“本页目录”：目录里只有一项，点开没有用
const headers = computed(()=>page.value.headers || [])
onMounted(()=>{open.value=!matchMedia('(max-width: 860px)').matches})
</script>
<template><div class="content-view"><main id="main" class="page read"><nav class="crumbs" :aria-label="t('site.crumbsLabel')"><a :href="link('/')">{{ t('site.navHome') }}</a></nav><header class="read-head"><h1>{{ frontmatter.title }}</h1><p class="read-lead">{{ frontmatter.lead || frontmatter.description }}</p></header><div class="read-grid"><aside class="read-side"><details v-if="headers.length > 1" class="toc" :open="open" @toggle="open=$event.target.open"><summary>{{ t('resources.onThisPage') }}</summary><ol><li v-for="h in headers" :key="h.slug" class="l2"><a :href="'#'+h.slug">{{ h.title }}</a></li></ol></details></aside><article class="prose"><slot /></article></div></main></div></template>
