<script setup lang="ts">
// The form that adds a workspace. The parent decides where it sits and
// removes it on close.
import { computed, onMounted, reactive, ref } from 'vue'
import { api, ApiError } from '../api'
import { store } from '../stores/state'
import { nameError } from './AddFolderDialog.vue'
import Icon from './Icon.vue'

const emit = defineEmits<{ close: [] }>()

const form = reactive({ name: '', touched: false, submitted: false, sending: false, error: '' })
const input = ref<HTMLInputElement | null>(null)
const nameErr = computed(() => (form.touched || form.submitted ? nameError(form.name) : ''))

onMounted(() => input.value?.focus())

async function add(): Promise<void> {
  form.submitted = true
  form.error = ''
  if (nameError(form.name)) {
    input.value?.focus()
    return
  }
  form.sending = true
  try {
    await api('POST', '/api/workspaces', { name: form.name })
    await store.refresh()
    emit('close')
  } catch (e) {
    form.error = e instanceof ApiError ? e.message : 'Something went wrong. Try again.'
  } finally {
    form.sending = false
  }
}
</script>

<template>
  <form class="ws-form" novalidate @submit.prevent="add">
    <label for="new-ws">Workspace name</label>
    <input
      id="new-ws"
      ref="input"
      v-model.trim="form.name"
      type="text"
      autocomplete="off"
      spellcheck="false"
      placeholder="e.g. game-lounge"
      :aria-invalid="nameErr ? 'true' : undefined"
      :aria-describedby="nameErr ? 'new-ws-err' : undefined"
      @blur="form.touched = true"
      @keydown.esc="emit('close')"
    >
    <p v-if="nameErr" id="new-ws-err" class="err">{{ nameErr }}</p>
    <p v-if="form.error" class="srv-err" role="alert"><Icon name="attn" /><span>{{ form.error }}</span></p>
    <div class="acts">
      <button class="btn" type="button" @click="emit('close')">Cancel</button>
      <button class="btn btn-primary" type="submit" :disabled="form.sending"><Icon name="plus" />Add</button>
    </div>
  </form>
</template>

<style scoped>
.ws-form { display: grid; gap: var(--s-2); }
.ws-form label { font-weight: 600; }
.ws-form p { margin: 0; }
.ws-form input {
  height: var(--control-h); width: 100%; min-width: 0; padding: 0 var(--s-4);
  background: var(--bg); border: 1px solid var(--border); border-radius: var(--r);
}
.ws-form input::placeholder { color: var(--text-muted); }
.ws-form input[aria-invalid="true"] { border-color: var(--red); }
.err { color: var(--red); }
.srv-err {
  display: flex; gap: var(--s-3); align-items: flex-start;
  padding: var(--s-3) var(--s-4); border-radius: var(--r-sm);
  border: 1px solid var(--red-line); background: var(--red-tint); color: var(--red); overflow-wrap: anywhere;
}
.srv-err .i { margin-top: 2px; }
.acts { display: flex; justify-content: flex-end; gap: var(--s-4); margin-top: var(--s-2); }
.btn:disabled { opacity: .6; cursor: default; }

@media (max-width: 767px) {
  .ws-form input { height: var(--touch-h); font-size: 16px; }
  .acts .btn { flex: 1; justify-content: center; }
}
</style>
