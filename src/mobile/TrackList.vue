<script setup lang="ts">
import { songRowClass } from "@/components/list/songRow";
import { common, mobile, songList, nav } from "@/i18n/locales/zh-CN.json";
import type { MobileTrack } from "@shared/types/mobile";
import { useMobile, time } from "./store";

const props = defineProps<{ title: string; picking?: boolean }>();
const emit = defineEmits<{ menu: [index: number]; upload: [index: number] }>();
const m = useMobile();
const t = mobile.list;
const { sort, batch } = songList;
const fields = {
  none: sort.default,
  title: sort.byTitle,
  artist: sort.byArtist,
  album: sort.byAlbum,
  duration: sort.byDuration,
};
const choosing = ref(false);
const input = ref<HTMLInputElement>();
const filtering = ref(!!m.order?.word);
const word = ref(m.order?.word ?? "");
const field = computed(() => m.order?.field ?? "none");
const desc = computed(() => !!m.order?.desc);
const multi = ref(false);
const all = ref(false);
const indices = ref(new Set<number>());
const size = computed(() => (m.loaded === undefined ? m.total : m.tracks.length));
const partial = computed(() => m.loaded !== undefined && m.hasMore);
const count = computed(() => (all.value ? size.value - indices.value.size : indices.value.size));
const playlist = ref(false);
const name = ref("");
const pending = ref(false);
const downloadable = computed(
  () =>
    m.view !== "downloads" &&
    !["local", "external"].includes(m.view) &&
    m.target?.source !== "local",
);
/** 列表中的同源曲目沿用播放器高亮 */
const current = (song: MobileTrack) =>
  m.current?.source === song.source && m.current.id === song.id;

/** 在原始列表上组合排序和筛选，翻页后保持顺序 */
function arrange(next = field.value, reverse = desc.value) {
  if (m.busy) return;
  m.arrange({ field: next, desc: next !== "none" && reverse, word: word.value.trim() });
  choosing.value = false;
}
watch(
  () => m.order,
  (value, old) => {
    if (value?.word && !old && !word.value) {
      word.value = value.word;
      filtering.value = true;
    }
  },
);
watch([word, () => m.busy], ([text, busy], _, clean) => {
  if (busy || (!filtering.value && !m.order?.word) || text.trim() === (m.order?.word ?? "")) return;
  const timer = setTimeout(() => arrange(), 180);
  clean(() => clearTimeout(timer));
});
/** 全选和反选只改变基准，不复制整份曲库 */
function selectAll(value: boolean) {
  indices.value.clear();
  all.value = value;
}
/** 当前版本失效时不能保留旧的行号和歌单选择 */
function exit() {
  multi.value = playlist.value = false;
  selectAll(false);
  name.value = "";
  cancelPress();
}
watch(() => m.revision, exit);
/** 全选后记录排除项，避免对未展示的分页逐行发指令 */
function toggle(i: number) {
  if (!indices.value.delete(i)) indices.value.add(i);
}
let timer: ReturnType<typeof setTimeout> | undefined;
let held = false;
/** 原生滚动或手势取消后不再触发多选 */
function cancelPress() {
  clearTimeout(timer);
}
onBeforeUnmount(cancelPress);
/** 长按切换到多选，忽略松手产生的点击 */
function press(e: PointerEvent, i: number) {
  cancelPress();
  held = false;
  if (props.picking || multi.value || m.busy || !e.isPrimary || e.button !== 0) return;
  timer = setTimeout(() => {
    held = true;
    multi.value = true;
    toggle(i);
  }, 480);
}
/** 普通点击播放，多选时只改变选中状态 */
function tap(e: MouseEvent, i: number) {
  if (held && e.detail) return;
  if (props.picking) emit("upload", i);
  else if (multi.value) toggle(i);
  else m.edit("select", i);
}
/** 一次处理一批，按核心确认的下载数量反馈跳过项 */
async function apply(action: Parameters<typeof m.batch>[0], value?: string) {
  if (!count.value || pending.value || (action === "playlist" && !value?.trim())) return;
  pending.value = true;
  const n = count.value;
  const result = await m.batch(action, all.value, indices.value, value?.trim());
  pending.value = false;
  if (!result) return;
  const queued = result.queued ?? 0;
  m.notice(
    action === "download"
      ? t.queued.replace("{count}", String(queued)).replace("{skipped}", String(n - queued)) +
          (queued < n ? " · " + t.skipReason : "")
      : action === "favorite"
        ? t.saved
        : action === "playlist"
          ? t.added
          : t.appended,
  );
  exit();
}
</script>
<template>
  <div class="track-list">
    <div v-if="multi" class="batch-tools">
      <div class="flex items-center justify-between gap-2 text-sm">
        <SCheckbox
          :checked="count === size"
          :indeterminate="count > 0 && count < size"
          :label="count === size ? t.deselect : partial ? t.selectedLoaded : t.selectAll"
          @update:checked="selectAll"
        />
        <span class="tabular-nums text-on-surface-variant">
          {{ batch.selected.replace("{count}", String(count)) }}
        </span>
        <SButton variant="ghost" size="small" @click="all = !all">{{ batch.invert }}</SButton>
        <SButton variant="ghost" size="small" @click="exit">{{ batch.exit }}</SButton>
      </div>
      <div class="flex justify-around">
        <SButton
          circle
          variant="ghost"
          :size="44"
          :aria-label="mobile.like"
          :disabled="!count || pending"
          @click="apply('favorite')"
        >
          <template #icon><IconLucideHeart /></template>
        </SButton>
        <SButton
          circle
          variant="ghost"
          :size="44"
          :aria-label="mobile.collect"
          :disabled="!count || pending"
          @click="playlist = true"
        >
          <template #icon><IconLucideListPlus /></template>
        </SButton>
        <SButton
          circle
          variant="ghost"
          :size="44"
          :aria-label="batch.addToQueue"
          :disabled="!count || pending"
          @click="apply('append')"
        >
          <template #icon><IconLucideListEnd /></template>
        </SButton>
        <SButton
          v-if="downloadable"
          circle
          variant="ghost"
          :size="44"
          :aria-label="batch.download"
          :disabled="!count || pending"
          @click="apply('download')"
        >
          <template #icon><IconLucideDownload /></template>
        </SButton>
      </div>
    </div>
    <template v-else>
      <div class="summary">
        <b>{{ title }}</b>
        <span>{{ m.order?.word ? size : m.total }} 首</span>
        <SButton
          v-if="size && !picking"
          type="primary"
          variant="secondary"
          round
          :aria-label="partial ? mobile.playLoaded : common.playAll"
          @click="m.edit('select', 0)"
        >
          <template #icon><IconLucidePlay /></template>
          {{ partial ? mobile.playLoaded : common.playAll }}
        </SButton>
      </div>
      <div v-if="size || filtering" class="flex gap-1 items-center list-actions">
        <form v-if="filtering" class="search flex-1 min-w-0" @submit.prevent="arrange()">
          <input
            ref="input"
            v-model="word"
            :placeholder="nav.searchPlaceholder"
            :aria-label="t.inList"
            maxlength="120"
            type="search"
            enterkeyhint="search"
          />
          <button
            type="button"
            :aria-label="common.close"
            @click="
              word = '';
              filtering = false;
            "
          >
            <IconLucideX />
          </button>
        </form>
        <SButton
          v-else-if="!(m.view === 'personal' && m.query === 'cloud')"
          variant="ghost"
          circle
          :size="44"
          :aria-label="t.inList"
          @click="
            filtering = true;
            $nextTick(() => input?.focus());
          "
        >
          <template #icon><IconLucideSearch /></template>
        </SButton>
        <SButton
          variant="ghost"
          round
          :type="field === 'none' ? 'default' : 'primary'"
          :aria-label="sort.mode"
          @click="choosing = true"
        >
          <template #icon>
            <IconLucideArrowDownWideNarrow v-if="desc" />
            <IconLucideArrowUpNarrowWide v-else />
          </template>
          <template v-if="!filtering">{{ field === "none" ? sort.mode : fields[field] }}</template>
        </SButton>
        <SButton
          v-if="!picking"
          :aria-label="batch.manage"
          class="ml-auto"
          variant="ghost"
          round
          :disabled="m.busy || !size"
          @click="multi = true"
        >
          <template #icon><IconLucideListChecks /></template>
          <template v-if="!filtering">{{ batch.manage }}</template>
        </SButton>
      </div>
    </template>
    <article
      v-for="(song, i) in m.tracks"
      :key="song.source + ':' + song.id + ':' + i"
      :class="songRowClass(false, current(song), multi, all !== indices.has(i))"
      :aria-current="current(song)"
    >
      <SCheckbox
        v-if="multi"
        class="mr-3 min-h-11"
        :checked="all !== indices.has(i)"
        @update:checked="toggle(i)"
      />
      <button
        class="row"
        @click="tap($event, i)"
        @pointerdown="press($event, i)"
        @pointerup="cancelPress"
        @pointercancel="cancelPress"
        @pointerleave="cancelPress"
        @contextmenu.prevent
      >
        <span v-if="!multi" class="num">
          <IconLucideMusic v-if="current(song)" />
          <template v-else>{{ i + 1 }}</template>
        </span>
        <SImg class="track-cover size-12 rounded-lg shrink-0" :src="song.thumbnail" />
        <span class="label">
          <b :class="{ 'text-primary': current(song) }">{{ song.title }}</b>
          <small>
            {{ song.artist || (song.source === "local" ? "本地音乐" : "未知歌手")
            }}{{ song.album ? " · " + song.album : "" }}
          </small>
        </span>
        <small v-if="song.plays">{{ song.plays }}{{ mobile.mine.times }}</small>
        <small v-else-if="song.duration">{{ time(song.duration) }}</small>
      </button>
      <button v-if="picking" :aria-label="mobile.online.choose" @click="emit('upload', i)">
        <IconLucideCloudUpload />
      </button>
      <button v-else-if="!multi" :aria-label="songList.context.more" @click="$emit('menu', i)">
        <IconLucideEllipsis />
      </button>
    </article>
    <Teleport to="body">
      <Transition name="drawer">
        <div
          v-if="choosing || playlist"
          class="shade panel overlay"
          @click.self="choosing = playlist = false"
        >
          <section class="sheet" role="dialog">
            <div class="heading">
              <h2>{{ choosing ? sort.mode : mobile.collect }}</h2>
              <button :aria-label="common.close" @click="choosing = playlist = false">
                <IconLucideX />
              </button>
            </div>
            <template v-if="choosing">
              <button
                v-for="(label, key) in fields"
                :key="key"
                :aria-pressed="field === key"
                @click="arrange(key)"
              >
                {{ label }}
                <IconLucideCheck v-if="field === key" class="ml-auto text-primary" />
              </button>
              <STabs
                v-if="field !== 'none'"
                type="segment"
                :model-value="desc ? 'desc' : 'asc'"
                :tabs="[
                  { key: 'asc', label: sort.asc },
                  { key: 'desc', label: sort.desc },
                ]"
                @update:model-value="arrange(field, $event === 'desc')"
              />
            </template>
            <template v-else>
              <form class="search" @submit.prevent="apply('playlist', name)">
                <input v-model="name" maxlength="50" placeholder="新歌单名称" />
                <button :aria-label="mobile.mine.create"><IconLucidePlus /></button>
              </form>
              <button v-for="p in m.state?.playlists" :key="p" @click="apply('playlist', p)">
                <IconLucideListMusic />
                {{ p }}
              </button>
            </template>
          </section>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>
<style scoped>
.batch-tools {
  position: sticky;
  top: -6px;
  z-index: 3;
  background: var(--paper);
  padding: 6px 0;
  margin-bottom: 6px;
}
.list-actions {
  margin-bottom: 10px;
  color: var(--dim);
}
.row {
  -webkit-touch-callout: none;
  touch-action: pan-y;
}
article:has([role="checkbox"]) {
  padding-right: 14px;
}
</style>
