<script setup>
import { computed } from 'vue'
import { useData } from 'vitepress'
import { data as meta } from '../library.data.js'
import { data as tutorials } from '../tutorials.data.js'
import TutorialList from './TutorialList.vue'
import { useI18n } from '../i18n/index.js'
import { groupName } from '../libraryNames.mjs'
import { codeQuery, readerQuery } from '../../../../scripts/site/library_files.mjs'
const { t, link, isZh, code } = useI18n()
// A file opens in the site's reader when this build serves it (f.h), else on GitHub (new tab).
const codeHref = (dir) => (meta.hosting ? link('/library/code') : `${meta.siteOrigin}/library/code`) + codeQuery(dir)
const open = (f) => (f.h ? { href: link('/library/read') + readerQuery(f.p) } : { href: f.url, target: '_blank', rel: 'noopener' })
// Group names in this page's language: "English name (原名)" outside Chinese pages.
const gname = (name) => groupName(name, code.value)
const { frontmatter } = useData()
const reproduced = tutorials.reduce((n,lec)=>n+lec.reports.length,0)
// Files outside any series folder are grouped as '其他' in library.data.js.
// Series, topic and file names are the repository's own folder and file names, mostly
// Chinese: on other pages, mark the ones with Chinese characters as such.
const zhLang = (text) => (!isZh.value && /[\u3400-\u9fff]/.test(text) ? 'zh' : undefined)
const sections = computed(() => [
 { key: 'reports', label: t('resources.libReports'), lead: t('resources.libReportsLead'), count: (n) => t('resources.libCountReports', { n }) },
 { key: 'papers', label: t('resources.libPapers'), lead: t('resources.libPapersLead'), count: (n) => t('resources.libCountPapers', { n }) },
])
</script>
<template><div class="content-view"><main class="page index-page" id="main"><header class="read-head"><h1>{{ frontmatter.title || t('site.navLibrary') }}</h1><div class="prose index-intro"><p class="m-short">{{ t('resources.libIntroShort') }}</p><p class="m-long">{{ t('resources.libIntro') }}</p><p class="m-long">{{ t('resources.libNotesBefore') }}<a href="https://github.com/Barca0412/Introduction-to-Quantitative-Finance/tree/main/%E8%AE%BA%E6%96%87/AI%E9%87%91%E8%9E%8D%E8%AE%BA%E6%96%87%E6%95%B4%E7%90%86" target="_blank" rel="noopener" :lang="zhLang('论文')">论文/AI金融论文整理</a>{{ t('resources.libNotesAfter') }}</p></div><nav class="jump"><a class="text-link" href="#reports">{{ t('resources.libReports') }} <span class="num">{{meta.reports.count}}</span> {{ t('resources.libUnitReports') }}</a><a class="text-link" href="#papers">{{ t('resources.libPapers') }} <span class="num">{{meta.papers.count}}</span> {{ t('resources.libUnitPapers') }}</a><a class="text-link" href="#reproduced">{{ t('resources.libReproduced') }} <span class="num">{{ reproduced }}</span> {{ t('resources.libUnitReports') }}</a><a class="text-link" :href="link('/library/overseas')">{{ t('resources.libOverseas') }}</a><a class="text-link" :href="link('/arxiv/')">{{ t('site.navRadar') }}</a></nav></header>
<section v-for="s in sections" :key="s.key" :id="s.key" class="cat"><header class="cat-head"><h2>{{s.label}}</h2><span class="cat-count num">{{ s.count(meta[s.key].count) }}</span></header><p class="cat-lead">{{ s.lead }}</p><div class="ledger"><details v-for="g in meta[s.key].groups" :key="g.name" class="group"><summary><span v-if="g.name === '其他'" class="lr-name">{{ t('resources.libOther') }}</span><span v-else-if="gname(g.name).original" class="lr-name">{{ gname(g.name).name }} <span class="lr-orig" :lang="zhLang(g.name)">({{ g.name }})</span></span><span v-else class="lr-name" :lang="zhLang(g.name)">{{g.name}}</span><span class="lr-num num">{{ s.count(g.items.length) }}</span></summary><ul class="files"><li v-for="f in g.items" :key="f.url"><a v-bind="open(f)" :lang="zhLang(f.title)">{{f.title}}</a><template v-for="c in (f.repro || [])" :key="c"> · <a class="lr-repro" :href="codeHref(c)">{{ t('resources.libReproCode') }}</a></template></li></ul><a v-if="g.url" class="text-link" :href="g.url" target="_blank" rel="noopener">{{ t('resources.libOpenGroup') }}</a></details></div></section>
<section class="cat" id="reproduced"><header class="cat-head"><h2>{{ t('resources.libReproduced') }}</h2><span class="cat-count num">{{ t('resources.libCountReports', { n: reproduced }) }}</span></header><p class="cat-lead">{{ t('resources.libReproducedLead') }}</p><div class="prose wide"><TutorialList mode="reports" /></div></section>
<p class="fine">{{ t('resources.libFineBefore') }}<a :href="link('/contact')">{{ t('site.navContact') }}</a>{{ t('resources.libFineAfter') }}</p></main></div></template>
