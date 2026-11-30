<script setup>
import { withBase } from 'vitepress'
import { data as tutorials } from '../tutorials.data.js'
import { lectureImages } from '../lectureImages.js'
import { lectureView, levelText } from '../paths.js'
import { useI18n } from '../i18n/index.js'
const { t, code, isZh } = useI18n()
const view = (lec) => lectureView(lec, code.value)
// "实战一" on Chinese pages; "Lecture 1" elsewhere unless the lecture has an English title.
const number = (lec) => (isZh.value || lec.title_en ? view(lec).title.split(/[：:]/)[0] : t('tutorials.lectureNumber', { n: lec.order }))
// Prerequisites and data: in English when the lecture has them (lectureView), else Chinese.
const metaLang = (lec) => view(lec).metaLang
</script>
<template><section aria-labelledby="h-list"><h2 id="h-list" class="index-h">{{ t('tutorials.listHeading') }}</h2><ol class="ledger lecture-ledger"><li v-for="lec in tutorials" :key="lec.slug"><a class="ledger-row lecture-row" :href="withBase(view(lec).href)" :hreflang="view(lec).inChinese ? 'zh' : undefined"><span class="lec-fig"><img v-if="lectureImages[lec.slug]" :src="lectureImages[lec.slug]" :alt="t('tutorials.chartAlt', { title: view(lec).title })" width="1600" height="1024" loading="lazy"></span><span class="lec-text"><span class="lec-n">{{ number(lec) }} · {{ levelText(lec.level, t) }}<span v-if="lec.slug===tutorials.at(-1)?.slug" class="latest">{{ t('tutorials.latest') }}</span><span v-if="view(lec).inChinese" class="lec-lang">{{ t('tutorials.inChinese') }}</span></span><span class="lec-t" :lang="view(lec).titleLang">{{ view(lec).shortTitle }}</span><span class="lec-d" :lang="view(lec).descriptionLang">{{ view(lec).description }}</span><span class="lec-m"><span>{{ t('tutorials.prereqInline') }}<span :lang="metaLang(lec)">{{ view(lec).prerequisites }}</span>{{ t('tutorials.inlineSep') }}{{ t('tutorials.dataInline') }}<span :lang="metaLang(lec)">{{ view(lec).data }}</span></span></span></span></a></li></ol></section></template>
