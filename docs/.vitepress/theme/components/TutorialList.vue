<script setup>
// Lecture index for /tutorials/ (mode="list") and the
// "reproduced reports" index on /library/ (mode="reports").
import { computed } from 'vue'
import { withBase } from 'vitepress'
import { data as tutorials } from '../tutorials.data.js'
import { lectureView, levelText } from '../paths.js'
import { useI18n } from '../i18n/index.js'

const props = defineProps({
  mode: { type: String, default: 'list' },
})

const { t, code, isZh } = useI18n()
const view = (lec) => lectureView(lec, code.value)
// Report titles and lecture durations are written in Chinese.
const zhLang = computed(() => (isZh.value ? undefined : 'zh'))

const showLevel = computed(() => tutorials.some((lec) => lec.level))
const showDuration = computed(() => tutorials.some((lec) => lec.duration))

const reproductions = computed(() =>
  tutorials.flatMap((lec) =>
    lec.reports.map((report) => ({
      tutorial: lec,
      title: typeof report === 'string' ? report : report.title,
      link: typeof report === 'string' ? '' : report.link || '',
    })),
  ),
)
</script>

<template>
  <div class="tutorial-list">
    <template v-if="props.mode === 'reports'">
      <table v-if="reproductions.length">
        <thead><tr><th>{{ t('tutorials.colReport') }}</th><th>{{ t('tutorials.colReproducedBy') }}</th></tr></thead>
        <tbody>
          <tr v-for="item in reproductions" :key="item.tutorial.slug + item.title">
            <td :lang="zhLang">
              <a v-if="item.link" :href="item.link" target="_blank" rel="noopener">{{ item.title }}</a>
              <span v-else>{{ item.title }}</span>
            </td>
            <td><a :href="withBase(view(item.tutorial).href)" :lang="view(item.tutorial).titleLang">{{ view(item.tutorial).title }}</a><span v-if="view(item.tutorial).inChinese" class="tutorial-list-lang">{{ ' ' + t('tutorials.inChinese') }}</span></td>
          </tr>
        </tbody>
      </table>
      <p v-else class="tutorial-list-empty">{{ t('tutorials.emptyReports') }}</p>
    </template>

    <template v-else>
      <table v-if="tutorials.length">
        <thead>
          <tr>
            <th class="tutorial-list-title">{{ t('tutorials.colLecture') }}</th>
            <th v-if="showLevel">{{ t('tutorials.colLevel') }}</th>
            <th v-if="showDuration">{{ t('tutorials.colDuration') }}</th>
            <th>{{ t('tutorials.colOutcome') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="lec in tutorials" :key="lec.slug">
            <td class="tutorial-list-title"><a :href="withBase(view(lec).href)" :lang="view(lec).titleLang">{{ view(lec).title }}</a><span v-if="view(lec).inChinese" class="tutorial-list-lang">{{ ' ' + t('tutorials.inChinese') }}</span></td>
            <td v-if="showLevel" class="tutorial-list-nowrap">{{ levelText(lec.level, t) }}</td>
            <td v-if="showDuration" class="tutorial-list-nowrap" :lang="zhLang">{{ lec.duration }}</td>
            <td :lang="view(lec).descriptionLang">{{ view(lec).description }}</td>
          </tr>
        </tbody>
      </table>
      <p v-else class="tutorial-list-empty">{{ t('tutorials.emptyList') }}</p>
    </template>
  </div>
</template>

<style scoped>
.tutorial-list-empty {
  color: var(--vp-c-text-2);
}
.tutorial-list-title {
  min-width: 11em;
}
.tutorial-list-nowrap {
  white-space: nowrap;
}
.tutorial-list-lang {
  color: var(--vp-c-text-2);
}
</style>
