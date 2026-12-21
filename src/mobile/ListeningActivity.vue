<script setup lang="ts">
import { stats } from "@/i18n/locales/zh-CN.json";

const props = defineProps<{ daily: Record<string, number> }>();
const peak = computed(() => Math.max(1, ...Object.values(props.daily)));
/** 以本地自然日按周排列，与桌面聆听足迹的星期及色阶一致 */
const weeks = computed(() => {
  const first = new Date();
  first.setDate(first.getDate() - 89);
  const lead = first.getDay();
  let month = -1;
  return Array.from({ length: Math.ceil((90 + lead) / 7) }, (_, week) => {
    let label = "";
    const days = Array.from({ length: 7 }, (_, day) => {
      const i = week * 7 + day - lead;
      if (i < 0 || i >= 90) return;
      const date = new Date(first);
      date.setDate(date.getDate() + i);
      if ((i === 0 || day === 0) && month !== date.getMonth()) {
        month = date.getMonth();
        label = new Intl.DateTimeFormat("zh-CN", { month: "short" }).format(date);
      }
      return props.daily[[date.getFullYear(), date.getMonth() + 1, date.getDate()].join("-")] ?? 0;
    });
    return { label, days };
  });
});
const labels = Array.from({ length: 7 }, (_, day) =>
  new Intl.DateTimeFormat("zh-CN", { weekday: "short" }).format(new Date(2024, 0, 7 + day)),
);
/** 按当日播放数占峰值的比例显示主题色 */
function color(count: number) {
  return "rgb(var(--s-primary) / " + (count ? 0.14 + (count / peak.value) * 0.72 : 0.06) + ")";
}
</script>

<template>
  <SCard radius="xl" class="flex h-52 min-w-0 flex-col gap-3">
    <div class="flex items-baseline justify-between">
      <b class="font-semibold">{{ stats.listeningActivity }}</b>
      <span class="text-xs text-on-surface-variant/45">{{ stats.last90Days }}</span>
    </div>
    <div class="mx-auto flex flex-1 items-center gap-2 text-xs text-on-surface-variant/50">
      <div class="days">
        <div />
        <span v-for="(label, i) in labels" :key="i">{{ i % 2 ? label : "" }}</span>
      </div>
      <div class="flex gap-0.5">
        <div v-for="(week, i) in weeks" :key="i" class="days week">
          <div class="whitespace-nowrap">{{ week.label }}</div>
          <div
            v-for="(count, day) in week.days"
            :key="day"
            class="rounded-[3px]"
            :style="{ backgroundColor: count === undefined ? 'transparent' : color(count) }"
          />
        </div>
      </div>
    </div>
    <div class="flex items-center justify-center gap-2 text-xs text-on-surface-variant/50">
      {{ stats.less }}
      <div
        v-for="level in 5"
        :key="level"
        class="size-3 rounded-[3px]"
        :style="{ backgroundColor: color(Math.round((peak * level) / 5)) }"
      />
      {{ stats.more }}
    </div>
  </SCard>
</template>
<style scoped>
.days {
  display: grid;
  grid-template-rows: 1.25rem repeat(7, 13px);
  gap: 2px;
}
.week {
  width: 13px;
  grid-template-columns: 13px;
}
</style>
