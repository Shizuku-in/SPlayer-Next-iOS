<script setup lang="ts">
import { useLyricSelection } from "@/composables/useLyricSelection";
import { player } from "@/i18n/locales/zh-CN.json";
import { send, useMobile } from "./store";

const emit = defineEmits<{ close: [] }>();
const m = useMobile();
const t = player.copyLyric;
// 打开时固定内容，避免晚到的逐字歌词改变已选行
const lines = m.parsed?.lines ?? [];
const raw = m.lyric;
const song = m.current!;
const {
  displayLyrics,
  selectedFilters,
  selectedLines,
  showTranslation,
  showRomaji,
  suffix,
  pickedSet,
  isAllSelected,
  toggleLine,
  selectAll,
  invertSelection,
  formatSelection,
} = useLyricSelection(
  () => lines,
  () => song,
  () => raw,
);
selectAll(true);
const filters = [
  ...(displayLyrics.value.some((line) => line.translation) ? ["translation" as const] : []),
  ...(displayLyrics.value.some((line) => line.romaji) ? ["romaji" as const] : []),
  "emptyLine",
  "songName",
  "artist",
] as const;

/** 只在用户明确点击时交给当前页面的原生剪贴板 */
function copy(text: string) {
  if (!text.trim()) return m.notice(t.empty);
  send({ type: "copyLyrics", entryId: song.entryId!, text });
  emit("close");
}
</script>

<template>
  <div class="copy-lyrics flex flex-col gap-2 min-h-0">
    <div class="selection flex flex-col min-h-18 max-h-[38dvh] overflow-y-auto overscroll-contain">
      <SCheckbox
        v-for="line in displayLyrics"
        :key="line.index"
        :checked="pickedSet.has(line.index)"
        class="w-full! shrink-0 min-h-11 py-1.5 rounded-md"
        @update:checked="toggleLine(line.index, $event)"
      >
        <span class="flex flex-col gap-0.5 leading-snug wrap-anywhere">
          <span v-if="line.text" class="text-sm text-on-surface">{{ line.text }}</span>
          <span v-if="showTranslation && line.translation" class="text-xs text-on-surface/60">
            {{ line.translation }}
          </span>
          <span v-if="showRomaji && line.romaji" class="text-xs italic text-on-surface/45">
            {{ line.romaji }}
          </span>
        </span>
      </SCheckbox>
    </div>
    <div class="actions flex flex-col gap-2 shrink-0">
      <div class="filters flex flex-col border-t border-outline-variant/30 pt-3">
        <span v-if="suffix" class="text-right text-xs text-on-surface/50 truncate">
          {{ suffix }}
        </span>
        <span class="text-xs text-on-surface/50">{{ t.contentLabel }}</span>
        <SCheckboxGroup v-model:value="selectedFilters" size="small" class="gap-y-0!">
          <SCheckbox
            v-for="filter in filters"
            :key="filter"
            :value="filter"
            :label="t[filter]"
            class="min-h-11"
          />
        </SCheckboxGroup>
      </div>
      <div class="flex items-center gap-3">
        <small class="mr-auto text-white/60 tabular-nums">
          {{ t.selected.replace("{n}", String(selectedLines.length)) }}
        </small>
        <button @click="selectAll(!isAllSelected)">
          {{ isAllSelected ? t.deselectAll : t.selectAll }}
        </button>
        <button @click="invertSelection">{{ t.invert }}</button>
      </div>
      <div class="flex gap-3">
        <SButton class="flex-1" type="cover" variant="secondary" round @click="copy(raw)">
          {{ t.copyRaw }}
        </SButton>
        <SButton
          class="flex-1"
          type="primary"
          round
          :disabled="!selectedLines.length"
          @click="copy(formatSelection())"
        >
          {{ t.copy }}
        </SButton>
      </div>
    </div>
  </div>
</template>

<style scoped>
@media (min-width: 540px) and (orientation: landscape) {
  .copy-lyrics {
    flex-direction: row;
    gap: 24px;
  }
  .selection {
    flex: 1;
    max-height: 52dvh;
  }
  .actions {
    width: 47%;
    justify-content: center;
  }
  .filters {
    border: 0;
    padding: 0;
  }
}
</style>
