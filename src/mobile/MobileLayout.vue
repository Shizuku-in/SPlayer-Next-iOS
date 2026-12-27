<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import MobileSettings from "./MobileSettings.vue";
import DownloadTasks from "./DownloadTasks.vue";
import House from "~icons/lucide/house";
import PlayerTools from "./PlayerTools.vue";
import PlayerBackground from "@/components/player/FullPlayer/background/PlayerBackground.vue";
import BottomSpectrum from "@/components/player/FullPlayer/background/BottomSpectrum.vue";
import CommentSheet from "./CommentSheet.vue";
import CloudActionSheet from "./CloudActionSheet.vue";
import LibraryActions from "./LibraryActions.vue";
import LibraryPanel from "./LibraryPanel.vue";
import Stats from "~icons/lucide/chart-no-axes-column";
import ExploreHome from "./ExploreHome.vue";
import DetailHeader from "./DetailHeader.vue";
import DiscoveryGrid from "./DiscoveryGrid.vue";
import {
  settings,
  abLoop,
  quality,
  common,
  cloud,
  comments,
  player,
  download,
  search as searchText,
  mobile,
  songList,
  artist as artistText,
  nav,
} from "@/i18n/locales/zh-CN.json";
import Library from "~icons/lucide/library-big";
import Search from "~icons/lucide/search";
import Server from "~icons/lucide/server";
import Heart from "~icons/lucide/heart";
import History from "~icons/lucide/history";
import Folder from "~icons/lucide/folder-open";
import Account from "~icons/lucide/circle-user-round";
import Refresh from "~icons/lucide/refresh-cw";
import Download from "~icons/lucide/download";
import Drive from "~icons/lucide/hard-drive";
import Queue from "~icons/lucide/list-music";
import Down from "~icons/lucide/chevron-down";
import TrackList from "./TrackList.vue";
import QueueList from "./QueueList.vue";
import SearchBox from "./SearchBox.vue";
import Close from "~icons/lucide/x";
import Play from "~icons/lucide/play";
import Pause from "~icons/lucide/pause";
import Prev from "~icons/lucide/skip-back";
import Next from "~icons/lucide/skip-forward";
import Repeat from "~icons/lucide/repeat";
import One from "~icons/lucide/repeat-1";
import Shuffle from "~icons/lucide/shuffle";
import MiniTrack from "./MiniTrack.vue";
import PlaybackProgress from "./PlaybackProgress.vue";
import { usePlayerSwipe } from "./usePlayerSwipe";
import Lyrics from "./Lyrics.vue";
import defaultCover from "@/assets/images/song.jpg";
import {
  DEFAULT_PRIMARY,
  generatePalette,
  applyThemeToDOM,
  extractColorFromImageElement,
} from "@/utils/palette";

import { useMobile, send } from "./store";
import {
  ALL_PLATFORMS,
  PLATFORM_SHORT_NAME,
  isPlatform,
  type Platform,
} from "@shared/types/platform";
import type {
  Collection,
  MobileTarget,
  SearchKind,
  MobileTrack,
  CommentTarget,
} from "@shared/types/mobile";

const m = useMobile();
const manager = ref<InstanceType<typeof LibraryActions>>();
const mine = mobile.mine;
const { dragging, swipe, tapped } = usePlayerSwipe();
const reduced = usePreferredReducedMotion();
const wide = useMediaQuery("(min-width: 720px) and (orientation: landscape)");
const sideLyrics = ref(true);
const entered = ref(false);
const visibility = useDocumentVisibility();
const visualsActive = computed(
  () =>
    entered.value &&
    m.player &&
    m.active &&
    visibility.value === "visible" &&
    reduced.value !== "reduce",
);
const layout = computed(() => m.state?.layout ?? "classic");
const apple = computed(() => layout.value === "apple");
const toolsOpen = ref<false | "main" | "fm" | "audio" | "loop">(false);
const commenting = shallowRef<{ song: MobileTrack; target: CommentTarget }>();
const cloudRow = ref<number>();
const settingsOpen = ref(false);
const downloadTab = ref("done");
const deleting = ref(false);
const prefsText = mobile.preferences;
watch(
  () => m.view,
  () => {
    downloadTab.value = "done";
  },
  { flush: "sync" },
);
watch(
  () => m.state?.preferences?.lyricSize,
  (scale) =>
    document.documentElement.style.setProperty("--lyric-scale", String((scale ?? 100) / 100)),
  { immediate: true },
);
const dual = computed(() => wide.value && layout.value !== "fullLyric");
const split = computed(() => dual.value && sideLyrics.value && !!m.lyric);
watchEffect(() =>
  document.documentElement.toggleAttribute("data-reduced-motion", reduced.value === "reduce"),
);
/** WebKit 轻触后可能继续匹配悬停和焦点，按实际输入方式区分反馈 */
function trackPointer(event: PointerEvent) {
  const root = document.documentElement;
  const input = event.pointerType === "mouse" ? "mouse" : "touch";
  if (root.dataset.input !== input) root.dataset.input = input;
}
// 更换图标会给静止的鼠标补发 pointerover，只有实际移动或按下才切换输入方式
useEventListener(document, ["pointerdown", "pointermove"], trackPointer, {
  capture: true,
  passive: true,
});
useEventListener(
  document,
  ["keydown", "keyup"],
  () => {
    delete document.documentElement.dataset.input;
  },
  true,
);

const dark = window.matchMedia("(prefers-color-scheme: dark)");
const cover = ref(defaultCover);
// 直接交给流体渲染器，避免再次 fetch 封面或开放网页网络权限
const fallbackSample = new Image();
fallbackSample.src = defaultCover;
const background = shallowRef(fallbackSample);
let color: string | null = null;
/** 使用桌面默认色板和封面色，避免加载桌面端的设置及窗口依赖 */
function applyTheme() {
  const mode = m.state?.preferences?.themeMode ?? "system";
  const night = mode === "system" ? dark.matches : mode === "dark";
  document.documentElement.style.colorScheme = night ? "dark" : "light";
  applyThemeToDOM(generatePalette(DEFAULT_PRIMARY, night), color, night);
}
watch(() => m.state?.preferences?.themeMode, applyTheme, { immediate: true });
dark.addEventListener("change", applyTheme);
onUnmounted(() => dark.removeEventListener("change", applyTheme));
watch(
  () => m.cover,
  async (artwork, _, onCleanup) => {
    if (!artwork) {
      // 给下一张封面留出退场时间，快速切歌不闪回默认图
      const fallback = window.setTimeout(() => {
        cover.value = defaultCover;
        background.value = fallbackSample;
        color = null;
        applyTheme();
      }, 200);
      onCleanup(() => clearTimeout(fallback));
      return;
    }
    const image = new Image();
    const sample = new Image();
    image.src = artwork.url;
    sample.src = artwork.sample;
    const [art, pixels] = await Promise.allSettled([image.decode(), sample.decode()]);
    if (m.cover !== artwork) return;
    cover.value = art.status === "fulfilled" ? artwork.url : defaultCover;
    background.value = pixels.status === "fulfilled" ? sample : fallbackSample;
    color = pixels.status === "fulfilled" ? extractColorFromImageElement(sample) : null;
    applyTheme();
  },
);
const state = computed(() => m.state);
const track = computed(() => m.current);
const search = ref("");
const platform = ref<Platform>("netease");
const platformTabs = ALL_PLATFORMS.map((key) => ({ key, label: PLATFORM_SHORT_NAME[key] }));
const searching = computed(() => isPlatform(m.view));
const queueOpen = ref(false);
const saving = ref(false);
const qualityNames = mobile.playback.qualityNames;
const name = ref("");
const collecting = ref(false);
const lyrics = ref(false);
const fullCover = computed(() => layout.value === "fullCover" && (dual.value || !lyrics.value));
watch([layout, () => m.player], () => {
  lyrics.value = layout.value === "fullLyric";
  sideLyrics.value = true;
});
watch(
  [() => m.current?.entryId, () => m.player, () => m.state?.accountRevision],
  () => (toolsOpen.value = false),
);

const output = ref<HTMLElement>();
const showOutput = computed(
  () =>
    m.player &&
    entered.value &&
    !dragging.value &&
    !saving.value &&
    !collecting.value &&
    !toolsOpen.value &&
    !commenting.value &&
    !queueOpen.value,
);
/** 系统按钮与底栏同用一个 44 点触控区，不让原生视图遮挡弹层或主页 */
function alignOutput() {
  const box = showOutput.value && output.value?.getBoundingClientRect();
  send(
    box
      ? { type: "routePicker", x: box.left + box.width / 2, y: box.top + box.height / 2 }
      : { type: "routePicker" },
  );
}
watch([showOutput, output, layout, wide], alignOutput, { flush: "post" });
useEventListener(window, "resize", alignOutput);
useResizeObserver(output, alignOutput);
const list = ref<HTMLElement>();
const kinds = (["song", "album", "artist", "playlist"] as const).map((key) => ({
  key,
  label: searchText.tabs[`${key}s`],
}));
const detailTabs = [
  { key: "songs", label: mobile.hot },
  { key: "albums", label: artistText.albums },
];
const detailTab = ref("songs");
const showCards = computed(() =>
  searching.value
    ? m.category !== "song"
    : m.view === "detail"
      ? !!m.cards.length && detailTab.value === "albums"
      : m.view === "personal"
        ? !!m.state?.signedIn.netease && !["liked", "cloud"].includes(m.query)
        : ["local", "external", "streaming"].includes(m.view) && !!m.query,
);
const inDetail = computed(() => m.view === "detail" || m.view === "daily");
const menuIndex = ref<number>();
watch([menuIndex, saving], () => (deleting.value = false));
const menuSong = computed(() =>
  menuIndex.value === undefined ? undefined : m.tracks[menuIndex.value],
);
const menuFavorite = computed(() =>
  menuSong.value &&
  menuSong.value.id === track.value?.id &&
  menuSong.value.source === track.value.source
    ? state.value?.favorite
    : menuSong.value?.favorite,
);
const artistLinks = computed(
  () => track.value?.links?.filter((item) => item.kind === "artist") ?? [],
);
const albumLink = computed(() => track.value?.links?.find((item) => item.kind === "album"));
interface Location {
  view: Collection;
  query: string;
  revision?: number;
  target?: MobileTarget;
  top: number;
  left: number[];
  detailTab: string;
}
const stack = shallowRef<Location[]>([]);
const picking = computed(() => {
  const parent = stack.value.at(-1);
  return (
    parent?.view === "personal" &&
    parent.query === "cloud" &&
    (m.view === "local" || m.view === "external")
  );
});
const root = computed(() => (inDetail.value ? stack.value[0]?.view : m.view));
const collapsed = ref(false);
/** 仅在内容足够滚动时折叠详情头部，避免高度变化反复触发阈值 */
function onScroll() {
  const el = list.value;
  if (!el || !inDetail.value) return;
  if (el.scrollTop < 12) collapsed.value = false;
  else if (el.scrollTop > 90 && el.scrollHeight - el.clientHeight > 195) collapsed.value = true;
}
const routeKey = computed(() =>
  inDetail.value
    ? [m.view, m.target?.source, m.target?.kind, m.target?.id, stack.value.length].join("/")
    : searching.value
      ? "search"
      : m.view,
);
watch(routeKey, () => {
  collapsed.value = false;
});
let returning: Location | undefined;

const tabs = [
  { view: "home", name: nav.home, icon: House },
  { view: "local", name: "资料库", icon: Library },
  { view: "netease", name: "搜索", icon: Search },
  { view: "streaming", name: "流媒体", icon: Server },
  { view: "queue", name: "播放队列", icon: Queue },
] as const;
const sections = [
  { view: "local", name: "本机", icon: Folder },
  { view: "personal", name: mine.personal, icon: Account },
  { view: "favorites", name: mobile.favorites, icon: Heart },
  { view: "downloads", name: "下载", icon: Download },
  { view: "external", name: "外部目录", icon: Drive },
  { view: "history", name: "最近播放", icon: History },
  { view: "stats", name: mine.stats, icon: Stats },
] as const;
const tab = computed(() =>
  isPlatform(root.value) ? tabs[2] : (tabs.find((t) => t.view === root.value) ?? tabs[1]),
);
const sourceLabel = computed(() => {
  const source = track.value?.source;
  return isPlatform(source)
    ? PLATFORM_SHORT_NAME[source]
    : source === "streaming"
      ? "STREAMING"
      : "LOCAL";
});
const labels = {
  home: nav.home,
  daily: "每日推荐",
  detail: mobile.hot,
  local: "本机音乐",
  personal: mine.personal,
  stats: mine.stats,
  favorites: "我的收藏",
  history: "最近播放",
  playlist: "我的歌单",
  streaming: "服务器曲库",
  ...PLATFORM_SHORT_NAME,
  downloads: download.title,
  external: "外部目录",
  queue: "正在播放",
};
const empty = computed(() => {
  if (m.view === "personal" && !state.value?.signedIn.netease) return mobile.signIn;
  if (showCards.value) return mine.empty;
  if (m.view === "local")
    return "在「文件」中打开「我的 iPhone」，将音乐拷入 SPlayer 文件夹，再点刷新。";
  if (searching.value) return m.query ? searchText.noResults : searchText.emptyKeyword;
  if (m.view === "external" && !state.value?.folder)
    return "从「文件」选择音乐文件夹，原文件保留在原处。";
  if (m.view === "downloads") return "在播放页点下载，将歌曲保存到本机。";
  if (m.view === "streaming" && !state.value?.server) return "添加服务器，播放你的私人曲库";
  return "这里还没有歌曲";
});
let detach: (() => void) | undefined;
onMounted(() => {
  detach = m.attach();
});
onUnmounted(() => detach?.());
watch(
  () => m.current?.entryId,
  () => {
    saving.value = false;
    if (!menuSong.value) collecting.value = false;
  },
);
watch(
  () => m.player,
  (open) => {
    if (!open) {
      entered.value = false;
      queueOpen.value = false;
      saving.value = false;
      collecting.value = false;
      lyrics.value = layout.value === "fullLyric";
    }
  },
);

/** 不同数据源独立加载，保留上一次的搜索输入 */
function open(view: Collection, keyword = "") {
  if (view === "personal" && !keyword) keyword = "liked";
  m.player = false;
  settingsOpen.value = false;
  stack.value = [];
  returning = undefined;
  detailTab.value = "songs";
  list.value?.scrollTo(0, 0);
  m.browse(
    isPlatform(view) ? platform.value : view,
    isPlatform(view) ? search.value.trim() : keyword,
  );
}

/** 导航只保留定位信息，曲目与封面由核心按版本恢复 */
function visit(view: Collection, target?: MobileTarget) {
  const page = list.value;
  stack.value = [
    ...(stack.value.length === 5 ? [stack.value[0], ...stack.value.slice(-3)] : stack.value),
    {
      view: m.view,
      query: m.query,
      revision: m.busy ? undefined : m.revision,
      target: m.target,
      top: page?.scrollTop ?? 0,
      left: Array.from(page?.querySelectorAll(".strip") ?? [], (el) => el.scrollLeft),
      detailTab: detailTab.value,
    },
  ];
  returning = undefined;
  detailTab.value = "songs";
  m.player = false;
  menuIndex.value = undefined;
  m.browse(view, "", false, target);
}

/** 详情导航不向原生桥传递封面或其他卡片字段 */
function detail({ source, kind, id, title }: MobileTarget) {
  visit("detail", { source, kind, id, title });
}

/** 返回时保留搜索平台、分类及已加载的页数 */
function back() {
  const last = stack.value.at(-1);
  if (!last) return;
  stack.value = stack.value.slice(0, -1);
  returning = last;
  detailTab.value = last.detailTab;
  if (isPlatform(last.view)) search.value = last.query;
  m.browse(last.view, last.query, false, last.target, last.revision);
}

/** 重新挂载或切换歌单时使当前分区保持可见，不影响纵向返回位置 */
watch(
  [list, () => m.query, () => state.value?.playlists.length],
  ([el]) => {
    const active = el?.querySelector<HTMLElement>(".chips .chosen");
    const chips = active?.parentElement;
    if (!active || !chips) return;
    const left = active.getBoundingClientRect().left - chips.getBoundingClientRect().left;
    if (left < 0 || left + active.offsetWidth > chips.clientWidth)
      chips.scrollLeft += left - (chips.clientWidth - active.offsetWidth) / 2;
  },
  { flush: "post" },
);

/** 等待路由过渡和数据同时就绪再还原纵向与横向位置 */
watch(
  [list, () => m.busy],
  ([el, busy]) => {
    if (!returning || !el || busy || el.dataset.route !== routeKey.value) return;
    el.scrollTop = returning.top;
    el.querySelectorAll(".strip").forEach((node, i) => (node.scrollLeft = returning?.left[i] ?? 0));
    returning = undefined;
  },
  { flush: "post" },
);

/** 分类共用关键词，切换分类时重置分页 */
function switchKind(kind: string) {
  if (!kinds.some((item) => item.key === kind)) return;
  m.category = kind as SearchKind;
  open(platform.value);
}

/** 歌曲菜单只对打开时的曲目执行操作 */
function songAction(
  type: "downloadRow" | "deleteRow" | "select" | "like" | "append" | "playNext" | "addTo",
  value?: string,
) {
  if (menuIndex.value === undefined || !menuSong.value) return;
  m.edit(type, menuIndex.value, undefined, value);
  menuIndex.value = undefined;
}

watch([() => m.revision, () => m.view, () => m.state?.accountRevision], () => {
  cloudRow.value = undefined;
  if (commenting.value && "row" in commenting.value.target) commenting.value = undefined;
  if (menuIndex.value !== undefined) {
    menuIndex.value = undefined;
    collecting.value = false;
  }
});

/** 播放页按队列条目标识读评论，歌曲菜单按当前列表快照读取 */
function openComments(row?: number) {
  const song = row === undefined ? track.value : m.tracks[row];
  if (!song) return;
  commenting.value = {
    song,
    target:
      row === undefined ? { entryId: song.entryId! } : { view: m.view, revision: m.revision, row },
  };
  toolsOpen.value = false;
  menuIndex.value = undefined;
}
watch([() => m.current?.entryId, () => m.state?.accountRevision, () => m.player], () => {
  if (commenting.value && "entryId" in commenting.value.target) commenting.value = undefined;
});
/** 选好本机文件后打开上传确认，云盘曲目则进入匹配 */
function openCloud(row?: number) {
  if (!state.value?.signedIn.netease) return send({ type: "accounts" });
  cloudRow.value = row;
  menuIndex.value = undefined;
}

/** 切换平台沿用当前搜索词 */
function switchPlatform(value: string) {
  if (!isPlatform(value)) return;
  platform.value = value;
  open(value);
}

/** 手机在封面与歌词间切换，宽屏沿用桌面经典布局 */
function toggleLyrics() {
  if (dual.value) sideLyrics.value = !sideLyrics.value;
  else lyrics.value = !lyrics.value;
}

/** 手势结束后的点击不能重复开关播放器 */
function tapCover(event: MouseEvent) {
  if (!tapped(event)) return;
  if (m.player) toggleLyrics();
  else m.player = true;
}

/** 将操作绑定到当前条目，切歌后关闭旧菜单 */
function saveAudio(type: "download" | "cache" | "deleteDownload") {
  const entryId = track.value?.entryId;
  if (entryId) send({ type, entryId });
  saving.value = false;
}

/** 使用当前曲目新建或加入本机歌单 */
function collect(value: string) {
  if (!value.trim()) return;
  if (menuSong.value) songAction("addTo", value.trim());
  else {
    send({ type: "collect", name: value.trim() });
    m.notice("已加入歌单");
  }
  collecting.value = false;
  name.value = "";
}
</script>

<template>
  <template v-if="state">
    <main
      ref="shell"
      class="shell"
      :class="{ recessed: m.player, dragging }"
      :inert="m.player || settingsOpen"
    >
      <header class="bar">
        <button v-if="stack.length" aria-label="返回" @click="back">
          <IconLucideChevronLeft />
        </button>
        <strong v-else class="brand">
          <SLogo :size="29" />
          SPlayer
        </strong>
        <div class="ml-auto flex items-center">
          <button
            v-if="m.view === 'home' || inDetail"
            aria-label="刷新"
            :disabled="m.busy"
            @click="m.browse()"
          >
            <Refresh :class="{ 'animate-spin': m.busy }" />
          </button>
          <button aria-label="音乐账号" @click="send({ type: 'accounts' })"><Account /></button>
          <button :aria-label="settings.title" @click="settingsOpen = true">
            <IconLucideSettings />
          </button>
        </div>
      </header>
      <Transition :name="stack.length ? 'route-slide' : 'route-fade'" mode="out-in">
        <section
          :key="routeKey"
          ref="list"
          :data-route="routeKey"
          class="scroll"
          @scroll.passive="onScroll"
        >
          <ExploreHome v-if="m.view === 'home'" @open="detail" @visit="visit" />
          <QueueList v-else-if="m.view === 'queue'" @menu="menuIndex = $event" />
          <template v-else>
            <DetailHeader v-if="inDetail" :collapsed="collapsed" />
            <div v-else class="heading">
              <h1>
                {{
                  picking
                    ? mobile.online.choose
                    : searching
                      ? searchText.title
                      : (tabs.find((t) => t.view === m.view)?.name ?? labels[m.view])
                }}
              </h1>
              <SButton
                v-if="!searching"
                circle
                variant="secondary"
                :size="44"
                aria-label="刷新"
                :disabled="m.busy"
                @click="m.browse()"
              >
                <template #icon><Refresh :class="{ 'animate-spin': m.busy }" /></template>
              </SButton>
            </div>
            <div v-if="picking" class="chips">
              <button
                v-for="s in sections.filter((s) => s.view === 'local' || s.view === 'external')"
                :key="s.view"
                :aria-pressed="m.view === s.view"
                :class="{ chosen: m.view === s.view }"
                @click="m.browse(s.view, '')"
              >
                <component :is="s.icon" />
                {{ s.name }}
              </button>
            </div>
            <div v-else-if="!inDetail && !searching && m.view !== 'streaming'" class="chips">
              <button
                v-for="s in sections"
                :key="s.view"
                :aria-pressed="m.view === s.view"
                :class="{ chosen: m.view === s.view }"
                @click="open(s.view)"
              >
                <component :is="s.icon" />
                {{ s.name }}
              </button>
              <button
                v-if="m.view === 'local'"
                :aria-label="mine.create"
                @click="manager?.open('create')"
              >
                <IconLucidePlus />
                {{ mine.create }}
              </button>
              <button
                v-for="p in state.playlists"
                :key="p"
                :class="{ chosen: m.view === 'playlist' && m.query === p }"
                @click="open('playlist', p)"
              >
                <Queue />
                {{ p }}
              </button>
            </div>
            <DownloadTasks v-if="m.view === 'downloads'" v-model="downloadTab" />
            <div v-if="searching" class="platform-tabs">
              <STabs
                :model-value="platform"
                :tabs="platformTabs"
                type="segment"
                round
                @update:model-value="switchPlatform"
              />
            </div>
            <SearchBox
              v-if="searching"
              v-model="search"
              :source="platform"
              @submit="open(platform)"
              @open="detail"
            />
            <div v-if="m.view === 'streaming' || searching" class="account">
              {{
                m.view === "streaming"
                  ? state.server || "尚未添加服务器"
                  : PLATFORM_SHORT_NAME[platform] +
                    (state.signedIn[platform] ? " · 已配置会话" : " · 游客")
              }}
              <button v-if="m.view === 'streaming'" @click="send({ type: 'servers' })">
                {{ prefsText.servers }}
              </button>
              <button v-else @click="send({ type: 'accounts' })">账号设置</button>
            </div>
            <LibraryPanel
              :picking="picking"
              @upload="visit('local')"
              @manage="manager?.open($event)"
            />
            <STabs
              v-if="searching"
              :tabs="kinds"
              :model-value="m.category"
              justify-content="space-between"
              @update:model-value="switchKind"
            />
            <div v-else-if="m.target?.kind === 'artist' && m.cards.length" class="mt-4">
              <STabs v-model="detailTab" :tabs="detailTabs" />
            </div>
            <Transition name="route-fade" mode="out-in">
              <div :key="searching ? [platform, m.category, m.query].join('/') : m.view">
                <DiscoveryGrid
                  v-if="showCards && m.cards.length"
                  :items="m.cards"
                  class="mt-4"
                  @open="detail"
                />
                <template v-if="m.view !== 'downloads' || downloadTab === 'done'">
                  <TrackList
                    v-if="!showCards && (!searching || m.query)"
                    :picking="picking"
                    :title="
                      m.view === 'playlist'
                        ? m.query
                        : m.view === 'personal'
                          ? m.query === 'cloud'
                            ? mine.cloud
                            : mine.liked
                          : m.view === 'stats'
                            ? mine.ranking
                            : inDetail
                              ? artistText.songs
                              : labels[m.view]
                    "
                    @upload="openCloud"
                    @menu="menuIndex = $event"
                  />
                  <div
                    v-if="showCards ? !m.cards.length : !m.tracks.length"
                    class="empty"
                    role="status"
                  >
                    <template v-if="m.busy">
                      <SLoading class="size-9 text-primary/70" />
                      <p>正在读取…</p>
                    </template>
                    <template v-else-if="m.loadError">
                      <IconLucideTriangleAlert class="size-14 text-red-500/50" />
                      <p>{{ m.loadError }}</p>
                      <SButton variant="secondary" @click="m.browse()">
                        <template #icon><IconLucideRotateCw /></template>
                        重试
                      </SButton>
                    </template>
                    <template v-else>
                      <IconLucideSearchX v-if="searching && m.query" class="size-14 opacity-30" />
                      <Search v-else-if="searching" class="size-14 opacity-30" />
                      <IconLucideMusic v-else class="size-12 opacity-30" />
                      <p>{{ m.order?.word ? songList.noResults : empty }}</p>
                      <SButton
                        v-if="m.view === 'streaming' && !state.server"
                        type="primary"
                        variant="secondary"
                        @click="send({ type: 'servers' })"
                      >
                        <template #icon><Server /></template>
                        添加服务器
                      </SButton>
                      <SButton
                        v-if="m.view === 'local'"
                        type="primary"
                        variant="secondary"
                        @click="m.browse()"
                      >
                        <template #icon><Refresh /></template>
                        刷新本机音乐
                      </SButton>
                    </template>
                  </div>
                  <button
                    v-if="showCards ? m.view !== 'detail' && m.cards.length < m.total : m.hasMore"
                    class="more"
                    :disabled="m.busy"
                    @click="m.browse(m.view, m.query, true)"
                  >
                    加载更多
                  </button>
                </template>
              </div>
            </Transition>
          </template>
        </section>
      </Transition>
      <footer>
        <Transition name="mini">
          <div v-if="track" class="mini">
            <button class="row" v-on="swipe" @click="tapCover">
              <span class="mini-cover">
                <Transition name="fade">
                  <img :key="cover" :src="cover" alt="" decoding="async" />
                </Transition>
              </span>
              <MiniTrack />
            </button>
            <SButton
              type="primary"
              variant="secondary"
              circle
              ripple
              :size="44"
              :aria-label="state.playing || state.loading ? '暂停' : '播放'"
              @click="m.toggle"
            >
              <template #icon>
                <SLoading v-if="state.loading" />
                <SIconSwap v-else :active="state.playing">
                  <template #on><Pause /></template>
                  <template #off><Play /></template>
                </SIconSwap>
              </template>
            </SButton>
            <SButton
              type="primary"
              variant="ghost"
              circle
              ripple
              :size="44"
              aria-label="下一首"
              @click="send({ type: 'next' })"
            >
              <template #icon><Next /></template>
            </SButton>
            <PlaybackProgress mini />
          </div>
        </Transition>
        <nav>
          <button
            v-for="t in tabs"
            :key="t.view"
            :class="{ active: tab.view === t.view }"
            @click="open(t.view)"
          >
            <component :is="t.icon" />
            {{ t.name }}
          </button>
        </nav>
      </footer>
    </main>

    <Transition name="route-slide">
      <MobileSettings
        v-if="settingsOpen"
        @close="settingsOpen = false"
        @downloads="open('downloads')"
      />
    </Transition>
    <Transition
      name="player"
      :css="!dragging"
      @after-enter="entered = true"
      @after-leave="entered = false"
    >
      <section
        v-if="(m.player || dragging) && track"
        ref="panel"
        class="full"
        :class="{
          dragging,
          classic: wide,
          centered: wide && !split,
          apple,
          artwork: fullCover,
          reading: lyrics && !dual && layout === 'fullLyric',
        }"
      >
        <PlayerBackground
          visible
          :expanded="m.player"
          :active="visualsActive"
          :playing="state.playing"
          :has-lyric="!!m.parsed?.lines.length"
          :cover="background"
          :player="state.preferences"
        />
        <BottomSpectrum
          v-if="visualsActive && state.preferences.enableSpectrum"
          class="mobile-spectrum"
          aria-hidden="true"
          :playing="state.playing"
          :show="state.playing"
          :height="64"
          :bar-width="state.preferences.spectrumBarWidth"
          :reverse="state.preferences.reverseSpectrum"
        />
        <template v-if="fullCover">
          <div class="cover-mask-top" aria-hidden="true" />
          <div class="cover-mask-bottom" aria-hidden="true" />
        </template>
        <div class="bar">
          <SButton
            type="cover"
            variant="ghost"
            circle
            :size="44"
            aria-label="收起"
            @click="m.player = false"
          >
            <template #icon><Down /></template>
          </SButton>
          <button v-if="apple" class="handle" aria-label="收起播放器" @click="m.player = false">
            <span />
          </button>
          <SButton
            v-if="state.abLoop.enable"
            type="cover"
            variant="ghost"
            circle
            :size="44"
            :aria-label="abLoop.title"
            @click="toolsOpen = 'loop'"
          >
            <template #icon><IconLucideRepeat2 /></template>
          </SButton>
          <SButton
            type="cover"
            variant="ghost"
            circle
            :size="44"
            :aria-label="mobile.playback.title"
            @click="toolsOpen = 'main'"
          >
            <template #icon>
              <IconLucideTimer v-if="state.sleep" />
              <IconLucideEllipsis v-else />
            </template>
          </SButton>
          <SButton
            type="cover"
            variant="ghost"
            circle
            :size="44"
            aria-label="加入歌单"
            @click="collecting = true"
          >
            <template #icon><IconLucideListPlus /></template>
          </SButton>
        </div>
        <div class="canvas">
          <Transition name="scale-switch" mode="out-in">
            <Lyrics v-if="lyrics && !dual" />
            <div
              v-else
              :key="track.entryId"
              class="cover-frame"
              :class="{ 'full-cover': fullCover }"
            >
              <button
                class="sleeve"
                :class="{ paused: !state.playing }"
                :aria-label="split ? '隐藏歌词' : '显示歌词'"
                v-on="swipe"
                @click="tapCover"
              >
                <Transition name="fade">
                  <img :key="cover" :src="cover" alt="" decoding="async" />
                </Transition>
              </button>
            </div>
          </Transition>
        </div>
        <Transition name="fade">
          <Lyrics v-if="split && entered && m.player" />
        </Transition>
        <div class="details">
          <div class="label">
            <Transition name="scale-switch" mode="out-in">
              <div :key="track.entryId">
                <SMarquee fit class="min-w-0">
                  <b>{{ track.title }}</b>
                </SMarquee>
                <div v-if="!apple" class="tags">
                  <span>{{ sourceLabel }}</span>
                  <span v-if="state.trial">{{ mobile.playback.trial }}</span>
                  <span v-if="state.switching">{{ mobile.playback.switching }}</span>
                  <button
                    v-if="state.rate && !state.loading"
                    :aria-label="quality.outputInfo"
                    :disabled="!state.audio"
                    @click="toolsOpen = 'audio'"
                  >
                    <span>
                      {{ state.rate / 1000 }} kHz · {{ state.channels }} {{ quality.channels }}
                    </span>
                  </button>
                  <span>{{ m.parsed?.format.toUpperCase() || "NO-LRC" }}</span>
                </div>
                <div class="credits">
                  <small>
                    <IconLucideMic v-if="!apple" />
                    <span v-if="artistLinks.length" class="artist-links">
                      <button v-for="link in artistLinks" :key="link.id" @click="detail(link)">
                        {{ link.title }}
                      </button>
                    </span>
                    <span v-else>{{ track.artist || "未知歌手" }}</span>
                  </small>
                  <small v-if="track.album && !apple">
                    <IconLucideDisc3 />
                    <button v-if="albumLink" class="truncate" @click="detail(albumLink)">
                      {{ track.album }}
                    </button>
                    <span v-else>{{ track.album }}</span>
                  </small>
                </div>
              </div>
            </Transition>
          </div>
          <div class="flex items-center shrink-0">
            <SButton
              v-if="track.source !== 'local'"
              type="cover"
              variant="ghost"
              circle
              :size="44"
              :icon-size="22"
              aria-label="下载与缓存"
              @click="saving = true"
            >
              <template #icon>
                <IconLucideCircleCheck v-if="state.downloaded || state.cached" />
                <Download v-else />
              </template>
            </SButton>
            <SButton
              type="cover"
              variant="ghost"
              circle
              :size="44"
              :icon-size="26"
              aria-label="收藏"
              :aria-pressed="state.favorite"
              @click="send({ type: 'favorite' })"
            >
              <template #icon>
                <SIconSwap :active="state.favorite">
                  <template #on>
                    <IconSpAmStarFilled v-if="apple" />
                    <IconMaterialSymbolsFavoriteRounded v-else />
                  </template>
                  <template #off>
                    <IconSpAmStar v-if="apple" />
                    <IconMaterialSymbolsFavoriteOutlineRounded v-else />
                  </template>
                </SIconSwap>
              </template>
            </SButton>
          </div>
        </div>
        <PlaybackProgress :key="track.entryId" />
        <div class="controls">
          <SButton
            v-if="state.fm"
            type="cover"
            variant="ghost"
            circle
            :size="44"
            :disabled="!!state.recommending"
            :aria-label="mobile.online.dislike"
            @click="
              send({
                type: 'fmDislike',
                entryId: track.entryId!,
                accountRevision: state.accountRevision,
              })
            "
          >
            <template #icon><IconLucideHeartOff /></template>
          </SButton>
          <SButton
            v-else-if="state.heartMode"
            type="cover"
            variant="ghost"
            circle
            :size="44"
            :aria-label="mobile.online.exitHeart"
            @click="
              send({
                type: 'heartExit',
                entryId: track.entryId!,
                accountRevision: state.accountRevision,
              })
            "
          >
            <template #icon><IconSpHeartMode /></template>
          </SButton>
          <SButton
            v-else
            type="cover"
            variant="ghost"
            circle
            :size="44"
            aria-label="播放模式"
            @click="
              send({
                type: 'mode',
                mode: state.mode === 'list' ? 'one' : state.mode === 'one' ? 'shuffle' : 'list',
              })
            "
          >
            <template #icon>
              <IconSpAmRepeatActive v-if="apple && state.mode === 'list'" />
              <IconSpAmRepeatOne v-else-if="apple && state.mode === 'one'" />
              <IconSpAmShuffleActive v-else-if="apple" />
              <component
                :is="state.mode === 'list' ? Repeat : state.mode === 'one' ? One : Shuffle"
                v-else
              />
            </template>
          </SButton>
          <SButton
            v-if="state.fm"
            type="cover"
            variant="ghost"
            circle
            :size="48"
            :aria-label="player.fm.modeTooltip"
            @click="toolsOpen = 'fm'"
          >
            <template #icon><IconLucideRadio /></template>
          </SButton>
          <SButton
            v-else
            type="cover"
            variant="ghost"
            circle
            :size="48"
            aria-label="上一首"
            @click="send({ type: 'previous' })"
          >
            <template #icon>
              <IconSpAmRewind v-if="apple" />
              <Prev v-else />
            </template>
          </SButton>
          <SButton
            type="cover"
            :variant="apple ? 'ghost' : 'secondary'"
            :size="wide ? 44 : 60"
            circle
            :aria-label="state.playing || state.loading ? '暂停' : '播放'"
            @click="m.toggle"
          >
            <template #icon>
              <SLoading v-if="state.loading" />
              <SIconSwap v-else :active="state.playing">
                <template #on>
                  <IconSpAmPause v-if="apple" />
                  <Pause v-else />
                </template>
                <template #off>
                  <IconSpAmPlay v-if="apple" />
                  <Play v-else />
                </template>
              </SIconSwap>
            </template>
          </SButton>
          <SButton
            type="cover"
            variant="ghost"
            circle
            :size="48"
            aria-label="下一首"
            @click="send({ type: 'next' })"
          >
            <template #icon>
              <IconSpAmForward v-if="apple" />
              <Next v-else />
            </template>
          </SButton>
          <SButton
            type="cover"
            variant="ghost"
            circle
            :size="44"
            aria-label="播放队列"
            @click="queueOpen = true"
          >
            <template #icon>
              <IconSpAmPlaylist v-if="apple" />
              <IconLucideListMusic v-else />
            </template>
          </SButton>
        </div>
        <div class="options">
          <button
            :aria-label="dual ? '歌词' : lyrics ? '封面' : '歌词'"
            :aria-pressed="dual ? split : lyrics"
            :disabled="dual && !m.lyric"
            @click="toggleLyrics"
          >
            <IconSpAmLyricsActive v-if="apple && (dual ? split : lyrics)" />
            <IconSpAmLyrics v-else-if="apple" />
            <IconLucideTextQuote v-else />
          </button>
          <span ref="output" class="output" aria-hidden="true"><IconLucideAirplay /></span>
          <label :class="{ active: state.speed !== 1 }">
            <IconLucideGauge aria-hidden="true" />
            <select
              :value="state.speed"
              aria-label="播放速度"
              @change="
                send({ type: 'speed', speed: Number(($event.target as HTMLSelectElement).value) })
              "
            >
              <option v-for="rate in [0.75, 1, 1.25, 1.5, 2]" :key="rate" :value="rate">
                {{ rate }}×
              </option>
            </select>
          </label>
        </div>
        <Transition name="drawer">
          <div v-if="queueOpen" class="shade queue-panel" @click.self="queueOpen = false">
            <section class="sheet" role="dialog" aria-label="播放队列">
              <QueueList panel @close="queueOpen = false" />
            </section>
          </div>
        </Transition>
        <Transition name="drawer">
          <PlayerTools
            v-if="toolsOpen"
            :initial="toolsOpen"
            @comments="openComments()"
            @close="toolsOpen = false"
          />
        </Transition>
        <Transition name="drawer">
          <div v-if="saving" class="shade" @click.self="saving = false">
            <section class="sheet">
              <div class="heading">
                <h2>下载与缓存</h2>
                <button aria-label="关闭" @click="saving = false"><Close /></button>
              </div>
              <p>
                {{
                  track.source === "streaming"
                    ? "服务器原文件"
                    : (state.cellular ? "蜂窝网络" : "无线局域网") +
                      " · " +
                      qualityNames[
                        state.preferences.downloadQuality === "network"
                          ? state.quality
                          : state.preferences.downloadQuality
                      ]
                }}
              </p>
              <p v-if="deleting">{{ download.deleteConfirmContent }}</p>
              <button
                v-if="state.downloaded"
                @click="deleting ? saveAudio('deleteDownload') : (deleting = true)"
              >
                <Close />
                {{ deleting ? common.confirm : prefsText.remove }}
              </button>
              <button v-else @click="saveAudio('download')">
                <Download />
                {{ prefsText.download }}
              </button>
              <button :disabled="state.cached" @click="saveAudio('cache')">
                <Drive />
                {{ state.cached ? "已缓存" : prefsText.cache }}
              </button>
              <button
                @click="
                  open('downloads');
                  downloadTab = 'active';
                "
              >
                <IconLucideListMusic />
                {{ prefsText.tasks }} · {{ state.tasks?.length ?? 0 }}
              </button>
            </section>
          </div>
        </Transition>
      </section>
    </Transition>
    <Transition name="drawer">
      <div
        v-if="menuSong && !collecting"
        class="shade panel overlay"
        @click.self="menuIndex = undefined"
      >
        <section class="sheet" role="dialog" :aria-label="songList.context.more">
          <div class="heading">
            <SImg class="size-12 rounded-lg shrink-0" :src="menuSong.thumbnail" />
            <div class="label ml-3 flex-1 min-w-0">
              <b>{{ menuSong.title }}</b>
              <small>{{ menuSong.artist }}</small>
            </div>
            <button aria-label="关闭" @click="menuIndex = undefined"><Close /></button>
          </div>
          <button @click="songAction('select')">
            <Play />
            {{ songList.context.play }}
          </button>
          <button @click="openComments(menuIndex)">
            <IconLucideMessageCircle />
            {{ comments.name }}
          </button>
          <button v-if="!state.fm" @click="songAction('playNext')">
            <IconLucideListStart />
            {{ songList.context.playNext }}
          </button>
          <button v-if="m.view !== 'queue'" @click="songAction('append')">
            <IconLucideListPlus />
            {{ mobile.queue }}
          </button>
          <template v-if="m.view === 'downloads'">
            <p v-if="deleting">{{ download.deleteConfirmContent }}</p>
            <button @click="deleting ? songAction('deleteRow') : (deleting = true)">
              <Close />
              {{ deleting ? common.confirm : prefsText.remove }}
            </button>
          </template>
          <button
            v-else-if="menuSong.source === 'streaming' || isPlatform(menuSong.source)"
            @click="songAction('downloadRow')"
          >
            <Download />
            {{ prefsText.download }}
          </button>
          <button v-if="m.view === 'local' || m.view === 'external'" @click="openCloud(menuIndex)">
            <IconLucideCloudUpload />
            {{ cloud.upload.title }}
          </button>
          <button v-if="m.view === 'personal' && m.query === 'cloud'" @click="openCloud(menuIndex)">
            <IconLucideSearch />
            {{ cloud.match.action }}
          </button>
          <button @click="songAction('like')">
            <Heart />
            {{ menuFavorite ? mobile.unlike : mobile.like }}
          </button>
          <button
            v-if="menuSong.source === 'netease' && state.signedIn.netease"
            @click="
              manager?.open('inspect', menuIndex);
              menuIndex = undefined;
            "
          >
            <IconLucideCloud />
            {{ mine.online }}
          </button>
          <button
            v-if="m.view === 'playlist'"
            @click="
              manager?.open('removeSong', menuIndex);
              menuIndex = undefined;
            "
          >
            <IconLucideListMinus />
            {{ mine.removeSong }}
          </button>
          <button
            v-if="m.view === 'personal' && m.query === 'cloud'"
            @click="
              manager?.open('deleteCloud', menuIndex);
              menuIndex = undefined;
            "
          >
            <IconLucideTrash2 />
            {{ mine.deleteCloud }}
          </button>
          <button @click="collecting = true">
            <Queue />
            {{ mobile.collect }}
          </button>
          <button v-for="link in menuSong.links" :key="link.kind + link.id" @click="detail(link)">
            <IconLucideMic v-if="link.kind === 'artist'" />
            <IconLucideDisc3 v-else />
            <span class="truncate">
              {{ link.kind === "artist" ? mobile.viewArtist : mobile.viewAlbum }} · {{ link.title }}
            </span>
          </button>
        </section>
      </div>
    </Transition>
    <Transition name="drawer">
      <div
        v-if="collecting"
        class="shade overlay"
        :class="{ panel: !m.player }"
        @click.self="collecting = false"
      >
        <section class="sheet">
          <div class="heading">
            <h2>加入歌单</h2>
            <button aria-label="关闭" @click="collecting = false"><Close /></button>
          </div>
          <form class="search" @submit.prevent="collect(name)">
            <input v-model="name" maxlength="50" placeholder="新歌单名称" />
            <button aria-label="创建歌单"><IconLucidePlus /></button>
          </form>
          <button v-for="p in state.playlists" :key="p" @click="collect(p)">
            <Queue />
            {{ p }}
          </button>
        </section>
      </div>
    </Transition>
    <Transition name="drawer">
      <CommentSheet v-if="commenting" v-bind="commenting" @close="commenting = undefined" />
    </Transition>
    <Transition name="drawer">
      <CloudActionSheet
        v-if="cloudRow !== undefined"
        :row="cloudRow"
        @close="cloudRow = undefined"
        @uploaded="picking && back()"
      />
    </Transition>
    <LibraryActions ref="manager" @open="open" @back="back" />
    <Transition name="toast">
      <div v-if="m.error" class="notice" role="status">{{ m.error }}</div>
    </Transition>
  </template>
  <main v-else class="startup">
    <strong class="brand">
      <SLogo :size="46" />
      SPlayer
    </strong>
  </main>
</template>

<style scoped src="../components/player/FullPlayer/layouts/standard/full-cover.css"></style>
