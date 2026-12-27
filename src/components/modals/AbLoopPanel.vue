<script setup lang="ts">
import type { AbLoopAction, AbLoopState } from "@shared/types/abLoop";
import { formatTimeWithDeci } from "@/utils/time";

const props = defineProps<{
  loop: AbLoopState;
  label: (key: keyof typeof import("@/i18n/locales/zh-CN.json").abLoop) => string;
}>();
const emit = defineEmits<{ action: [action: AbLoopAction, delta?: number] }>();
const points = [
  { key: "pointA", set: "setA", nudge: "nudgeA", clear: "clearA" },
  { key: "pointB", set: "setB", nudge: "nudgeB", clear: "clearB" },
] as const;
const complete = computed(() => props.loop.pointA !== null && props.loop.pointB !== null);
const invalid = computed(() => complete.value && props.loop.pointB! <= props.loop.pointA!);

/** 未标记时保持时间列的宽度 */
function formatPoint(ms: number | null) {
  return ms === null ? "--:--.-" : formatTimeWithDeci(ms);
}
</script>

<template>
  <div class="flex flex-col gap-4">
    <div class="flex items-center justify-between">
      <div class="flex flex-col">
        <span class="text-sm text-on-surface">{{ label("enable") }}</span>
        <span class="text-xs text-on-surface-variant/70">{{ label("enableTip") }}</span>
      </div>
      <SSwitch
        :aria-label="label('enable')"
        :model-value="loop.enable"
        :disabled="!complete || invalid"
        @update:model-value="emit('action', $event ? 'enable' : 'disable')"
      />
    </div>
    <SCard v-for="point in points" :key="point.key" class="flex flex-col gap-2 p-3">
      <div class="flex items-baseline justify-between">
        <span class="text-sm text-on-surface">{{ label(point.key) }}</span>
        <span class="text-base text-primary tabular-nums font-semibold">
          {{ formatPoint(loop[point.key]) }}
        </span>
      </div>
      <div class="flex flex-wrap gap-1.5" role="group" :aria-label="label(point.key)">
        <SButton size="small" variant="secondary" @click="emit('action', point.set)">
          {{ label("setCurrent") }}
        </SButton>
        <SButton
          v-for="step in [-100, 100]"
          :key="step"
          size="small"
          variant="tertiary"
          :disabled="loop[point.key] === null"
          @click="emit('action', point.nudge, step)"
        >
          {{ label(step < 0 ? "minus" : "plus") }}
        </SButton>
        <SButton
          size="small"
          variant="ghost"
          :disabled="loop[point.key] === null"
          @click="emit('action', point.clear)"
        >
          {{ label("clear") }}
        </SButton>
      </div>
    </SCard>
    <div v-if="invalid" class="text-xs text-amber-500 px-1" role="alert">
      {{ label("warningBLessThanA") }}
    </div>
  </div>
</template>
