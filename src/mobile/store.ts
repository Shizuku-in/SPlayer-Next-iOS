import { computed, ref, shallowRef } from "vue";
import {
  clampLastLineEnd,
  detectFormat,
  findLyricIndex,
  normalizeLyricLines,
  parseLyric,
} from "lyric-kit";
import { defineStore } from "pinia";
import type {
  Collection,
  MobileCommand,
  MobileEvent,
  MobileState,
  MobileTrack,
} from "@shared/types/mobile";
import { isPlatform } from "@shared/types/platform";
import { api } from "../../ios/bridge";
import { setPlaying, setDuration, setSpeed, setCurrentTime } from "@/services/playback";

export const send = api.send;
/** 仅镜像核心确认的状态，不在页面启动或恢复时重播 */
export const useMobile = defineStore("mobile", () => {
  const state = shallowRef<MobileState>();
  const cover = shallowRef<Extract<MobileEvent, { type: "cover" }>>();
  const current = computed(() => state.value?.current);
  const trackDuration = computed(() => current.value?.duration);
  const lyric = ref("");
  // 播放栏与全屏共用一次解析，未识别的纯文本仍可阅读
  const parsed = computed(() => {
    if (!lyric.value) return null;
    try {
      const format = detectFormat(lyric.value);
      const { lines } = parseLyric(lyric.value, {
        format,
        detectBackground: true,
        preferredLang: "zh-CN",
        cleanKangxi: true,
      });
      if (!lines.length) return null;
      normalizeLyricLines(lines);
      return { lines: clampLastLineEnd(lines, trackDuration.value), format };
    } catch {
      return null;
    }
  });
  const view = ref<Collection>("local");
  const tracks = shallowRef<MobileTrack[]>([]);
  const query = ref("");
  const total = ref(0);
  const position = ref(0);
  const busy = ref(false);
  const loadError = ref("");
  const error = ref("");
  const player = ref(false);

  const lyricIndex = computed(() =>
    parsed.value ? findLyricIndex(parsed.value.lines, position.value) : -1,
  );
  let revision = 0;
  let next = 0;
  let request = "";
  let timeout: number | undefined;

  /** 同一次翻页沿用列表版本，旧请求不得覆盖最新选择 */
  function browse(collection: Collection = view.value, keyword = query.value, more = false) {
    const replace = collection !== view.value || keyword !== query.value;
    view.value = collection;
    query.value = keyword;
    error.value = "";
    loadError.value = "";
    if (replace) {
      tracks.value = [];
      total.value = 0;
    }
    busy.value = true;
    request = api.request(++next);
    send({
      type: "browse",
      view: collection,
      query: keyword,
      request,
      offset: more ? tracks.value.length : 0,
      revision,
    });
  }

  /** 触发操作失败时保留当前播放页面 */
  function notice(message: string) {
    error.value = message;
    clearTimeout(timeout);
    timeout = window.setTimeout(() => {
      error.value = "";
    }, 4500);
  }

  /** 进度按播放代次过滤，重连使用最新快照重锚插值 */
  function receive(event: MobileEvent) {
    switch (event.type) {
      case "state": {
        const old = state.value;
        if (old && event.sequence <= old.sequence) return;
        const changed = event.current?.entryId !== current.value?.entryId;
        if (changed) {
          cover.value = undefined;
          lyric.value = "";
        }
        state.value = event;
        if (!event.current) player.value = false;
        setPlaying(event.playing);
        setSpeed(event.speed);
        setDuration(event.duration);
        position.value = setCurrentTime(event.position, { force: true });
        if (
          !old ||
          (view.value === "queue" && revision !== event.queueRevision) ||
          (view.value === "favorites" && old.favorite !== event.favorite) ||
          (view.value === "external" && old.folderRevision !== event.folderRevision) ||
          (view.value === "downloads" &&
            (old.offlineRevision !== event.offlineRevision ||
              old.accountRevision !== event.accountRevision)) ||
          ((view.value === "streaming" || isPlatform(view.value)) &&
            old.accountRevision !== event.accountRevision)
        )
          browse();
        if (event.error && event.error !== old?.error) notice(event.error);
        return;
      }
      case "position":
        if (event.generation === state.value?.generation && state.value.playing)
          position.value = setCurrentTime(event.position);
        return;
      case "lyric":
        if (event.entryId === current.value?.entryId) lyric.value = event.text;
        return;
      case "cover":
        if (event.entryId === current.value?.entryId) cover.value = event;
        return;
      case "page":
        if (event.request !== request || event.view !== view.value) return;
        if (event.view === "queue" && event.revision !== state.value?.queueRevision)
          return browse();
        tracks.value = event.offset ? [...tracks.value, ...event.tracks] : event.tracks;
        revision = event.revision;
        total.value = event.total;
        busy.value = false;
        return;
      case "notice":
        return notice(event.message);
      case "error":
        if (event.request && event.request !== request) return;
        if (event.request) {
          busy.value = false;
          if (!tracks.value.length) {
            loadError.value = event.message;
            return;
          }
        }
        notice(event.message);
    }
  }

  /** 在页面销毁时解除订阅，回到前台只做对时 */
  function attach() {
    const off = api.subscribe(receive);
    const sync = () => {
      if (!document.hidden) send({ type: "snapshot" });
    };
    document.addEventListener("visibilitychange", sync);
    sync();
    return () => {
      off();
      clearTimeout(timeout);
      document.removeEventListener("visibilitychange", sync);
    };
  }

  /** 队列操作连同产生行号时的版本一起提交 */
  function edit(
    type: Extract<MobileCommand, { index: number }>["type"],
    index: number,
    to?: number,
  ) {
    send({ type, view: view.value, index, revision, to });
    if (type === "append") notice("已添加到队列");
  }

  /** 暂停优先撤销加载中的自动起播 */
  function toggle() {
    send({ type: state.value?.playing || state.value?.loading ? "pause" : "play" });
  }

  return {
    state,
    view,
    query,
    tracks,
    total,
    current,
    position,
    cover,
    lyric,
    parsed,
    lyricIndex,
    busy,
    loadError,
    error,
    player,
    browse,
    attach,
    edit,
    toggle,
    notice,
  };
});

/** 将毫秒显示为分秒 */
export function time(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
}
