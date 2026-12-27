<script setup lang="ts">
import { send, time, useMobile } from "./store";

defineProps<{ mini?: boolean }>();
const m = useMobile();
const seeking = ref<number>();
const duration = computed(() => m.state?.duration ?? 0);
const position = computed(() => seeking.value ?? m.position);
const remaining = ref(false);
const markers = computed(() => {
  const loop = m.state?.abLoop;
  if (!loop || !duration.value) return [];
  return [loop.pointA, loop.pointB].filter((ms) => ms !== null);
});

/** 拖动时只预览时间，原生滑块保留辅助功能和键盘操作 */
function seek() {
  if (seeking.value !== undefined) send({ type: "seek", position: seeking.value });
  seeking.value = undefined;
}
</script>

<template>
  <div v-if="mini" class="progress" aria-hidden="true">
    <SSlider :model-value="m.position" :max="duration" :track-height="3" hide-thumb />
  </div>
  <div v-else class="timeline">
    <button @click="remaining = !remaining">{{ time(position) }}</button>
    <div class="scrub">
      <SSlider
        cover
        aria-hidden="true"
        :model-value="position"
        :max="duration"
        :always-show-thumb="seeking !== undefined"
      />
      <span
        v-for="(ms, index) in markers"
        :key="index"
        class="marker"
        aria-hidden="true"
        :style="{ left: (ms / duration) * 100 + '%' }"
      />
      <input
        type="range"
        aria-label="播放进度"
        :aria-valuetext="time(position)"
        min="0"
        :max="Math.max(1, duration)"
        :value="position"
        :disabled="!duration"
        @input="seeking = Number(($event.target as HTMLInputElement).value)"
        @change="seek"
        @pointercancel="seeking = undefined"
      />
    </div>
    <button @click="remaining = !remaining">
      {{ remaining ? "−" + time(duration - position) : time(duration) }}
    </button>
  </div>
</template>

<style scoped>
.marker {
  position: absolute;
  pointer-events: none;
  width: 2px;
  height: 12px;
  border-radius: 1px;
  background: rgb(var(--s-cover));
  transform: translateX(-50%);
}
</style>
