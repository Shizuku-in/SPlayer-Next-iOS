<script setup lang="ts">
import type { SVirtualListExposed } from "@/components/ui/SVirtualList.vue";
import type { MobileTrack } from "@shared/types/mobile";
import { common, playlist, mobile, songList } from "@/i18n/locales/zh-CN.json";
import { api } from "../../ios/bridge";
import { send, useMobile } from "./store";

const props = defineProps<{ panel?: boolean }>();
defineEmits<{ close: []; menu: [index: number] }>();
const m = useMobile();
const t = mobile.list;
const list = shallowRef<SVirtualListExposed>();
const { width: innerWidth } = useWindowSize();
const count = computed(() => m.state?.count ?? 0);
const current = computed(() => m.state?.index ?? -1);
const revision = computed(() => m.state!.queueRevision);
const height = props.panel ? 72 : 56;
const rows = shallowRef(new Array<MobileTrack>(count.value));
const confirm = ref(false);
const reduced = usePreferredReducedMotion();
let request = "";
let start = -1;
const off = api.subscribe((event) => {
  if (
    event.type !== "page" ||
    event.view !== "queue" ||
    event.request !== request ||
    event.revision !== revision.value
  )
    return;
  const items = new Array<MobileTrack>(event.total);
  event.tracks.forEach((song, i) => (items[event.offset + i] = song));
  rows.value = items;
  if (!props.panel && m.view === "queue") m.tracks = items;
});
onUnmounted(off);

/** 只保留视口附近的一页，拖到队尾时可以直接跳页 */
function loadWindow() {
  const el = list.value?.scrollRef;
  const first = el ? Math.floor(el.scrollTop / height) : Math.max(current.value, 0);
  const end = first + Math.ceil((el?.clientHeight ?? 0) / height);
  if (
    !count.value ||
    (start >= 0 &&
      (start === 0 || first >= start + 10) &&
      (start + 80 >= count.value || end < start + 70))
  )
    return;
  const offset = Math.max(0, Math.min(count.value - 80, first - 28));
  if (offset === start) return;
  start = offset;
  request = api.request(crypto.getRandomValues(new Uint32Array(1))[0]);
  send({ type: "browse", view: "queue", query: "", offset, revision: revision.value, request });
}
/** 进入播放队列时把当前歌曲放在视口中间 */
function locate(animate = false) {
  const el = list.value?.scrollRef;
  if (!el || current.value < 0) return loadWindow();
  const top = (current.value + 0.5) * height - el.clientHeight / 2;
  list.value?.scrollTo(Math.max(0, top), animate && reduced.value !== "reduce" ? "smooth" : "auto");
  loadWindow();
}
onMounted(() => locate());
watch(
  () => m.current?.entryId,
  () => locate(),
  { flush: "post" },
);

/** 所有操作携带队列版本，避免移动错同名歌曲 */
function edit(type: "move" | "remove" | "select", index: number, to?: number) {
  if (to !== undefined && (index === to || to < 0 || to >= count.value)) return;
  send({
    type,
    view: "queue",
    revision: revision.value,
    index,
    ...(to === undefined ? {} : { to }),
  });
}
const drag = ref<{
  from: number;
  to: number;
  pointer: number;
  title: string;
  x: number;
  y: number;
}>();
let frame = 0;
/** 指针贴近边缘时自动滚动，离开边缘后停止逐帧工作 */
function updateDrop() {
  cancelAnimationFrame(frame);
  const el = list.value?.scrollRef;
  const d = drag.value;
  if (!d || !el) return;
  const { top, bottom } = el.getBoundingClientRect();
  const dy = d.y < top + 32 ? -8 : d.y > bottom - 32 ? 8 : 0;
  const before = el.scrollTop;
  if (dy) el.scrollTop += dy;
  d.to = Math.max(0, Math.min(count.value - 1, Math.floor((el.scrollTop + d.y - top) / height)));
  if (before !== el.scrollTop) frame = requestAnimationFrame(updateDrop);
}
/** 捕获在固定容器，虚拟行离开视口时仍能跟手 */
function begin(e: PointerEvent, index: number, title: string) {
  if (e.button !== 0 || !e.isPrimary) return;
  const root = (e.currentTarget as HTMLElement).closest(".queue-list")!;
  root.setPointerCapture(e.pointerId);
  drag.value = { from: index, to: index, pointer: e.pointerId, title, x: e.clientX, y: e.clientY };
}
/** 拖动只更新预览，松手后才写队列 */
function move(e: PointerEvent) {
  const d = drag.value;
  if (!d || d.pointer !== e.pointerId) return;
  d.x = e.clientX;
  d.y = e.clientY;
  updateDrop();
}
/** 取消拖动不写入队列 */
function stop() {
  cancelAnimationFrame(frame);
  drag.value = undefined;
}
/** 结束时以最后一次落点为准 */
function drop(e: PointerEvent) {
  const d = drag.value;
  if (!d || d.pointer !== e.pointerId) return;
  move(e);
  stop();
  edit("move", d.from, d.to);
}
onBeforeUnmount(stop);
useEventListener(document, "visibilitychange", stop);
watch(
  revision,
  () => {
    stop();
    confirm.value = false;
    rows.value = new Array<MobileTrack>(count.value);
    start = -1;
    loadWindow();
  },
  { flush: "post" },
);
</script>
<template>
  <div
    class="queue-list flex flex-col min-h-0 h-full"
    :class="{ 'text-cover': panel }"
    @pointermove="move"
    @pointerup="drop"
    @pointercancel="stop"
    @lostpointercapture="stop"
  >
    <div class="flex items-center gap-2 shrink-0 pb-3">
      <div class="flex-1 min-w-0">
        <h2 class="text-2xl font-semibold truncate">{{ panel ? playlist.title : "播放队列" }}</h2>
        <span class="text-sm opacity-55">
          {{ common.totalSongs.replace("{count}", String(count)) }}
        </span>
      </div>
      <SButton
        circle
        :type="panel ? 'cover' : 'default'"
        variant="secondary"
        :size="44"
        :aria-label="playlist.locateCurrent"
        :disabled="!count"
        @click="locate(true)"
      >
        <template #icon><IconLucideLocate /></template>
      </SButton>
      <SButton
        circle
        :type="panel ? 'cover' : 'default'"
        variant="secondary"
        :size="44"
        :aria-label="playlist.clearList"
        :disabled="!count"
        @click="confirm = true"
      >
        <template #icon><IconLucideTrash2 /></template>
      </SButton>
      <button v-if="panel" :aria-label="common.close" @click="$emit('close')">
        <IconLucideX />
      </button>
    </div>
    <div v-if="confirm" class="flex items-center gap-1 mb-2 text-sm">
      <span class="flex-1">{{ playlist.clearConfirmContent }}</span>
      <SButton :type="panel ? 'cover' : 'default'" variant="secondary" @click="confirm = false">
        {{ common.cancel }}
      </SButton>
      <SButton variant="secondary" type="error" @click="send({ type: 'clearQueue', revision })">
        {{ common.confirm }}
      </SButton>
    </div>
    <div v-if="count" class="flex-1 min-h-0">
      <SVirtualList
        ref="list"
        :items="rows"
        :item-height="height"
        item-fixed
        :cover="panel"
        :default-scroll-index="Math.max(current - 2, 0)"
        @scroll="loadWindow"
      >
        <template #default="{ item, index }: { item: MobileTrack; index: number }">
          <div v-if="item" :key="item.entryId" class="relative" :class="panel ? 'py-1' : 'py-0.5'">
            <span
              v-if="drag?.to === index && drag.from !== index"
              class="absolute inset-x-3 h-0.5 rounded-full z-10 pointer-events-none"
              :class="[panel ? 'bg-cover' : 'bg-primary', drag.from < index ? 'bottom-0' : 'top-0']"
            />
            <div
              class="queue-row flex items-center pl-2 relative transition-[background-color,opacity] duration-150"
              :class="[
                panel ? 'h-16 rounded-xl' : 'h-13 rounded-md',
                index === current
                  ? panel
                    ? 'bg-cover/14 text-cover'
                    : 'bg-primary/15 text-primary'
                  : panel
                    ? 'active:bg-cover/12'
                    : 'active:bg-on-surface/14',
                { 'opacity-30': drag?.from === index },
              ]"
              :aria-current="current === index"
            >
              <span
                v-if="panel && current === index"
                class="absolute left-0 top-3 bottom-3 w-0.5 rounded-full bg-cover"
              />
              <button class="flex-1 min-w-0 text-left gap-2.5" @click="edit('select', index)">
                <SImg
                  :src="item.thumbnail"
                  :class="panel ? 'size-12 rounded-lg' : 'size-9 rounded'"
                  class="shrink-0"
                />
                <span class="min-w-0 flex-1 flex flex-col leading-tight">
                  <span class="font-medium truncate" :class="panel ? 'text-base' : 'text-sm'">
                    {{ item.title }}
                  </span>
                  <span class="truncate opacity-65 mt-0.5" :class="panel ? 'text-sm' : 'text-xs'">
                    {{ item.artist || playlist.unknownArtist }}
                  </span>
                </span>
              </button>
              <button
                v-if="!panel"
                :aria-label="songList.context.more"
                @click="$emit('menu', index)"
              >
                <IconLucideEllipsis />
              </button>
              <button :aria-label="t.remove" @click="edit('remove', index)"><IconLucideX /></button>
              <button
                class="grip"
                :aria-label="t.drag"
                @pointerdown.prevent="begin($event, index, item.title)"
                @keydown.up.prevent="edit('move', index, index - 1)"
                @keydown.down.prevent="edit('move', index, index + 1)"
              >
                <IconLucideGripVertical />
              </button>
            </div>
          </div>
        </template>
      </SVirtualList>
    </div>
    <div v-else class="empty">
      <IconLucideListMusic class="size-10 opacity-40" />
      {{ playlist.empty }}
    </div>
    <Teleport to="body">
      <Transition name="fade">
        <div
          v-if="drag"
          class="fixed z-9999 pointer-events-none max-w-60 truncate px-4 py-2 rounded-full text-sm font-medium shadow-lg bg-surface-bright text-on-surface"
          :style="{ top: drag.y - 50 + 'px', right: Math.max(10, innerWidth - drag.x - 20) + 'px' }"
        >
          {{ drag.title }}
        </div>
      </Transition>
    </Teleport>
  </div>
</template>
<style scoped>
.queue-row > button:not(:first-child) {
  opacity: 0.65;
}
.queue-row svg {
  width: 18px;
  height: 18px;
}
.grip {
  touch-action: none;
  cursor: grab;
  -webkit-touch-callout: none;
}
</style>
