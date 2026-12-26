<script setup lang="ts">
import CommentList from "@/components/modals/CommentList.vue";
import { comments as t, common, mobile } from "@/i18n/locales/zh-CN.json";
import type { CommentTarget, MobileTrack } from "@shared/types/mobile";
import type { CommentTab, MusicCommentPage } from "@shared/types/comment";
import {
  ALL_PLATFORMS,
  PLATFORM_SHORT_NAME,
  isPlatform,
  type Platform,
} from "@shared/types/platform";
import { api } from "../../ios/bridge";
import { send, useMobile } from "./store";

const props = defineProps<{ song: MobileTrack; target: CommentTarget }>();
const emit = defineEmits<{ close: [] }>();
const m = useMobile();
const source = ref<Platform>(isPlatform(props.song.source) ? props.song.source : "netease");
const tab = ref<CommentTab>("hot");
const tabs = computed(() =>
  (source.value === "kugou" ? ["hot" as const] : (["hot", "new"] as const)).map((key) => ({
    key,
    label: t[key],
  })),
);
const page = shallowRef<MusicCommentPage>();
const pages = computed(() =>
  page.value ? Math.max(1, Math.ceil(page.value.total / page.value.limit)) : 1,
);
const busy = ref(false);
const error = ref(false);
const list = ref<HTMLElement>();
const cursors = new Map<number, string>();
let number = 1;
const request = ref("");
const unsubscribe = api.subscribe((event) => {
  if (event.type !== "comments" || event.request !== request.value) return;
  busy.value = false;
  error.value = !event.data;
  if (!event.data) return;
  page.value = event.data;
  if (event.data.nextCursor) cursors.set(number + 1, event.data.nextCursor);
  list.value?.scrollTo(0, 0);
});
/** 页码和游标成对更新，刷新或切源时只接受最后一轮响应 */
function load(next = 1) {
  if (!m.state) return;
  request.value = api.request(crypto.getRandomValues(new Uint32Array(1))[0]);
  busy.value = true;
  error.value = false;
  number = next;
  send({
    type: "comments",
    ...props.target,
    accountRevision: m.state.accountRevision,
    source: source.value,
    tab: tab.value,
    pageNumber: number,
    request: request.value,
    cursor: cursors.get(number),
  });
}
watch([source, tab], () => {
  cursors.clear();
  page.value = undefined;
  if (request.value) load();
});
onMounted(() => {
  if (isPlatform(props.song.source)) load();
});
onUnmounted(() => {
  unsubscribe();
  if (request.value) send({ type: "cancelComments", request: request.value });
});
</script>
<template>
  <div class="shade panel overlay" @click.self="emit('close')">
    <section class="sheet comments flex flex-col gap-3" role="dialog" :aria-label="t.name">
      <div class="heading !mb-0 shrink-0 gap-2">
        <h2 class="truncate text-lg">{{ t.title.replace("{name}", song.title) }}</h2>
        <button :aria-label="common.close" @click="emit('close')"><IconLucideX /></button>
      </div>
      <div class="flex shrink-0 items-center gap-2">
        <div class="flex-1 min-w-0">
          <STabs
            :model-value="tab"
            :tabs="tabs"
            type="bar"
            size="small"
            @update:model-value="tab = $event === 'new' ? 'new' : 'hot'"
          />
        </div>
        <SButton
          v-if="request"
          variant="ghost"
          circle
          :size="44"
          :loading="busy"
          :aria-label="common.retry"
          @click="load(number)"
        >
          <template #icon><IconLucideRefreshCw /></template>
        </SButton>
        <div class="relative shrink-0">
          <select
            :value="source"
            :aria-label="mobile.online.source"
            class="rounded-lg border border-on-surface/12 bg-on-surface/6 pl-2 pr-6 h-11 text-sm"
            @change="
              source = ($event.target as HTMLSelectElement).value as Platform;
              tab = 'hot';
            "
          >
            <option v-for="key in ALL_PLATFORMS" :key="key" :value="key">
              {{ PLATFORM_SHORT_NAME[key] }}
            </option>
          </select>
          <IconLucideChevronDown
            class="pointer-events-none absolute top-1/2 -translate-y-1/2 right-1 size-4 opacity-60"
          />
        </div>
      </div>
      <div
        v-if="!request || busy || error || !page?.list.length"
        class="flex-1 flex flex-col gap-4 items-center justify-center text-center text-sm text-on-surface-variant"
      >
        <template v-if="!request">
          <IconLucideMessageCircle class="size-12 opacity-40" />
          {{ mobile.online.findComments.replace("{source}", PLATFORM_SHORT_NAME[source]) }}
          <SButton round type="primary" @click="load()">{{ common.search }}</SButton>
        </template>
        <template v-else-if="busy">
          <SLoading class="size-9 text-primary/70" />
          {{ t.loading }}
        </template>
        <template v-else-if="error">
          {{ mobile.online.commentsFailed }}
          <SButton variant="outline" @click="load(number)">{{ common.retry }}</SButton>
        </template>
        <template v-else>
          <IconLucideMessageCircleOff class="size-14 opacity-30" />
          {{ t.empty }}
        </template>
      </div>
      <div v-else ref="list" class="flex-1 min-h-0 overflow-auto overscroll-contain">
        <CommentList
          :items="page.list"
          :format-location="(location) => t.location.replace('{location}', location)"
        />
      </div>
      <div
        v-if="page && !error && pages > 1"
        class="flex shrink-0 items-center justify-between text-xs text-on-surface-variant"
      >
        {{ t.page.replace("{page}", String(page.page)).replace("{total}", String(pages)) }}
        <div class="flex gap-2">
          <SButton
            size="small"
            variant="secondary"
            :disabled="page.page <= 1 || busy"
            @click="load(page.page - 1)"
          >
            {{ common.prev }}
          </SButton>
          <SButton
            size="small"
            variant="secondary"
            :disabled="page.page >= pages || busy"
            @click="load(page.page + 1)"
          >
            {{ common.next }}
          </SButton>
        </div>
      </div>
    </section>
  </div>
</template>
<style scoped>
.sheet.comments {
  max-height: calc(100dvh - var(--top) - 6px);
  height: min(84dvh, 760px);
  padding-inline: max(16px, env(safe-area-inset-left)) max(16px, env(safe-area-inset-right));
}
@media (max-height: 440px) {
  .sheet.comments {
    height: 100%;
    padding-top: 4px;
    gap: 4px;
  }
}
@media (max-width: 360px) {
  .comments :deep([role="tab"]) {
    padding-inline: 6px;
  }
}
</style>
