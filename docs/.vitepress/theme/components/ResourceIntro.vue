<script setup>
import { computed } from 'vue'
import { useData } from 'vitepress'
import ResourceOutline from './ResourceOutline.vue'
import { splitLocale } from '../../locales.mjs'
import { useI18n } from '../i18n/index.js'
const { frontmatter, page } = useData()
const { t, link } = useI18n()
const isIndex = computed(() => splitLocale(page.value.relativePath).rest === 'resources/index.md')
</script>

<template>
  <header class="resource-intro">
    <nav class="resource-crumbs" :aria-label="t('site.crumbsLabel')"><a :href="link(isIndex ? '/' : '/resources/')">{{ isIndex ? t('site.navHome') : t('site.navResources') }}</a></nav>
    <h1>{{ frontmatter.title }}</h1>
    <p v-if="frontmatter.lead || frontmatter.description" class="read-lead" :class="{ 'm-long': isIndex }">{{ frontmatter.lead || frontmatter.description }}</p>
    <ResourceOutline inline />
  </header>
</template>

<style scoped>
.resource-intro { margin-bottom:40px; }
.resource-crumbs { font-size:14px; color:var(--muted); }
.resource-crumbs a:hover { text-decoration:underline; text-underline-offset:4px; }
h1 { margin-top:16px; font-size:clamp(1.75rem,1.3rem + 1vw,2.25rem); line-height:1.25; font-weight:600; letter-spacing:-.02em; }
.read-lead { margin-top:20px; font-size:17px; line-height:1.75; color:var(--muted); }
</style>
