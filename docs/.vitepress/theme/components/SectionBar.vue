<script setup>
// 栏目条（用户 12-22 定）：页头下面一条，最左是栏目名（点它回栏目首页），右边是同一栏目的全部二级栏目，当前这项加粗、下面一道线。
// 研究、资讯、开源与数据的各页都有；全景图、Agent 接入没有二级栏目，不显示；研究、开源与数据的总览页本身就是目录，也不显示。
// 清单和页头下拉共用 sections.mjs。
// 手机上左右滑，栏目名固定在最左边。
import { computed, nextTick, ref, watch, onMounted } from 'vue'
import { useI18n } from '../i18n/index.js'
import { useSectionItem } from '../useSectionItem.js'
import { sectionsFor, sectionOf, isSectionHome } from '../sections.mjs'

const { t, link, path, code } = useI18n()
const sec = computed(() => {
  const id = !isSectionHome(path.value) && sectionOf(path.value)
  return id ? sectionsFor(code.value).find((s) => s.id === id && s.groups) : null
})
const here = useSectionItem(path)

// 窄屏时把当前这一项滚进视野（开源与数据的教程在最右边）
const bar = ref(null)
function reveal() {
  const box = bar.value, cur = box?.querySelector('[aria-current="page"]')
  if (!box || !cur) return
  const up = box.querySelector('.sb-up')?.offsetWidth || 0
  const past = cur.offsetLeft + cur.offsetWidth - (box.scrollLeft + box.clientWidth)
  const before = box.scrollLeft + up - cur.offsetLeft
  if (past > 0) box.scrollLeft += past + 16
  else if (before > 0) box.scrollLeft -= before + 16
}
onMounted(reveal)
watch(path, () => nextTick(reveal))
</script>

<template>
  <nav v-if="sec" class="section-bar" :aria-label="t('site.sectionBarLabel', { name: t(`site.${sec.key}`) })">
    <div ref="bar" class="sb-in">
      <a class="sb-up" :href="link(sec.href)">{{ t(`site.${sec.key}`) }}</a>
      <template v-for="(g, gi) in sec.groups" :key="gi">
        <span v-if="g.key" class="sb-g" :class="{ 'sb-split': gi > 0 }">{{ t(`site.${g.key}`) }}</span>
        <template v-for="[key, href] in g.items" :key="key">
          <a v-if="href" class="sb-i" :href="link(href)" :aria-current="here(href) ? 'page' : undefined">{{ t(`site.${key}`) }}</a>
          <span v-else class="sb-i sb-soon">{{ t(`site.${key}`) }}<small>{{ t('site.inDev') }}</small></span>
        </template>
      </template>
    </div>
  </nav>
</template>
