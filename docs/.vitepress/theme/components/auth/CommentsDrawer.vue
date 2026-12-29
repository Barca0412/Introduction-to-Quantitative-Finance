<script setup>
// PDF 阅读页、代码页工具栏里的「留言」按钮，点开从右边滑出评论区（登录墙样稿）。
import { onBeforeUnmount, onMounted, ref } from 'vue'
import PageComments from './PageComments.vue'
import { useI18n } from '../../i18n/index.js'
import { previewEnabled } from '../../auth.js'

const props = defineProps({ buttonClass: { type: String, default: '' } })
const { t } = useI18n()
const open = ref(false)
const mounted = ref(false)
function onKey(event) { if (event.key === 'Escape' && open.value) open.value = false }
onMounted(() => { mounted.value = true; document.addEventListener('keydown', onKey) })
onBeforeUnmount(() => document.removeEventListener('keydown', onKey))
</script>

<template>
  <button v-if="previewEnabled" type="button" :class="buttonClass" :aria-expanded="open" @click="open = true">{{ t('auth.commentsButton', { n: 0 }) }}</button>
  <Teleport v-if="mounted" to="body">
    <div v-if="open" class="cd-overlay">
      <div class="cd-scrim" aria-hidden="true" @click="open = false"></div>
      <aside class="cd-panel" role="dialog" aria-modal="true" :aria-label="t('auth.commentsTitle')">
        <button type="button" class="cd-close" @click="open = false">{{ t('auth.close') }}</button>
        <PageComments compact />
      </aside>
    </div>
  </Teleport>
</template>

<style scoped>
.cd-overlay { position: fixed; inset: 0; z-index: 65; }
.cd-scrim { position: absolute; inset: 0; background: var(--scrim); }
.cd-panel { position: absolute; inset-block: 0; inset-inline-end: 0; inline-size: min(420px, 100vw); overflow-y: auto; padding: 56px 24px 24px; background: var(--bg); border-inline-start: 1px solid var(--rule); }
.cd-close { position: absolute; inset-block-start: 14px; inset-inline-end: 16px; block-size: 32px; padding-inline: 12px; border: 1px solid var(--control); border-radius: var(--radius); font-size: 0.875rem; }
.cd-close:hover { border-color: var(--ink); }
</style>
