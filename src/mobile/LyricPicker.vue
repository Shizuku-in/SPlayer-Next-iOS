<script setup lang="ts">
import { parseLyric, detectFormat } from "lyric-kit";
import {
  ALL_PLATFORMS,
  PLATFORM_SHORT_NAME,
  isPlatform,
  type Platform,
} from "@shared/types/platform";
import type { MobileTrack } from "@shared/types/mobile";
import { player, mobile, common } from "@/i18n/locales/zh-CN.json";
import { api } from "../../ios/bridge";
import { send, time, useMobile } from "./store";
const m = useMobile();
const emit = defineEmits<{ close: [] }>();
const t = player.lyricMatch;
const entryId = m.current!.entryId!;
const query = ref(m.current!.title.slice(0, 120));
const source = ref<Platform>(isPlatform(m.current?.source) ? m.current.source : "netease");
const tabs = ALL_PLATFORMS.map((key) => ({ key, label: PLATFORM_SHORT_NAME[key] }));
const results = shallowRef<MobileTrack[]>();
const index = ref(-1);
const text = ref("");
const busy = ref(false);
const error = ref("");
const offset = computed(() => m.state?.offsetMs ?? 0);
let request = "";
let search = "";
const preview = computed(() => {
  if (!text.value) return "";
  try {
    const { lines } = parseLyric(text.value, { format: detectFormat(text.value) });
    return (
      lines.map((line) => line.words.map((word) => word.word).join("")).join("\n") || text.value
    );
  } catch {
    return text.value;
  }
});
const off = api.subscribe((event) => {
  if (event.type !== "lyricChoice" || event.request !== request || event.entryId !== entryId)
    return;
  busy.value = false;
  if (event.error) error.value = event.error;
  else if (event.items) results.value = event.items;
  else if (event.text) text.value = event.text;
  else emit("close");
});
onUnmounted(() => {
  off();
  send({ type: "lyricCancel", entryId });
});
/** 只在用户主动搜索时发送关键词，预览和确认绑定这次搜索 */
function find() {
  if (!query.value.trim()) return;
  index.value = -1;
  results.value = undefined;
  text.value = error.value = "";
  request = search = api.request(crypto.getRandomValues(new Uint32Array(1))[0]);
  busy.value = true;
  send({ type: "lyricSearch", request, source: source.value, entryId, query: query.value.trim() });
}
/** 预览不替换播放中的歌词，二次确认后生效 */
function choose(i: number, apply = false) {
  index.value = i;
  request = api.request(crypto.getRandomValues(new Uint32Array(1))[0]);
  if (!apply) text.value = "";
  error.value = "";
  busy.value = true;
  send({ type: apply ? "lyricApply" : "lyricPreview", request, search, entryId, index: i });
}
/** 沿用桌面正值提前和每次 500 毫秒的规则 */
function adjust(value: number) {
  if (Number.isFinite(value))
    send({
      type: "offset",
      entryId,
      offsetMs: Math.max(-60000, Math.min(60000, Math.round(value))),
    });
}
</script>
<template>
  <div class="flex flex-col gap-3">
    <div class="flex items-center justify-between">
      <b>{{ player.lyricOffset.title }}</b>
      <button class="text-sm" @click="adjust(0)">{{ common.reset }}</button>
    </div>
    <div class="flex gap-3 items-center justify-between">
      <SButton
        type="cover"
        variant="secondary"
        circle
        :size="44"
        :aria-label="mobile.playback.later"
        @click="adjust(offset - 500)"
      >
        <template #icon><IconLucideMinus /></template>
      </SButton>
      <input
        class="text-center tabular-nums min-w-0 w-30"
        :value="offset"
        type="number"
        min="-60000"
        max="60000"
        :aria-label="player.lyricOffset.title"
        @change="adjust(Number(($event.target as HTMLInputElement).value))"
      />
      <SButton
        type="cover"
        variant="secondary"
        circle
        :size="44"
        :aria-label="mobile.playback.earlier"
        @click="adjust(offset + 500)"
      >
        <template #icon><IconLucidePlus /></template>
      </SButton>
    </div>
    <p class="text-center text-sm text-white/60">{{ player.lyricOffset.hint }}</p>
    <div class="flex items-center justify-between mt-1">
      <b>{{ t.title }}</b>
      <button
        v-if="m.state?.match"
        class="text-sm"
        @click="
          send({ type: 'lyricRestore', entryId });
          emit('close');
        "
      >
        {{ t.restoreAuto }}
      </button>
    </div>
    <small v-if="m.state?.match" class="truncate">{{ m.state.match }}</small>
    <STabs
      :model-value="source"
      type="segment"
      round
      :tabs="tabs"
      @update:model-value="
        source = $event as Platform;
        find();
      "
    />
    <form class="search" @submit.prevent="find">
      <input v-model="query" type="search" maxlength="120" :placeholder="t.searchPlaceholder" />
      <button :aria-label="t.search" :disabled="!query.trim()"><IconLucideSearch /></button>
    </form>
    <p v-if="error" role="alert">{{ error }}</p>
    <SLoading v-if="busy" class="size-7 mx-auto" />
    <template v-if="text">
      <div class="flex justify-between items-center">
        <button
          @click="
            text = '';
            index = -1;
          "
        >
          <IconLucideChevronLeft />
          {{ results?.[index].title }}
        </button>
        <SButton
          type="cover"
          variant="secondary"
          round
          :disabled="busy"
          @click="choose(index, true)"
        >
          {{ t.apply }}
        </SButton>
      </div>
      <p class="whitespace-pre-line text-center leading-8">{{ preview }}</p>
    </template>
    <template v-else-if="results">
      <p v-if="!results.length">{{ t.noResults }}</p>
      <button
        v-for="(item, i) in results"
        :key="item.id"
        class="text-left"
        :disabled="busy"
        @click="choose(i)"
      >
        <span class="label min-w-0 flex-1">
          <b>{{ item.title }}</b>
          <small>{{ item.artist }}</small>
        </span>
        <small>{{ time(item.duration) }}</small>
        <IconLucideChevronRight />
      </button>
    </template>
  </div>
</template>
