<script setup>
// 页面最下面的评论区（登录墙样稿）。几乎每页都有；首页、订阅相关的几页不放；
// PDF 阅读页和代码页是满屏的工具页，不放页底，改成工具栏里的「留言」按钮（CommentsDrawer.vue）。
// 看评论不用登录；留言要登录，还要绑过手机号（跟帖评论的规定）。没人留言时只显示一行字和一个按钮。
// 样稿里留言只存在这台电脑的浏览器里；正式做时评论在浏览器里向服务器取，不进页面的 HTML。
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useData } from 'vitepress'
import { auth, openLogin, openPhone, previewEnabled, hasAccount as signedIn } from '../../auth.js'
import { useI18n } from '../../i18n/index.js'

const props = defineProps({
  auto: { type: Boolean, default: false }, // 挂在页面上时：自己判断这一页放不放
  // 挂在哪：'doc' 是普通文档页正文那一栏的最后（doc-after），'bottom' 是整页自定义的页面（layout: page）的页底
  place: { type: String, default: '' },
  compact: { type: Boolean, default: false },
})
const { frontmatter } = useData()
const isDoc = computed(() => !frontmatter.value.layout || frontmatter.value.layout === 'doc')
const { t, path } = useI18n()
const NO_COMMENTS = [/^\/$/, /^\/(subscribe|account)\//, /^\/library\/(read|code)$/, /^\/arxiv\/read$/]
const rightPlace = computed(() => !props.place || (props.place === 'doc') === isDoc.value)
// 评论区还没有后端，也要先定实名认证和审核（P2），所以只在本地演示里出现。
const shown = computed(() => previewEnabled && (!props.auto || (rightPlace.value && !auth.cuts && !NO_COMMENTS.some((re) => re.test(path.value)))))
const key = computed(() => `iqf-comments-preview:${path.value}`)
const items = ref([])
const draft = ref('')
function load() {
  if (typeof window === 'undefined') return
  try { items.value = JSON.parse(localStorage.getItem(key.value) || '[]') } catch { items.value = [] }
}
// 在浏览器里读，免得服务端渲染出来的和浏览器里的对不上
watch(key, load)
// 整页自定义的页面里，有「左目录 + 右正文」那一栏的（关于、教程说明这类），评论挪进正文栏的末尾，和正文对齐；
// 列表这类整宽的页面就留在页底。
const column = ref(null)
function findColumn() { column.value = props.place === 'bottom' ? document.querySelector('.content-view .read-grid > .prose') : null }
// 页面内容可能比页底晚一点挂上，没找到就过一会儿再找一次
function findColumnSoon() { findColumn(); if (!column.value && props.place === 'bottom') setTimeout(findColumn, 200) }
watch(path, () => { column.value = null; nextTick(findColumnSoon) })
onMounted(() => { load(); findColumnSoon() })
const canWrite = computed(() => signedIn.value && Boolean(auth.user?.phone))
function post() {
  const text = draft.value.trim()
  if (!text || !canWrite.value) return
  items.value = [...items.value, { name: auth.user.name, text, at: Date.now() }]
  try { localStorage.setItem(key.value, JSON.stringify(items.value)) } catch {}
  draft.value = ''
}
function remove(i) {
  items.value = items.value.filter((_, j) => j !== i)
  try { localStorage.setItem(key.value, JSON.stringify(items.value)) } catch {}
}
function act() { if (!signedIn.value) openLogin('comment'); else if (!auth.user?.phone) openPhone() }
defineExpose({ count: computed(() => items.value.length) })
</script>

<template>
  <Teleport :to="column" :disabled="!column">
  <section v-if="shown" class="page-comments" :class="[{ compact }, column ? 'at-doc' : place && `at-${place}`]" aria-labelledby="pc-title">
    <div class="pc-inner">
      <h2 id="pc-title" class="pc-title">{{ t('auth.commentsTitle') }}<span v-if="items.length" class="pc-n">{{ items.length }}</span></h2>
      <ol v-if="items.length" class="pc-list">
        <li v-for="(c, i) in items" :key="c.at">
          <p class="pc-meta"><b>{{ c.name }}</b><span>{{ t('auth.commentJustNow') }}</span><button v-if="signedIn && c.name === auth.user?.name" type="button" @click="remove(i)">{{ t('auth.commentDelete') }}</button><button v-else type="button">{{ t('auth.commentReport') }}</button></p>
          <p class="pc-text">{{ c.text }}</p>
        </li>
      </ol>
      <form v-if="canWrite" class="pc-form" @submit.prevent="post">
        <textarea v-model="draft" rows="3" :placeholder="t('auth.commentPh')" :aria-label="t('auth.commentPh')"></textarea>
        <div class="pc-form-foot"><span>{{ t('auth.commentPreview') }}</span><button type="submit" class="pc-send" :disabled="!draft.trim()">{{ t('auth.commentSend') }}</button></div>
      </form>
      <div v-else class="pc-empty">
        <span v-if="!items.length">{{ t('auth.commentsEmpty') }}</span>
        <button type="button" class="pc-act" @click="act">{{ signedIn ? t('auth.commentPhone') : t('auth.commentLogin') }}</button>
      </div>
    </div>
  </section>
  </Teleport>
</template>

<style scoped>
.page-comments { font-family: var(--font); }
.page-comments.at-doc { margin-block: 48px 0; }
/* 整页自定义的页面：和页面内容一样宽、一样的左右边距 */
.page-comments.at-bottom { box-sizing: border-box; inline-size: 100%; max-inline-size: var(--max); margin: 40px auto 8px; padding-inline: var(--margin); }
.pc-inner { padding-block-start: 18px; border-block-start: 1px solid var(--rule); }
.page-comments .pc-title { display: flex; align-items: center; gap: 8px; margin: 0 0 10px; border: 0; padding: 0; font-size: 1rem; font-weight: 600; line-height: 1.5; }
.pc-n { padding-inline: 7px; border-radius: 6px; background: var(--surface); color: var(--muted); font-size: 0.8125rem; font-weight: 400; }
.page-comments .pc-list { margin: 0 0 14px; padding: 0; list-style: none; display: grid; gap: 14px; }
.page-comments .pc-list > li { margin: 0; padding: 0; }
.page-comments .pc-list > li::before, .page-comments .pc-list > li::marker { content: none; }
/* 放进正文栏时，挡住正文自己的标题、段落样式 */
.page-comments .pc-title, .page-comments p { color: var(--ink); letter-spacing: normal; }
.page-comments.at-doc .pc-title { margin-block-start: 0; }
.page-comments .pc-meta { display: flex; align-items: baseline; gap: 10px; margin: 0; font-size: 0.875rem; }
.pc-meta span { color: var(--muted); font-size: 0.8125rem; }
.pc-meta button { margin-inline-start: auto; color: var(--muted); font-size: 0.8125rem; }
.pc-meta button:hover { color: var(--ink); }
.page-comments .pc-text { margin: 4px 0 0; font-size: 0.9375rem; line-height: 1.65; white-space: pre-wrap; overflow-wrap: anywhere; }
.pc-empty { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px 16px; color: var(--muted); font-size: 0.9375rem; line-height: 1.6; }
.pc-act { flex: none; block-size: 34px; padding-inline: 14px; border: 1px solid var(--control); border-radius: var(--radius); color: var(--ink); font-size: 0.875rem; font-weight: 600; }
.pc-act:hover { border-color: var(--ink); }
.pc-form textarea { display: block; inline-size: 100%; min-block-size: 84px; padding: 10px 14px; border: 1px solid var(--control); border-radius: 8px; background: #fff; color: #0d2a1c; font: inherit; font-size: 0.9375rem; line-height: 1.6; resize: vertical; }
.pc-form textarea:focus-visible { outline: 2px solid var(--focus); outline-offset: 1px; }
.pc-form-foot { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 16px; margin-block-start: 8px; color: var(--muted); font-size: 0.8125rem; }
.pc-send { block-size: 34px; padding-inline: 18px; border-radius: var(--radius); background: var(--accent); color: var(--accent-ink); font-weight: 600; font-size: 0.875rem; }
.pc-send:disabled { opacity: 0.5; }
.compact .pc-empty { flex-direction: column; align-items: flex-start; }
</style>
