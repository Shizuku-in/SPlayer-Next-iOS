import type { PlaybackQueueItem, Track } from "@shared/types/player";
import type { Collection, MobileCommand, MobilePage, MobileTrack } from "@shared/types/mobile";
import { call, host } from "./host";
import { accountStatus, searchNcm, searchOnline, syncServer } from "./sources";

export type Entry = PlaybackQueueItem & { entryId: string };
type Browse = Extract<MobileCommand, { type: "browse" }>;

/** 从内部固定键恢复检查点，业务数据仅通过绑定参数写入 */
export function restore<T>(
  key: "downloads" | "queue" | "progress" | "favorites" | "playlists" | "history",
  fallback: T,
): T {
  const row = JSON.parse(host.sql("SELECT value FROM ios_state WHERE key='" + key + "'"))[0];
  return row ? JSON.parse(row.value) : fallback;
}

/** 平台 ID 可重叠，流媒体曲目同时绑定服务器版本 */
export function sameTrack(a: Track, b?: Track) {
  return (
    a.id === b?.id &&
    a.source === b.source &&
    a.serverId === b.serverId &&
    a.serverRevision === b.serverRevision
  );
}

/** Bridge 不下发原始地址、绝对路径及协议参数 */
export function summary(t: Track, entryId?: string): MobileTrack {
  return {
    entryId,
    id: t.id,
    source: t.source,
    title: t.title,
    album: t.album?.name ?? "",
    artist: t.artists.map((a) => a.name).join(" / "),
    duration: t.duration,
  };
}

/** 播放历史只保存每首歌最后一次实际播放，限制最近 100 条 */
export class Library {
  folder = { id: "", name: "" };
  favorites = restore<Track[]>("favorites", []);
  playlists = new Map(restore<[string, Track[]][]>("playlists", []));
  history = restore<Track[]>("history", []);
  private query?: AbortController;
  private revision = 0;
  private view?: Collection;
  private result: Track[] = [];

  /** 同一轮播放只在第一次成功出声时调用 */
  played(track: Track) {
    this.history = [track, ...this.history.filter((t) => !sameTrack(t, track))].slice(0, 100);
    host.save("history", JSON.stringify(this.history));
  }

  /** 收藏和自建歌单使用与队列一致的稳定身份 */
  collect(track: Track, name?: string) {
    if (name) {
      const list = this.playlists.get(name) ?? [];
      if (!list.some((t) => sameTrack(t, track))) this.playlists.set(name, [...list, track]);
      host.save("playlists", JSON.stringify([...this.playlists]));
    } else {
      this.favorites = this.favorites.some((t) => sameTrack(t, track))
        ? this.favorites.filter((t) => !sameTrack(t, track))
        : [track, ...this.favorites];
      host.save("favorites", JSON.stringify(this.favorites));
    }
  }

  /** 页面离开只取消查询，不干扰已提交的播放 */
  cancel() {
    this.query?.abort();
    this.query = undefined;
  }

  /** 队列按当前版本分页，普通列表固定到本次扫描或搜索结果 */
  async browse(cmd: Browse, queue: Entry[], queueRevision: number, downloads: () => Track[]) {
    this.cancel();
    const controller = (this.query = new AbortController());
    const { view, query, offset, request } = cmd;
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(view === "streaming" ? 120000 : 20000),
    ]);
    try {
      if (view !== "queue" && !offset) {
        let result: Track[];
        switch (view) {
          case "downloads":
            result = downloads();
            break;
          case "external":
            result = this.folder.id
              ? await call<Track[]>("scan", { folder: this.folder.id }, signal)
              : [];
            break;
          case "local":
            result = await call<Track[]>("scan", null, signal);
            break;
          case "qqmusic":
          case "kugou":
            result = query ? await searchOnline(view, query, signal) : [];
            break;
          case "netease":
            result = query ? await searchNcm(query, signal) : [];
            break;
          case "streaming":
            result = accountStatus().server ? await syncServer(signal) : [];
            break;
          case "favorites":
            result = this.favorites;
            break;
          case "history":
            result = this.history;
            break;
          case "playlist":
            result = this.playlists.get(query) ?? [];
            break;
          default:
            return;
        }
        signal.throwIfAborted();
        this.result = result;
        this.view = view;
        this.revision++;
      }
      const revision = view === "queue" ? queueRevision : this.revision;
      if (offset && (cmd.revision !== revision || (view !== "queue" && view !== this.view)))
        throw new Error();
      const page: MobilePage = {
        type: "page",
        view,
        request,
        revision,
        offset,
        total: view === "queue" ? queue.length : this.result.length,
        tracks:
          view === "queue"
            ? queue.slice(offset, offset + 80).map((e) => summary(e.track, e.entryId))
            : this.result.slice(offset, offset + 80).map((t) => summary(t)),
      };
      for (const [i, song] of page.tracks.entries()) {
        const scheme = song.source === "streaming" ? "streaming-cover" : "cache";
        song.thumbnail = scheme + "://list/" + view + "/" + revision + "/" + (offset + i);
      }
      host.notify(JSON.stringify(page));
    } catch {
      if (!controller.signal.aborted)
        host.notify(
          JSON.stringify({
            type: "error",
            request,
            message: signal.aborted
              ? "请求超时"
              : view === "external"
                ? "目录不可用，请重新授权"
                : view === "streaming"
                  ? "无法读取曲库，请检查账号、地址和局域网权限"
                  : "读取失败，请刷新重试",
          }),
        );
    }
  }

  /** 页面只能选取已发布的版本，不能直接指定待播放资源 */
  selection(view: Collection, revision: number) {
    return view === this.view && revision === this.revision ? this.result : [];
  }
}
