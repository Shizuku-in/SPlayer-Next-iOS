import { computed, ref, shallowRef } from "vue";
import { findLyricIndex } from "lyric-kit";
import { parseMobileLyric } from "./lyric";
import type { MobilePreferences } from "@shared/defaults/mobile";
import { defineStore } from "pinia";
import type {
  Collection,
  MobileCommand,
  MobileLyric,
  MobileEvent,
  MobileState,
  MobileTrack,
  MobileCard,
  MobileHome,
  LibraryAction,
  CloudAction,
  ListOrder,
  LibraryOptions,
  MobilePage,
  MobileTarget,
  SearchKind,
} from "@shared/types/mobile";

import { common, mobile } from "@/i18n/locales/zh-CN.json";
import { api } from "../../ios/bridge";
import {
  setPlaying,
  setDuration,
  setSpeed,
  setCurrentTime,
  setFftFrame,
} from "@/services/playback";

export const send = api.send;

/** 设置页与播放页共用核心确认的偏好，不在页面预写状态 */
export function changePreference<K extends keyof MobilePreferences>(
  key: K,
  value: MobilePreferences[K],
) {
  send({ type: "preference", key, value });
}

/** 仅镜像核心确认的状态，不在页面启动或恢复时重播 */
export const useMobile = defineStore("mobile", () => {
  const state = shallowRef<MobileState>();
  const active = ref(true);
  const progress = shallowRef<Extract<MobileEvent, { type: "transferProgress" }>>();
  const cover = shallowRef<Extract<MobileEvent, { type: "cover" }>>();
  const current = computed(() => state.value?.current);
  const trackDuration = computed(() => current.value?.duration);
  const payload = shallowRef<MobileLyric>();
  const lyrics = computed(() => parseMobileLyric(payload.value, trackDuration.value));
  const lyric = computed(() => lyrics.value.text);
  const parsed = computed(() => lyrics.value.parsed);
  const view = ref<Collection>("home");
  const target = shallowRef<MobileTarget>();
  const header = shallowRef<MobileCard>();
  const category = ref<SearchKind>("song");
  const profile = shallowRef<MobilePage["profile"]>();
  const stats = shallowRef<MobilePage["stats"]>();
  const home = shallowRef<MobileHome>();
  const cards = shallowRef<MobileCard[]>([]);
  const tracks = shallowRef<MobileTrack[]>([]);
  const query = ref("");
  const filter = ref("");
  const order = shallowRef<ListOrder>();
  const loaded = ref<number>();
  const hasMore = computed(() => (loaded.value ?? tracks.value.length) < total.value);
  const total = ref(0);
  const position = ref(0);
  const busy = ref(false);
  const loadError = ref("");
  const error = ref("");
  const player = ref(false);

  const lyricIndex = computed(() =>
    parsed.value
      ? findLyricIndex(parsed.value.lines, position.value + (state.value?.offsetMs ?? 0))
      : -1,
  );
  const revision = ref(0);
  let next = 0;
  let request = "";
  let timeout: number | undefined;

  /** 同一次翻页沿用列表版本，旧请求不得覆盖最新选择 */
  function browse(
    collection: Collection = view.value,
    keyword = query.value,
    more = false,
    link = target.value,
    restore?: number,
    text = filter.value,
    arrange?: ListOrder,
  ) {
    if (
      collection === "queue" &&
      view.value === "queue" &&
      state.value?.queueRevision === revision.value &&
      tracks.value.length
    )
      return;
    view.value = collection;
    query.value = keyword;
    filter.value = collection === "personal" && keyword === "cloud" ? text : "";
    target.value = collection === "detail" ? link : undefined;
    error.value = "";
    loadError.value = "";
    if (!more && !arrange) {
      order.value = undefined;
      loaded.value = undefined;
      tracks.value = [];
      cards.value = [];
      header.value = undefined;
      home.value = undefined;
      stats.value = undefined;
      if (collection !== "personal") profile.value = undefined;
      total.value = 0;
    }
    request = api.request(++next);
    if (collection === "queue") {
      busy.value = false;
      revision.value = state.value?.queueRevision ?? 0;
      total.value = state.value?.count ?? 0;
      return;
    }
    busy.value = true;
    send({
      type: "browse",
      view: collection,
      query: keyword,
      ...(filter.value ? { filter: filter.value } : {}),
      request,
      offset: more
        ? (loaded.value ??
          (collection === "detail" || tracks.value.length
            ? tracks.value.length
            : cards.value.length))
        : 0,
      ...(arrange ? { order: { ...arrange } } : {}),
      category: category.value,
      revision: revision.value,
      ...(restore ? { restore } : {}),
      ...(target.value ? { target: { ...target.value } } : {}),
    });
  }

  /** 排序和筛选只刷新当前快照，不重新扫描或发起在线搜索 */
  function arrange(value: ListOrder) {
    browse(view.value, query.value, false, target.value, undefined, filter.value, value);
  }

  /** 触发操作失败时保留当前播放页面 */
  function notice(message: string) {
    error.value = message;
    clearTimeout(timeout);
    timeout = window.setTimeout(() => {
      error.value = "";
    }, 4500);
  }

  let change: { request: string; finish: (result?: LibraryOptions) => void } | undefined;
  /** 一次只处理一个资料库操作，等待核心确认后才更新列表 */
  async function manage(
    action: LibraryAction | CloudAction,
    row?: number,
    value?: string,
    cloud?: { request: string; search?: string; candidate?: number },
  ) {
    if (change || !state.value) return;
    const id = cloud?.request ?? api.request(++next);
    const accountRevision = state.value.accountRevision;
    return new Promise<LibraryOptions | undefined>((finish) => {
      change = { request: id, finish };
      send({
        type: "manage",
        request: id,
        action,
        view: view.value,
        revision: revision.value,
        accountRevision,
        ...(cloud?.search ? { search: cloud.search, candidate: cloud.candidate } : {}),
        ...(row === undefined ? {} : { row }),
        ...(value ? { value } : {}),
      });
    });
  }

  /** 等待同一列表的批量回执，收藏成功后只更新选中项 */
  async function batch(
    action: Extract<MobileCommand, { type: "batch" }>["action"],
    all: boolean,
    selected: Set<number>,
    name?: string,
  ) {
    if (change || busy.value) return;
    const id = api.request(++next);
    const version = revision.value;
    const collection = view.value;
    const indices = [...selected];
    const result = await new Promise<LibraryOptions | undefined>((finish) => {
      change = { request: id, finish };
      send({
        type: "batch",
        request: id,
        revision: version,
        view: collection,
        action,
        all,
        indices,
        ...(name ? { name } : {}),
      });
    });
    if (!result || version !== revision.value || collection !== view.value) return;
    if (action === "favorite") {
      const positions = new Set(indices);
      tracks.value = tracks.value.map((t, i) =>
        positions.has(i) !== all ? { ...t, favorite: true } : t,
      );
    }
    return result;
  }

  /** 进度按播放代次过滤，重连使用最新快照重锚插值 */
  function receive(event: MobileEvent) {
    switch (event.type) {
      case "transferProgress":
        if (state.value?.tasks?.some((t) => t.id === event.id && t.status === "downloading"))
          progress.value = event;
        return;
      case "state": {
        const old = state.value;
        if (old && event.sequence <= old.sequence) return;
        if (
          progress.value &&
          !event.tasks?.some((t) => t.id === progress.value?.id && t.status === "downloading")
        )
          progress.value = undefined;
        if (old && event.tasks?.length > old.tasks?.length) notice(mobile.preferences.queued);
        const changed = event.current?.entryId !== current.value?.entryId;
        if (changed) {
          cover.value = undefined;
          payload.value = undefined;
        }
        if (!changed && event.current && old?.favorite !== event.favorite) {
          const current = event.current;
          tracks.value = tracks.value.map((row) =>
            row.source === current.source && row.id === current.id
              ? { ...row, favorite: event.favorite }
              : row,
          );
        }
        if (old && old.accountRevision !== event.accountRevision) profile.value = undefined;
        if (!event.playing || old?.generation !== event.generation) setFftFrame([], []);
        state.value = event;
        if (!event.current) player.value = false;
        setPlaying(event.playing);
        setSpeed(event.speed);
        setDuration(event.duration);
        position.value = setCurrentTime(event.position, { force: true });
        if (
          !old ||
          (view.value === "queue" && revision.value !== event.queueRevision) ||
          (view.value === "favorites" && old.favorite !== event.favorite) ||
          (view.value === "external" && old.folderRevision !== event.folderRevision) ||
          (view.value === "downloads" && old.offlineRevision !== event.offlineRevision) ||
          old.accountRevision !== event.accountRevision
        )
          browse();
        if (event.error && event.error !== old?.error) notice(event.error);
        return;
      }
      case "managed": {
        if (event.request !== change?.request) return;
        const current = change;
        change = undefined;
        if (event.error) notice(event.error);
        current.finish(event.error || event.cancelled ? undefined : (event.options ?? {}));
        return;
      }
      case "visibility":
        active.value = event.active;
        if (!event.active) setFftFrame([], []);
        return;
      case "fftData": {
        if (
          !active.value ||
          !player.value ||
          !state.value?.playing ||
          event.generation !== state.value.generation
        )
          return;
        // 原生双声道各 128 个幅度，直接供桌面绘制组件逐帧读取
        const frame = atob(event.data);
        if (frame.length !== 256) return;
        const values = Array.from(frame, (v) => v.charCodeAt(0) / 255);
        setFftFrame(values.slice(0, 128), values.slice(128));
        return;
      }
      case "position":
        if (event.generation === state.value?.generation && state.value.playing)
          position.value = setCurrentTime(event.position);
        return;
      case "lyric":
        if (event.entryId === current.value?.entryId) payload.value = event;
        return;
      case "lyricCopied":
        if (event.entryId === current.value?.entryId)
          notice(event.ok ? common.copied : common.copyFailed);
        return;
      case "cover":
        if (event.entryId === current.value?.entryId) cover.value = event;
        return;
      case "page":
        if (event.request !== request || event.view !== view.value) return;
        if (event.view === "queue" && event.revision !== state.value?.queueRevision)
          return browse();
        tracks.value = event.offset ? [...tracks.value, ...event.tracks] : event.tracks;
        header.value = event.header;
        home.value = event.home;
        stats.value = event.stats;
        filter.value = event.filter ?? "";
        profile.value = event.profile;
        cards.value =
          event.offset && view.value !== "detail"
            ? [...cards.value, ...(event.cards ?? [])]
            : (event.cards ?? []);
        revision.value = event.revision;
        order.value = event.order;
        loaded.value = event.loaded;
        total.value = event.total;
        busy.value = !!event.pending;
        return;
      case "notice":
        return notice(event.message);
      case "error":
        if (event.request && event.request !== request) return;
        if (event.request) {
          busy.value = false;
          if (!tracks.value.length && !cards.value.length) {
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
    type: Extract<MobileCommand, { index: number; view: Collection }>["type"],
    index: number,
    to?: number,
    name?: string,
  ) {
    const row = tracks.value[index];
    const favorite = row?.favorite;
    send({
      type,
      view: view.value,
      index,
      revision: revision.value,
      ...(to !== undefined ? { to } : {}),
      ...(name ? { name } : {}),
    });
    if (type === "append" || type === "appendAll") notice("已添加到队列");
    if (type === "playNext") notice(mobile.queuedNext);
    if (type === "addTo") notice("已加入歌单");
    if (type === "like") {
      if (row)
        tracks.value = tracks.value.map((t) =>
          t.id === row.id && t.source === row.source ? { ...t, favorite: !favorite } : t,
        );
      if (view.value === "favorites") browse();
    }
  }

  /** 暂停优先撤销加载中的自动起播 */
  function toggle() {
    send({ type: state.value?.playing || state.value?.loading ? "pause" : "play" });
  }

  return {
    state,
    active,
    progress,
    profile,
    stats,
    manage,
    batch,
    order,
    loaded,
    hasMore,
    arrange,
    category,
    target,
    revision,
    home,
    header,
    cards,
    view,
    query,
    tracks,
    total,
    filter,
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
