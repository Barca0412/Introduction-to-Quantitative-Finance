<script setup>
// 详情页左上角的「← 返回」：从站内点进来的，退回上一页（保留筛选和滚动位置）；
// 直接打开链接进来的，去 to 指的列表页。带 target 是为了让 VitePress 不先接管这次点击。
import { useRouter } from 'vitepress'
import { useI18n } from '../i18n/index.js'
import { cameFromSite } from '../backNav.mjs'

const props = defineProps({ to: { type: String, required: true } })
const { t } = useI18n()
const router = useRouter()

function go(event) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  if (cameFromSite()) history.back()
  else router.go(props.to)
}
</script>

<template>
  <a class="back-link" :href="to" target="_self" @click="go"><span aria-hidden="true">← </span>{{ t('site.back') }}</a>
</template>

<style scoped>
.back-link { display: inline-block; margin: 0 0 14px; color: var(--ink); font-size: 14.5px; font-weight: 500; line-height: 1.4; text-decoration: none; }
.back-link:hover { text-decoration: underline; text-underline-offset: 4px; }
</style>
