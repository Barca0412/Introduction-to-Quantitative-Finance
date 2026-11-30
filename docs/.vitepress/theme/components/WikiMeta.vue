<script setup>
// Header card for knowledge-base concept pages whose frontmatter has a `wiki:` block:
//   wiki:
//     level: 入门 | 进阶 | 高级
//     prerequisites: [IC, 分层回测]
//     code: true            # the page contains runnable code
// Authorship and licence are the same for every concept page.
import { computed } from 'vue'
import { useData } from 'vitepress'
import { splitLocale } from '../../locales.mjs'
import { useI18n } from '../i18n/index.js'
import { levelText } from '../paths.js'

const { frontmatter, page } = useData()
const { t, fmt } = useI18n()
// Translated copies (en/resources/method-*.md) carry their own values in the same fields.
const meta = computed(() => (splitLocale(page.value.relativePath).rest.startsWith('resources/method-') ? frontmatter.value.wiki || null : null))
const asList = (v) => (Array.isArray(v) ? v : v ? [v] : [])

const rows = computed(() => {
  const w = meta.value
  if (!w) return []
  return [
    [t('resources.wikiLevel'), levelText(w.level, t)],
    [t('resources.wikiPrereq'), fmt.list(asList(w.prerequisites))],
    [t('resources.wikiCode'), w.code ? t('resources.wikiCodeYes') : ''],
    [t('resources.wikiCredit'), t('site.footOrg')],
  ].filter(([, v]) => v)
})
</script>

<template>
  <div v-if="meta" class="wiki-meta">
    <dl>
      <template v-for="[label, value] in rows" :key="label">
        <dt>{{ label }}</dt>
        <dd>{{ value }}</dd>
      </template>
    </dl>
    <p class="wiki-meta-license">
      {{ t('resources.licenseBefore') }}<a :href="t('resources.licenseUrl')" target="_blank" rel="noopener">CC BY 4.0</a>{{ t('resources.licenseAfter') }}
    </p>
  </div>
</template>

<style scoped>
.wiki-meta {
  margin: 0 0 24px;
  padding: 12px 16px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  background: var(--vp-c-bg-soft);
  font-size: 14px;
}
.wiki-meta dl {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: 4px 16px;
  margin: 0;
}
.wiki-meta dt {
  color: var(--vp-c-text-2);
}
.wiki-meta dd {
  margin: 0;
}
.wiki-meta-license {
  margin: 8px 0 0;
  color: var(--vp-c-text-2);
  font-size: 13px;
}
</style>
