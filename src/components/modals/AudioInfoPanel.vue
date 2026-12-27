<script setup lang="ts">
interface InfoItem {
  label: string;
  value: string;
  colSpan?: boolean;
}

defineProps<{
  coreCards: InfoItem[];
  sections: { title: string; items: InfoItem[] }[];
}>();
</script>

<template>
  <div class="flex flex-col gap-4">
    <div class="grid grid-cols-4 gap-2">
      <SCard
        v-for="card in coreCards"
        :key="card.label"
        size="small"
        radius="lg"
        variant="settings"
        class="flex flex-col items-center justify-center text-center"
      >
        <span class="text-xs text-on-surface-variant truncate w-full">
          {{ card.label }}
        </span>
        <span class="text-sm font-semibold text-on-surface tabular-nums mt-0.5 truncate w-full">
          {{ card.value }}
        </span>
      </SCard>
    </div>
    <!-- 分组参数信息 -->
    <section v-for="section in sections" :key="section.title" class="flex flex-col gap-2">
      <div class="flex items-center gap-1.5">
        <span class="w-1 h-3 rounded-full bg-primary" />
        <h4 class="text-sm font-semibold text-on-surface tracking-wide">
          {{ section.title }}
        </h4>
      </div>
      <div class="grid grid-cols-2 gap-x-4 gap-y-2 text-xs text-on-surface-variant">
        <div
          v-for="item in section.items"
          :key="item.label"
          class="flex items-center gap-2 min-w-0"
          :class="item.colSpan && 'col-span-2'"
        >
          <span class="shrink-0 text-on-surface-variant">{{ item.label }}</span>
          <span class="text-on-surface font-medium truncate" :title="item.value">
            {{ item.value }}
          </span>
        </div>
      </div>
    </section>
  </div>
</template>
