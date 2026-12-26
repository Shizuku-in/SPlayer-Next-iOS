<script setup lang="ts">
import type { PersonalFmMode, PersonalFmSubMode } from "@shared/types/platform/netease";
import { MODES, SUBMODE_CATEGORIES } from "@shared/defaults/recommend";
defineProps<{ activeMode: PersonalFmMode; activeSubMode: PersonalFmSubMode; switching: boolean }>();
const emit = defineEmits<{
  mode: [mode: PersonalFmMode];
  scene: [mode: PersonalFmSubMode, label: string];
}>();
</script>
<template>
  <div class="flex flex-col gap-5 py-1">
    <div class="flex flex-col gap-2">
      <span class="text-xs font-medium text-on-surface-variant">推荐模式</span>
      <div class="grid grid-cols-2 gap-2.5">
        <SCard
          v-for="item in MODES"
          :key="item.key"
          size="small"
          variant="settings"
          hoverable
          :selected="activeMode === item.key"
          class="flex flex-col gap-0.5"
          @click="emit('mode', item.key)"
        >
          <div
            class="text-sm font-medium"
            :class="activeMode === item.key ? 'text-primary' : 'text-on-surface'"
          >
            {{ item.title }}
          </div>
          <div class="text-xs text-on-surface-variant">
            {{ item.desc }}
          </div>
        </SCard>
      </div>
    </div>

    <!-- 场景分类与标签 -->
    <div class="flex flex-col gap-3">
      <span class="text-xs font-medium text-on-surface-variant">场景与风格</span>

      <div class="flex flex-col gap-4 max-h-[300px] overflow-y-auto pr-1">
        <div v-for="cat in SUBMODE_CATEGORIES" :key="cat.category" class="flex flex-col gap-2">
          <span class="text-xs text-on-surface-variant/60 font-medium px-0.5">
            {{ cat.category }}
          </span>
          <div class="flex flex-wrap gap-2">
            <STag
              v-for="sub in cat.items"
              :key="sub.key"
              round
              size="medium"
              :type="
                activeMode === 'SCENE_RCMD' && activeSubMode === sub.key ? 'primary' : 'default'
              "
              :variant="
                activeMode === 'SCENE_RCMD' && activeSubMode === sub.key ? 'filled' : 'soft'
              "
              class="cursor-pointer"
              :class="switching ? 'opacity-70 pointer-events-none' : ''"
              @click="emit('scene', sub.key, sub.label)"
            >
              {{ sub.label }}
            </STag>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
