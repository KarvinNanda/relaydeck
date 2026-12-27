<script setup lang="ts">
// The sign of a workspace: one filled shape in its colour. The shape says the
// same as the colour, for people who cannot tell the colours apart. It is
// always next to a name or a tooltip, so screen readers skip it.
import type { RoomTheme, ShapeName } from '../office/draw/furniture'

defineProps<{ theme: RoomTheme }>()

// No circle, square or triangle: those mean "stopped", "stop" and "needs you".
const PATHS: Record<ShapeName, string> = {
  diamond: 'M12 2 22 12 12 22 2 12Z',
  crown: 'M2 20V6l5.5 5.5L12 3l4.5 8.5L22 6v14Z',
  star: 'm12 1.5 3.2 7 7.6.8-5.7 5.1 1.6 7.5L12 18l-6.7 3.9 1.6-7.5L1.2 9.3l7.6-.8Z',
  heart: 'M12 21.5C4 15 1.5 11.5 1.5 8A5.5 5.5 0 0 1 12 5.5 5.5 5.5 0 0 1 22.5 8c0 3.5-2.5 7-10.5 13.5Z',
  hexagon: 'M7 2h10l6 10-6 10H7L1 12Z',
  drop: 'M12 1c5 7 8 10 8 14a8 8 0 0 1-16 0c0-4 3-7 8-14Z',
  bolt: 'M15 1 3 14h7l-2 9L21 9h-8Z',
  moon: 'M16 2a10 10 0 1 0 6 15A10 10 0 0 1 16 2Z',
}
</script>

<template>
  <svg class="shape" viewBox="0 0 24 24" :style="{ color: theme.color }" aria-hidden="true" focusable="false">
    <path :d="PATHS[theme.shape]" />
  </svg>
</template>

<style scoped>
.shape { flex: none; width: 14px; height: 14px; fill: currentColor; }
</style>
