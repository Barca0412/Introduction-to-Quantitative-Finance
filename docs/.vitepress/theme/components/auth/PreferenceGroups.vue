<script setup>
import { Check } from 'lucide-vue-next'
import { useI18n } from '../../i18n/index.js'
import { toggleGroup } from './preferences.mjs'
defineProps({ groups: Array })
const picks = defineModel({ type: Array, required: true })
const { code, pick } = useI18n()
const all = group => group.items.every(s=>picks.value.includes(s.id))
</script>

<template>
  <div class="preferences">
    <fieldset v-for="group in groups" :key="group.id" :data-group="group.id">
      <legend>{{ group[code] }}</legend>
      <button class="select-group" type="button" :aria-label="group[code] + ' ' + (all(group) ? pick('取消全选','Clear') : pick('全选','Select all'))" @click="picks=toggleGroup(picks,group)">
        {{ all(group) ? pick('取消全选','Clear') : pick('全选','Select all') }}
      </button>
      <div>
        <label v-for="item in group.items" :key="item.id">
          <input type="checkbox" v-model="picks" :value="item.id">
          <span><Check :size="14" aria-hidden="true"/>{{ item[code] }}</span>
        </label>
      </div>
    </fieldset>
  </div>
</template>

<style scoped>
.preferences fieldset { min-width:0; padding:0; margin:18px 0 0; border:0; position:relative; }
.preferences legend { padding:0 5.3em 0 0; font-size:14px; font-weight:600; }
.select-group { position:absolute; right:0; top:-27px; font-size:13px; color:var(--muted); line-height:26px; }
.select-group:hover { color:var(--ink); text-decoration:underline; }
.select-group::after { content:''; position:absolute; inset:-6px -6px; }
.preferences fieldset>div { display:flex; flex-wrap:wrap; gap:7px; margin-top:8px; }
.preferences label { position:relative; cursor:pointer; }
.preferences input { position:absolute; width:1px; height:1px; opacity:0; }
.preferences span { display:inline-flex; align-items:center; justify-content:center; gap:5px; border:1px solid var(--rule); border-radius:8px; padding:7px 12px; min-height:36px; color:var(--muted); font:400 14px/1.4 var(--font); }
.preferences label:hover span { border-color:var(--ink); }
.preferences input:not(:checked) + span svg { display:none; }
.preferences input:not(:checked) + span { padding-inline:20px; }
.preferences span { padding-inline:8px 13px; }
@media(max-width:540px){ .preferences fieldset>div { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); } .preferences span { width:100%; height:100%; } }
.preferences input:focus-visible + span { outline:2px solid var(--ink); outline-offset:2px; }
.preferences input:checked + span { background:var(--ink); color:var(--bg); border-color:var(--ink); }
@media(max-width:540px) { .preferences span,.preferences input:not(:checked) + span { min-height:40px; padding:7px 8px; } }
</style>
