<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import Library from "~icons/lucide/library-big";
import Search from "~icons/lucide/search";
import Server from "~icons/lucide/server";
import Heart from "~icons/lucide/heart";
import History from "~icons/lucide/history";
import Folder from "~icons/lucide/folder-open";
import Account from "~icons/lucide/circle-user-round";
import Refresh from "~icons/lucide/refresh-cw";
import Plus from "~icons/lucide/plus";
import Download from "~icons/lucide/download";
import Drive from "~icons/lucide/hard-drive";
import Queue from "~icons/lucide/list-music";
import Down from "~icons/lucide/chevron-down";
import Up from "~icons/lucide/chevron-up";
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
import { songRowClass } from "@/components/list/songRow";
import defaultCover from "@/assets/images/song.jpg";
import {
  DEFAULT_PRIMARY,
  generatePalette,
  applyThemeToDOM,
  extractColorFromImageElement,
} from "@/utils/palette";

import { useMobile, send, time } from "./store";
import {
  ALL_PLATFORMS,
  PLATFORM_SHORT_NAME,
  isPlatform,
  type Platform,
} from "@shared/types/platform";
import type { Collection, MobileTrack } from "@shared/types/mobile";

const m = useMobile();
const { dragging, swipe, tapped } = usePlayerSwipe();
const reduced = usePreferredReducedMotion();
const wide = useMediaQuery("(min-width: 720px) and (orientation: landscape)");
const sideLyrics = ref(true);
const entered = ref(false);
const split = computed(() => wide.value && sideLyrics.value && !!m.lyric);
watchEffect(() =>
  document.documentElement.toggleAttribute("data-reduced-motion", reduced.value === "reduce"),
);
const dark = window.matchMedia("(prefers-color-scheme: dark)");
const cover = ref(defaultCover);
const background = ref(defaultCover);
let color: string | null = null;
/** 使用桌面默认色板和封面色，避免加载桌面端的设置及窗口依赖 */
function applyTheme() {
  applyThemeToDOM(generatePalette(DEFAULT_PRIMARY, dark.matches), color, dark.matches);
}
applyTheme();
dark.addEventListener("change", applyTheme);
onUnmounted(() => dark.removeEventListener("change", applyTheme));
watch(
  () => m.cover,
  async (artwork, _, onCleanup) => {
    if (!artwork) {
      // 给下一张封面留出退场时间，快速切歌不闪回默认图
      const fallback = window.setTimeout(() => {
        cover.value = background.value = defaultCover;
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
    background.value = pixels.status === "fulfilled" ? artwork.sample : defaultCover;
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
const saving = ref(false);
const qualityNames = { sq: "标准", hq: "高品", lossless: "无损", "hi-res": "Hi-Res" };
const name = ref("");
const collecting = ref(false);
const lyrics = ref(false);

const list = ref<HTMLElement>();
const tabs = [
  { view: "local", name: "资料库", icon: Library },
  { view: "netease", name: "搜索", icon: Search },
  { view: "streaming", name: "流媒体", icon: Server },
  { view: "queue", name: "播放队列", icon: Queue },
] as const;
const sections = [
  { view: "local", name: "本机", icon: Folder },
  { view: "favorites", name: "收藏", icon: Heart },
  { view: "downloads", name: "下载", icon: Download },
  { view: "external", name: "外部目录", icon: Drive },
  { view: "history", name: "最近播放", icon: History },
] as const;
const tab = computed(() =>
  searching.value ? tabs[1] : (tabs.find((t) => t.view === m.view) ?? tabs[0]),
);
/** 重复入队时只标记实际正在播放的那一行 */
function isCurrent(song: MobileTrack, index: number) {
  return m.view === "queue"
    ? state.value?.index === index
    : track.value?.source === song.source && track.value.id === song.id;
}
const sourceLabel = computed(() => {
  const source = track.value?.source;
  return isPlatform(source)
    ? PLATFORM_SHORT_NAME[source]
    : source === "streaming"
      ? "STREAMING"
      : "LOCAL";
});
const labels = {
  local: "本机音乐",
  favorites: "我的收藏",
  history: "最近播放",
  playlist: "我的歌单",
  streaming: "服务器曲库",
  ...PLATFORM_SHORT_NAME,
  downloads: "我的下载",
  external: "外部目录",
  queue: "正在播放",
};
const empty = computed(() => {
  if (m.view === "local")
    return "在「文件」中打开「我的 iPhone」，将音乐拷入 SPlayer 文件夹，再点刷新。";
  if (searching.value)
    return m.query
      ? "没有找到相关歌曲"
      : "输入歌名或歌手，搜索 " + PLATFORM_SHORT_NAME[platform.value] + " 歌曲";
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
    collecting.value = false;
  },
);
watch(
  () => m.player,
  (open) => {
    if (!open) {
      entered.value = false;
      saving.value = false;
      collecting.value = false;
      lyrics.value = false;
    }
  },
);

/** 不同数据源独立加载，保留上一次的搜索输入 */
function open(view: Collection, keyword = "") {
  m.player = false;
  list.value?.scrollTo(0, 0);
  m.browse(
    isPlatform(view) ? platform.value : view,
    isPlatform(view) ? search.value.trim() : keyword,
  );
}

/** 切换平台沿用当前搜索词 */
function switchPlatform(value: string) {
  if (!isPlatform(value)) return;
  platform.value = value;
  open(value);
}

/** 手机在封面与歌词间切换，宽屏沿用桌面经典布局 */
function toggleLyrics() {
  if (wide.value) sideLyrics.value = !sideLyrics.value;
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
  send({ type: "collect", name: value.trim() });
  collecting.value = false;
  name.value = "";
  m.notice("已加入歌单");
}
</script>

<template>
  <template v-if="state">
    <main ref="shell" class="shell" :class="{ recessed: m.player, dragging }" :inert="m.player">
      <header class="bar">
        <strong class="brand">
          <SLogo :size="29" />
          SPlayer
        </strong>
        <button aria-label="音乐账号" @click="send({ type: 'accounts' })"><Account /></button>
      </header>
      <Transition name="route-fade" mode="out-in">
        <section :key="tab.view" ref="list" class="scroll">
          <div class="heading">
            <h1>{{ tab.name }}</h1>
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
          <div v-if="tab.view === 'local'" class="chips">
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
              v-for="p in state.playlists"
              :key="p"
              :class="{ chosen: m.view === 'playlist' && m.query === p }"
              @click="open('playlist', p)"
            >
              <Queue />
              {{ p }}
            </button>
          </div>
          <div v-if="m.view === 'external'" class="account">
            <span>{{ state.folder || "未选择文件夹" }}</span>
            <button @click="send({ type: 'folder' })">
              {{ state.folder ? "重新授权" : "选择目录" }}
            </button>
          </div>
          <div v-if="m.view === 'downloads'" class="account">
            <span>{{ state.transfer || "本机离线音乐" }}</span>
            <button v-if="state.transfer" @click="send({ type: 'cancelDownload' })">
              取消任务
            </button>
            <button v-else @click="send({ type: 'clearCache' })">清空缓存</button>
          </div>
          <div v-if="searching" class="platform-tabs">
            <STabs
              :model-value="platform"
              :tabs="platformTabs"
              type="segment"
              round
              @update:model-value="switchPlatform"
            />
          </div>
          <form v-if="searching" class="search" @submit.prevent="open(platform)">
            <input
              v-model="search"
              maxlength="120"
              type="search"
              enterkeyhint="search"
              placeholder="歌名、歌手"
              :aria-label="'搜索 ' + PLATFORM_SHORT_NAME[platform]"
            />
            <button aria-label="搜索"><Search /></button>
          </form>
          <div v-if="m.view === 'streaming' || searching" class="account">
            {{
              m.view === "streaming"
                ? state.server || "尚未添加服务器"
                : PLATFORM_SHORT_NAME[platform] +
                  (state.signedIn[platform] ? " · 已配置会话" : " · 游客")
            }}
            <button @click="send({ type: 'accounts' })">账号设置</button>
          </div>
          <div class="summary">
            <b>{{ m.view === "playlist" ? m.query : labels[m.view] }}</b>
            <span>{{ m.total }} 首</span>
            <SButton
              v-if="m.total"
              type="primary"
              variant="secondary"
              round
              aria-label="播放全部"
              @click="m.edit('select', 0)"
            >
              <template #icon><IconLucidePlay /></template>
              播放全部
            </SButton>
          </div>
          <div v-if="!m.tracks.length" class="empty" role="status">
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
              <p>{{ empty }}</p>
              <SButton
                v-if="m.view === 'streaming' && !state.server"
                type="primary"
                variant="secondary"
                @click="send({ type: 'accounts' })"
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
          <article
            v-for="(song, i) in m.tracks"
            :key="song.entryId ?? song.source + ':' + song.id"
            :class="songRowClass(false, isCurrent(song, i))"
            :aria-current="isCurrent(song, i)"
          >
            <button class="row" @click="m.edit('select', i)">
              <span class="num">
                <IconLucideMusic v-if="isCurrent(song, i)" />
                <template v-else>{{ i + 1 }}</template>
              </span>
              <SImg class="track-cover size-12 rounded-lg shrink-0" :src="song.thumbnail" />
              <span class="label">
                <b :class="{ 'text-primary': isCurrent(song, i) }">
                  {{ song.title }}
                </b>
                <small>
                  {{ song.artist || (song.source === "local" ? "本地音乐" : "未知歌手")
                  }}{{ song.album ? " · " + song.album : "" }}
                </small>
              </span>
              <small v-if="song.duration">{{ time(song.duration) }}</small>
            </button>
            <template v-if="m.view === 'queue'">
              <button aria-label="上移" :disabled="i === 0" @click="m.edit('move', i, i - 1)">
                <Up />
              </button>
              <button aria-label="移除" @click="m.edit('remove', i)"><Close /></button>
            </template>
            <button v-else aria-label="加入队列" @click="m.edit('append', i)"><Plus /></button>
          </article>
          <button
            v-if="m.tracks.length < m.total"
            class="more"
            :disabled="m.busy"
            @click="m.browse(m.view, m.query, true)"
          >
            加载更多
          </button>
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
        :class="{ dragging, classic: wide, centered: wide && !split }"
      >
        <div class="backdrop" aria-hidden="true">
          <Transition name="fade">
            <img :key="background" :src="background" decoding="async" alt="" />
          </Transition>
        </div>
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
          <strong>{{ !wide && lyrics ? "歌词" : "正在播放" }}</strong>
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
            <Lyrics v-if="lyrics && !wide" />
            <div v-else :key="track.entryId" class="cover-frame">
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
                <div class="tags">
                  <span>{{ sourceLabel }}</span>
                  <span v-if="state.rate && !state.loading">
                    {{ state.rate / 1000 }} kHz · {{ state.channels }} 声道
                  </span>
                  <span>{{ m.parsed?.format.toUpperCase() || "NO-LRC" }}</span>
                </div>
                <div class="credits">
                  <small>
                    <IconLucideMic />
                    <span>{{ track.artist || "未知歌手" }}</span>
                  </small>
                  <small v-if="track.album">
                    <IconLucideDisc3 />
                    <span>{{ track.album }}</span>
                  </small>
                </div>
              </div>
            </Transition>
          </div>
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
                <template #on><IconMaterialSymbolsFavoriteRounded /></template>
                <template #off><IconMaterialSymbolsFavoriteOutlineRounded /></template>
              </SIconSwap>
            </template>
          </SButton>
        </div>
        <PlaybackProgress :key="track.entryId" />
        <div class="controls">
          <SButton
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
              <component
                :is="state.mode === 'list' ? Repeat : state.mode === 'one' ? One : Shuffle"
              />
            </template>
          </SButton>
          <SButton
            type="cover"
            variant="ghost"
            circle
            :size="48"
            aria-label="上一首"
            @click="send({ type: 'previous' })"
          >
            <template #icon><Prev /></template>
          </SButton>
          <SButton
            type="cover"
            variant="secondary"
            :size="wide ? 44 : 60"
            circle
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
            type="cover"
            variant="ghost"
            circle
            :size="48"
            aria-label="下一首"
            @click="send({ type: 'next' })"
          >
            <template #icon><Next /></template>
          </SButton>
          <SButton
            type="cover"
            variant="ghost"
            circle
            :size="44"
            aria-label="播放队列"
            @click="open('queue')"
          >
            <template #icon><IconLucideListMusic /></template>
          </SButton>
        </div>
        <div class="options">
          <button
            :aria-pressed="wide ? split : lyrics"
            :disabled="wide && !m.lyric"
            @click="toggleLyrics"
          >
            <IconLucideTextQuote />
            {{ wide ? "歌词" : lyrics ? "封面" : "歌词" }}
          </button>
          <button
            v-if="track.source !== 'local'"
            aria-label="下载与缓存"
            :class="{ active: state.downloaded || state.cached }"
            @click="saving = true"
          >
            <Download />
          </button>
          <label>
            倍速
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
                      qualityNames[state.quality]
                }}
              </p>
              <button v-if="state.transfer" @click="send({ type: 'cancelDownload' })">
                <Close />
                取消任务 · {{ state.transfer }}
              </button>
              <template v-else>
                <button v-if="state.downloaded" @click="saveAudio('deleteDownload')">
                  <Close />
                  移除下载
                </button>
                <button v-else @click="saveAudio('download')">
                  <Download />
                  下载到本机
                </button>
                <button :disabled="state.cached" @click="saveAudio('cache')">
                  <Drive />
                  {{ state.cached ? "已缓存" : "临时缓存" }}
                </button>
              </template>
            </section>
          </div>
        </Transition>
        <Transition name="drawer">
          <div v-if="collecting" class="shade" @click.self="collecting = false">
            <section class="sheet">
              <div class="heading">
                <h2>加入歌单</h2>
                <button aria-label="关闭" @click="collecting = false"><Close /></button>
              </div>
              <form class="search" @submit.prevent="collect(name)">
                <input v-model="name" maxlength="50" placeholder="新歌单名称" />
                <button aria-label="创建歌单"><Plus /></button>
              </form>
              <button v-for="p in state.playlists" :key="p" @click="collect(p)">
                <Queue />
                {{ p }}
              </button>
            </section>
          </div>
        </Transition>
      </section>
    </Transition>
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
