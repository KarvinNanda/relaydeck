<script setup lang="ts">
// Shown when the Office code cannot be loaded, for example after relaydeck
// was updated while this page stayed open.
import { prefs } from '../stores/prefs'
</script>

<template>
  <div class="failed" role="alert">
    <p>The Office could not be loaded. Reload the page to try again.</p>
    <button class="btn btn-primary" type="button" @click="prefs.view = 'panels'">Open Panels</button>
  </div>
</template>

<style scoped>
.failed { height: 100%; display: grid; place-content: center; justify-items: center; gap: var(--s-6); padding: var(--gutter-mobile); text-align: center; }
.failed p { margin: 0; }
</style>
