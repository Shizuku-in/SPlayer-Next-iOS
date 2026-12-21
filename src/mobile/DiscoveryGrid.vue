<script setup lang="ts">
import CoverCard from "@/components/list/CoverCard.vue";
import type { MobileCard, MobileTarget } from "@shared/types/mobile";

defineProps<{ items: MobileCard[]; strip?: boolean }>();
defineEmits<{ open: [target: MobileTarget] }>();
</script>

<template>
  <div class="discovery-grid" :class="{ strip }">
    <CoverCard
      v-for="(item, i) in items"
      :key="item.kind + item.id + ':' + i"
      :item="item"
      :type="item.kind === 'artist' ? 'artist' : 'default'"
      role="button"
      tabindex="0"
      :aria-label="item.title"
      @click="$emit('open', item)"
      @keydown.enter="$emit('open', item)"
    />
  </div>
</template>

<style scoped>
.discovery-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(132px, 45%), 1fr));
  gap: 16px;
}
.discovery-grid > * {
  min-width: 0;
}
.strip {
  grid-template-columns: none;
  grid-auto-flow: column;
  grid-auto-columns: clamp(114px, 34vw, 168px);
  overflow-x: auto;
  overscroll-behavior-x: contain;
  scroll-snap-type: x proximity;
  scroll-padding-inline: 20px;
  margin-inline: -20px;
  padding-inline: 20px;
  scrollbar-width: none;
}
.strip::-webkit-scrollbar {
  display: none;
}
.strip > * {
  scroll-snap-align: start;
}
@media (hover: none) {
  .discovery-grid :deep([data-cover-action]) {
    display: none;
  }
  .discovery-grid :deep(.cover-card-image) {
    transform: none;
    filter: none;
  }
  .discovery-grid > *:active :deep(.cover-card-image) {
    transform: scale(1.08);
    filter: brightness(0.8);
  }
}
</style>
