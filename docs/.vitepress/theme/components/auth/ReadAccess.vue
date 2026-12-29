<script setup>
import { auth } from '../../auth.js'
import { useI18n } from '../../i18n/index.js'
import LoginForm from './LoginForm.vue'

defineProps({ kind: { type: String, required: true } })
const { t } = useI18n()
</script>

<template>
  <section class="read-access" :aria-label="t(`auth.read_${kind}`)">
    <LoginForm v-if="!auth.dialog" :title="t(`auth.read_${kind}`)" :lead="t(`auth.prompt_${kind}`)" />
  </section>
</template>

<style scoped>
.read-access {
  display: grid;
  place-items: start center;
  min-height: 350px;
  margin-block: 32px 16px;
  padding: clamp(32px, 6vh, 68px) 0;
  border-top: 1px solid var(--rule);
}
.read-access :deep(.lf) { max-width: 400px; }
</style>
