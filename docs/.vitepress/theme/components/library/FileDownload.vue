<script setup>
// The download button of a sell-side report or a file of reproduction code (PdfReader, CodeViewer).
// Pressing it first asks the server what it would do today (fileQuota.mjs): free, then it
// downloads at once; past the free ones, a short note under the button says how many points
// this one costs and how many are left, and downloads only when the reader says yes; at the
// daily most, it says so. When the site cannot tell (an older service, offline), it just downloads.
// `reason` opens the note straight away: the server sent the reader back here (?limit=…).
import { onMounted, ref, watch } from 'vue'
import { useI18n } from '../../i18n/index.js'
import { askQuota, downloadHref, saveFile } from './fileQuota.mjs'

const props = defineProps({
  url: { type: String, required: true },
  name: { type: String, default: '' },
  btnClass: { type: String, default: '' },
  label: { type: String, default: '' },
  reason: { type: String, default: '' },
})
const { t, link } = useI18n()
const note = ref(null) // { kind: confirm | no_points | download_cap, quota }
const busy = ref(false)

async function show(kind) {
  const quota = await askQuota(props.url)
  const now = quota?.file?.download
  // The server's answer wins over the reason the address came with (a new day, points given meanwhile).
  if (quota && now === 'free') { note.value = null; return false }
  note.value = { kind: now || kind, quota }
  return true
}
async function press(event) {
  event.preventDefault()
  if (busy.value) return
  busy.value = true
  try {
    const quota = await askQuota(props.url)
    const kind = quota?.file?.download
    if (!quota || kind === 'free') { note.value = null; saveFile(downloadHref(props.url), props.name); return }
    note.value = { kind, quota }
  } finally { busy.value = false }
}
function pay() {
  note.value = null
  saveFile(downloadHref(props.url, true), props.name)
}
// In the browser only: the build renders this page too.
const follow = (r) => { if (r && r !== 'read_cap') show(r) }
onMounted(() => follow(props.reason))
watch(() => props.reason, follow)

const text = (n) => {
  const q = n.quota || {}
  const values = { free: q.free_per_day ?? 5, cost: q.cost ?? 5, balance: q.balance ?? 0, n: q.downloads ?? q.download_per_day ?? 30 }
  return t(n.kind === 'confirm' ? 'resources.fqConfirm' : n.kind === 'no_points' ? 'resources.fqNoPoints' : 'resources.fqCap', values)
}
// One sentence a line, so no line breaks off in the middle of one.
const lines = (n) => text(n).split(/(?<=。)|(?<=\.)\s+/).map((s) => s.trim()).filter(Boolean)
</script>

<template>
  <span class="fq">
    <a :class="btnClass" :href="downloadHref(url)" :download="name || undefined" :aria-busy="busy || undefined" @click="press">{{ label || t('resources.rdDownload') }}</a>
    <span v-if="note" class="fq-note" role="status">
      <span class="fq-text"><span v-for="(s, i) in lines(note)" :key="i" class="fq-line">{{ s }}</span></span>
      <span class="fq-acts">
        <button v-if="note.kind === 'confirm'" type="button" class="fq-btn" @click="pay">{{ t('resources.fqPay', { cost: note.quota?.cost ?? 5 }) }}</button>
        <a v-else-if="note.kind === 'download_cap'" class="fq-btn" :href="link('/contact')">{{ t('resources.fqContact') }}</a>
        <button type="button" class="fq-btn" @click="note = null">{{ note.kind === 'confirm' ? t('resources.fqCancel') : t('resources.fqOk') }}</button>
      </span>
    </span>
  </span>
</template>

<style>
.fq { position: relative; display: inline-flex; }
/* 按钮下方的一小块说明：整圈细边框，不加阴影和色条；两个按钮同底色并排，中间留缝 */
.fq-note { position: absolute; inset-block-start: calc(100% + 8px); inset-inline-end: 0; z-index: 30; inline-size: max-content; max-inline-size: min(340px, calc(100vw - 32px));
  display: flex; flex-direction: column; gap: 10px; padding: 12px 14px; background: var(--bg); color: var(--ink); border: 1px solid var(--control); border-radius: 8px;
  font-size: 0.8125rem; line-height: 1.6; text-align: start; white-space: normal; }
.fq-line { display: block; }
.fq-acts { display: flex; gap: 6px; flex-wrap: wrap; }
.fq .fq-btn { display: inline-flex; align-items: center; block-size: 30px; padding-inline: 12px; border: 1px solid var(--control); border-radius: 6px; background: var(--bg); color: var(--ink);
  font: inherit; font-size: 0.8125rem; cursor: pointer; text-decoration: none; }
.fq .fq-btn:hover { border-color: var(--ink); }
</style>
