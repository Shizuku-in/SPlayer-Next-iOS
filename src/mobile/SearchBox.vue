<script setup lang="ts">
import { common, mobile, nav, search } from "@/i18n/locales/zh-CN.json";
import type { MobileSuggestion, MobileTarget } from "@shared/types/mobile";
import { PLATFORM_SHORT_NAME, type Platform } from "@shared/types/platform";
import { api } from "../../ios/bridge";
import { send, useMobile } from "./store";

const props = defineProps<{ source: Platform }>();
const emit = defineEmits<{ submit: []; open: [item: MobileTarget] }>();
const word = defineModel<string>({ required: true });
const m = useMobile();
const input = ref<HTMLInputElement>();
const confirm = ref(false);
const items = shallowRef<MobileSuggestion[]>([]);
const history = computed(() => m.state?.searchHistory ?? []);
const kinds = ["song", "artist", "album", "playlist"] as const;
const sections = computed(() =>
  kinds
    .map((kind) => ({ kind, items: items.value.filter((t) => t.kind === kind) }))
    .filter((s) => s.items.length),
);
let request = "";
const off = api.subscribe((event) => {
  if (event.type === "suggestions" && event.request === request) items.value = event.items;
});
onUnmounted(off);
watch(
  [word, () => props.source, () => m.query, () => m.state?.accountRevision],
  ([value, source], _, cleanup) => {
    items.value = [];
    confirm.value = false;
    const query = value.trim();
    if (!query || query === m.query) return;
    const timer = setTimeout(() => {
      request = api.request(crypto.getRandomValues(new Uint32Array(1))[0]);
      send({ type: "suggest", source, query, request });
    }, 320);
    cleanup(() => {
      clearTimeout(timer);
      if (request) send({ type: "suggest", source, query: "", request });
      request = "";
    });
  },
);
/** 只记录确认搜索或选中的建议，切换页签与联想请求不会写入历史 */
function submit(value = word.value, item?: MobileSuggestion) {
  input.value?.blur();
  const submitted = value.trim().slice(0, 120);
  items.value = [];
  if (submitted) send({ type: "searchHistory", action: "add", word: submitted });
  if (item && item.kind !== "song" && item.id) {
    emit("open", { source: props.source, kind: item.kind, id: item.id, title: item.title });
    return;
  }
  word.value = submitted;
  if (item) m.category = "song";
  emit("submit");
}
</script>
<template>
  <form class="search" @submit.prevent="submit()">
    <input
      ref="input"
      v-model="word"
      maxlength="120"
      type="search"
      enterkeyhint="search"
      :placeholder="mobile.search"
      :aria-label="'搜索 ' + PLATFORM_SHORT_NAME[source]"
    />
    <button :aria-label="common.search"><IconLucideSearch /></button>
  </form>
  <Transition name="fade" mode="out-in">
    <div v-if="!word.trim() && history.length" class="search-history mt-3 flex flex-col gap-2">
      <div class="flex items-center justify-between">
        <div class="flex items-center gap-1.5 text-sm font-medium text-primary">
          <IconLucideHistory class="size-4" />
          {{ confirm ? nav.searchHistoryClearConfirm : nav.searchSection.history }}
        </div>
        <button v-if="!confirm" :aria-label="mobile.list.clearHistory" @click="confirm = true">
          <IconLucideTrash2 />
        </button>
        <template v-else>
          <button @click="confirm = false">{{ common.cancel }}</button>
          <button
            class="text-red-500"
            @click="
              send({ type: 'searchHistory', action: 'clear', word: '' });
              confirm = false;
            "
          >
            {{ common.confirm }}
          </button>
        </template>
      </div>
      <div class="flex flex-wrap gap-1.5">
        <STag
          v-for="term in history"
          :key="term"
          type="default"
          size="large"
          round
          closable
          class="max-w-50 cursor-pointer transition-colors duration-200"
          @click="submit(term)"
          @close="send({ type: 'searchHistory', action: 'remove', word: term })"
        >
          <span class="truncate">{{ term }}</span>
        </STag>
      </div>
    </div>
    <div v-else-if="items.length" class="suggestions mt-3">
      <section v-for="section in sections" :key="section.kind" class="flex flex-col gap-1.5 mb-3">
        <div class="px-2 flex items-center gap-1.5 text-sm font-medium text-primary">
          <IconLucideMusic v-if="section.kind === 'song'" />
          <IconLucideMic v-else-if="section.kind === 'artist'" />
          <IconLucideDisc3 v-else-if="section.kind === 'album'" />
          <IconLucideListMusic v-else />
          {{ search.tabs[`${section.kind}s`] }}
        </div>
        <button
          v-for="(item, i) in section.items"
          :key="i"
          class="px-2 text-left rounded-lg active:bg-on-surface/5 transition-colors duration-200"
          @click="submit(item.title, item)"
        >
          <span class="flex-1 min-w-0 flex flex-col leading-tight">
            <span class="truncate text-sm text-on-surface">{{ item.title }}</span>
            <span v-if="item.subtitle" class="truncate text-xs text-on-surface-variant">
              {{ item.subtitle }}
            </span>
          </span>
          <IconLucideArrowUpLeft class="text-on-surface-variant" />
        </button>
      </section>
    </div>
  </Transition>
</template>
<style scoped>
.suggestions svg,
.search-history svg {
  width: 16px;
  height: 16px;
}
.search-history :deep(.s-button) {
  min-width: 28px;
  min-height: 28px;
}
</style>
