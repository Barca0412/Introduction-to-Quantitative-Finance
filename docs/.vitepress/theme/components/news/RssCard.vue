<script setup>
// 「RSS 订阅」: the link opens a small card instead of the raw feed (a page of XML that looks
// broken to most readers). The card says what RSS is for, gives the feed address with a copy
// button, opens the feed in Inoreader or Feedly, and offers the email digest instead. Phones get
// it as a bottom sheet, wider screens as a card under the link. Without scripts the link still
// goes to the feed itself.
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from '../../i18n/index.js'
import { openSubscribe } from '../../subscribe.js'

const props = defineProps({ feed: { type: String, required: true } })
const { t } = useI18n()
const open = ref(false)
const copied = ref(false)
const card = ref(null)
const full = computed(() => (typeof location === 'undefined' ? props.feed : new URL(props.feed, location.origin).href))
const inoreader = computed(() => `https://www.inoreader.com/?add_feed=${encodeURIComponent(full.value)}`)
const feedly = computed(() => `https://feedly.com/i/subscription/feed%2F${encodeURIComponent(full.value)}`)

async function copy() {
  try {
    await navigator.clipboard.writeText(full.value)
  } catch {
    const field = card.value?.querySelector('input')
    field?.select()
    document.execCommand?.('copy')
  }
  copied.value = true
  setTimeout(() => { copied.value = false }, 2000)
}
function email() { open.value = false; openSubscribe('rss') }
const onKey = (e) => { if (e.key === 'Escape') open.value = false }
watch(open, async (v) => {
  if (typeof document === 'undefined') return
  if (v) { document.addEventListener('keydown', onKey); await nextTick(); card.value?.querySelector('button')?.focus() }
  else document.removeEventListener('keydown', onKey)
})
onBeforeUnmount(() => { if (typeof document !== 'undefined') document.removeEventListener('keydown', onKey) })
</script>

<template>
  <span class="rss">
    <a class="text-link" :href="feed" :aria-expanded="open" @click.prevent="open = !open">{{ t('news.rss') }}</a>
    <template v-if="open">
      <div class="rss-scrim" @click="open = false"></div>
      <div ref="card" class="rss-card" role="dialog" :aria-label="t('news.rss')">
        <div class="rss-grab" aria-hidden="true"></div>
        <div class="rss-head"><h3>{{ t('news.rss') }}</h3><button type="button" class="rss-x" :aria-label="t('news.rssClose')" @click="open = false">×</button></div>
        <p>{{ t('news.rssLead') }}</p>
        <div class="rss-url">
          <input :value="full" readonly :aria-label="t('news.rssAddress')" @focus="$event.target.select()" />
          <button type="button" @click="copy">{{ copied ? t('news.rssCopied') : t('news.rssCopy') }}</button>
        </div>
        <div class="rss-apps">
          <a :href="inoreader" target="_blank" rel="noopener">{{ t('news.rssOpenIn', { app: 'Inoreader' }) }}</a>
          <a :href="feedly" target="_blank" rel="noopener">{{ t('news.rssOpenIn', { app: 'Feedly' }) }}</a>
        </div>
        <p class="rss-mail">{{ t('news.rssMailBefore') }}<button type="button" @click="email">{{ t('news.rssMail') }}</button></p>
      </div>
    </template>
  </span>
</template>

<style>
.rss { position: relative; display: inline-flex; }
.rss-scrim { position: fixed; inset: 0; z-index: 44; background: transparent; }
.rss-card { position: absolute; inset-block-start: calc(100% + 10px); inset-inline-start: -12px; z-index: 45; inline-size: 360px; padding: 18px 18px 16px; border: 1px solid var(--rule); border-radius: var(--box, 16px); background: var(--bg); color: var(--ink); box-shadow: 0 18px 48px rgba(13, 42, 28, 0.16); text-align: start; }
.rss-grab { display: none; }
.rss-head { display: flex; align-items: center; justify-content: space-between; }
.rss-card h3 { margin: 0; font-size: 1.0625rem; font-weight: 700; }
.rss-x { inline-size: 32px; block-size: 32px; border-radius: 999px; font-size: 22px; line-height: 1; color: var(--muted); }
.rss-x:hover { background: var(--surface); color: var(--ink); }
.rss-card p { margin: 6px 0 14px; font-size: 14px; line-height: 1.6; color: var(--muted); }
.rss-url { display: flex; align-items: center; gap: 8px; padding: 5px 5px 5px 14px; border: 1px solid var(--control); border-radius: 999px; }
.rss-url input { flex: 1; min-inline-size: 0; border: 0; background: none; outline: 0; font: inherit; font-size: 13px; color: var(--ink); text-overflow: ellipsis; }
.rss-url button { flex: none; block-size: 34px; padding-inline: 14px; border-radius: 999px; background: var(--accent); color: var(--accent-ink); font-size: 13px; font-weight: 600; }
.rss-apps { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-block-start: 10px; }
.rss-apps a { display: flex; align-items: center; justify-content: center; block-size: 40px; border: 1px solid var(--ink); border-radius: 999px; font-size: 14px; font-weight: 600; color: var(--ink); text-decoration: none; }
.rss-apps a:hover { background: var(--surface); }
.rss-card .rss-mail { margin: 12px 0 0; font-size: 13px; text-align: center; }
.rss-mail button { color: var(--ink); text-decoration: underline; text-underline-offset: 3px; font: inherit; }
/* 手机：从底部升起的卡片，下面一层半透明遮罩 */
@media (max-width: 760px) {
  .rss { position: static; }
  .rss-scrim { background: rgba(13, 42, 28, 0.36); }
  .rss-card { position: fixed; inset: auto 0 0 0; inline-size: auto; padding: 10px 18px calc(22px + env(safe-area-inset-bottom)); border: 0; border-radius: 20px 20px 0 0; box-shadow: 0 -8px 32px rgba(13, 42, 28, 0.12); }
  .rss-grab { display: block; inline-size: 40px; block-size: 4px; margin: 0 auto 12px; border-radius: 4px; background: var(--control); }
}
</style>
