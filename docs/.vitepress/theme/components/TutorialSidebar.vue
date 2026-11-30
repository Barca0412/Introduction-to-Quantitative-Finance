<script setup>
import { useData } from 'vitepress'
import TutorialMeta from './TutorialMeta.vue'
import { useI18n } from '../i18n/index.js'
defineProps({ mobile: Boolean })
const {page,frontmatter}=useData()
const { t } = useI18n()
</script>
<template><div v-if="frontmatter.tutorial" class="lecture-sidebar"><TutorialMeta/><details class="lecture-toc-fold" :open="!mobile"><summary class="side-h">{{ t('tutorials.onThisPage') }}</summary><nav class="lecture-toc" :aria-label="t('tutorials.tocLabel')"><template v-for="h in page.headers" :key="h.slug"><a :href="'#'+h.slug">{{h.title}}</a><a v-for="c in h.children || []" :key="c.slug" class="sub" :href="'#'+c.slug">{{c.title}}</a></template></nav></details></div></template>
