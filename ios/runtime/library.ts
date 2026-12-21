import type { PlaybackQueueItem, Track } from "@shared/types/player";
import type {
  Collection,
  MobileCommand,
  MobilePage,
  MobileTrack,
  MobileCard,
  MobileTarget,
  MobileHome,
} from "@shared/types/mobile";
import { call, host } from "./host";
import { accountStatus, syncServer } from "./sources";
import { isPlatform } from "@shared/types/platform";
import { dailySongs, discover, loadDetail, pageSize, searchCatalog, type Catalog } from "./catalog";

interface Result extends Catalog {
  view: Collection;
  revision: number;
  shown: number;
  next: number;
  search?: Pick<Browse, "category" | "query">;
  home?: Omit<MobileHome, "recent">;
  recent?: Track[];
}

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
  const links: MobileTarget[] = [];
  const source = t.source;
  if (isPlatform(source)) {
    for (const artist of t.artists) {
      if (
        artist.id &&
        /^[a-zA-Z0-9_-]{1,100}$/.test(artist.id) &&
        artist.id !== "undefined" &&
        artist.id !== "0"
      )
        links.push({ source, kind: "artist", id: artist.id, title: artist.name });
    }
    if (t.album?.id && t.album.id !== "undefined" && t.album.id !== "0")
      links.push({ source, kind: "album", id: t.album.id, title: t.album.name });
  }
  return {
    links: links.length ? links : undefined,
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
  private result?: Result;
  private previous = new Map<number, Result>();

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

  /** 登录或页面会话变更后不再接受旧列表的选择 */
  invalidate() {
    this.cancel();
    this.previous.clear();
    this.result = undefined;
  }

  /** 只保留最近五个在线页面，避免返回时重新请求多页搜索结果 */
  private install(result: Result) {
    const old = this.result;
    if (
      old &&
      old.revision !== result.revision &&
      (isPlatform(old.view) || old.view === "detail" || old.view === "home") &&
      old.tracks.length + old.cards.length <= 1200
    ) {
      this.previous.set(old.revision, old);
      if (this.previous.size > 5) this.previous.delete(this.previous.keys().next().value!);
    }
    this.previous.delete(result.revision);
    this.result = result;
  }

  /** 首页推荐与历史分开入队，避免播放整组时混入最近播放 */
  private home(
    tracks: Track[],
    featured: MobileHome["featured"],
    cards: MobileCard[],
    incomplete: boolean,
  ): Result {
    return {
      view: "home",
      revision: ++this.revision,
      tracks: tracks.slice(0, 80),
      cards,
      shown: 0,
      next: 0,
      recent: this.history.slice(0, 6),
      home: {
        featured,
        favorites: this.favorites.length,
        history: this.history.length,
        incomplete,
      },
    };
  }

  /** 先显示本机内容，在线分区失败不影响离线曲库 */
  private async homepage(cmd: Browse, signal: AbortSignal) {
    const signedIn = accountStatus().signedIn.netease;
    const fallback = this.favorites.length
      ? this.favorites
      : this.history.filter((t) => t.source === "local");
    const local = this.home(fallback, this.favorites.length ? "favorites" : "local", [], false);
    this.result = local;
    this.publish(cmd, local, true);
    const [remote] = await Promise.all([
      discover(signedIn, signal),
      fallback.length || signedIn
        ? undefined
        : call<Track[]>("scan", null, signal)
            .then((tracks) => {
              if (!tracks.length || signal.aborted) return;
              // 与桌面端一样抽取本机歌曲，网络慢时也能先播放
              for (let i = 0; i < Math.min(30, tracks.length); i++) {
                const pick = i + Math.floor(Math.random() * (tracks.length - i));
                [tracks[i], tracks[pick]] = [tracks[pick], tracks[i]];
              }
              local.tracks = tracks.slice(0, 30);
              local.revision = ++this.revision;
              this.publish(cmd, local, true);
            })
            .catch(() => undefined),
    ]);
    return this.home(
      remote.daily.length ? remote.daily : local.tracks,
      remote.daily.length ? "daily" : local.home!.featured,
      remote.cards,
      remote.incomplete,
    );
  }

  /** 页面只收到协议路径，封面下标 0 留给详情头图 */
  private publish(cmd: Browse, result: Result, pending = false) {
    const { view, request, offset } = cmd;
    const { tracks, revision, home, recent, header, cards } = result;
    const row = (t: Track, i: number): MobileTrack => ({
      ...summary(t),
      favorite: this.favorites.some((item) => sameTrack(item, t)),
      thumbnail:
        (t.source === "streaming" ? "streaming-cover" : "cache") +
        "://list/" +
        view +
        "/" +
        revision +
        "/" +
        i,
    });
    const card = (item: MobileCard, index: number): MobileCard => ({
      ...item,
      cover: item.cover ? "cache://list/cards/" + revision + "/" + index : undefined,
    });
    const searchCards = isPlatform(view) && cmd.category && cmd.category !== "song";
    const end = isPlatform(view)
      ? tracks.length
      : Math.min(tracks.length, Math.max(result.shown, offset + 80));
    result.shown = searchCards ? cards.length : end;
    const page: MobilePage = {
      type: "page",
      view,
      request,
      revision,
      offset,
      pending,
      tracks: tracks.slice(offset, end).map((t, i) => row(t, offset + i)),
      cards: cards
        .slice(searchCards ? offset : 0)
        .map((item, i) => card(item, i + 1 + (searchCards ? offset : 0))),
      header: header && card(header, 0),
      total: result.total ?? (searchCards ? cards.length : tracks.length),
      home: home && { ...home, recent: recent!.map((t, i) => row(t, tracks.length + i)) },
    };
    host.notify(JSON.stringify(page));
  }

  /** 普通列表在本地分页，分类搜索按需请求下一页并核对结果版本 */
  async browse(cmd: Browse, queue: Entry[], queueRevision: number, downloads: () => Track[]) {
    this.cancel();
    const controller = (this.query = new AbortController());
    const { view, query, offset, request } = cmd;
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(view === "streaming" ? 120000 : 20000),
    ]);
    try {
      if (view === "queue") {
        if (offset && cmd.revision !== queueRevision) throw new Error();
        const tracks = queue.slice(offset, offset + 80).map((entry, i) => ({
          ...summary(entry.track, entry.entryId),
          favorite: this.favorites.some((item) => sameTrack(item, entry.track)),
          thumbnail:
            (entry.track.source === "streaming" ? "streaming-cover" : "cache") +
            "://list/queue/" +
            queueRevision +
            "/" +
            (offset + i),
        }));
        host.notify(
          JSON.stringify({
            type: "page",
            view,
            request,
            revision: queueRevision,
            offset,
            total: queue.length,
            tracks,
          } satisfies MobilePage),
        );
        return;
      }
      const saved =
        cmd.restore &&
        (cmd.restore === this.result?.revision ? this.result : this.previous.get(cmd.restore));
      if (saved && saved.view === view) {
        if (saved.home) {
          const { featured, incomplete } = saved.home;
          const restored = this.home(
            featured === "favorites" ? this.favorites : saved.tracks,
            featured,
            saved.cards,
            incomplete,
          );
          this.install(restored);
          return this.publish(cmd, restored);
        }
        this.install(saved);
        return this.publish(cmd, saved);
      }
      const active = this.result;
      if (
        offset &&
        (!active ||
          active.view !== view ||
          cmd.revision !== active.revision ||
          active.shown !== offset ||
          (active.search &&
            (active.search.query !== cmd.query || active.search.category !== cmd.category)))
      )
        throw new Error();
      if (offset && !isPlatform(view)) return this.publish(cmd, active!);
      let data: Catalog = { tracks: [], cards: [] };
      if (isPlatform(view)) {
        const from = offset ? active!.next : 0;
        data = await searchCatalog(view, query, cmd.category ?? "song", from, signal);
        signal.throwIfAborted();
        const count = data.tracks.length + data.cards.length;
        if (offset) {
          data.tracks = active!.tracks.concat(data.tracks);
          data.cards = active!.cards.concat(data.cards);
        }
        // 服务器有时高报总数，空页必须终止
        if (!count) data.total = offset;
        this.install({
          ...data,
          view,
          revision: offset ? active!.revision : ++this.revision,
          shown: offset,
          next: from + pageSize,
          search: { query, category: cmd.category },
        });
      } else if (view === "home") {
        const home = await this.homepage(cmd, signal);
        signal.throwIfAborted();
        this.result = home;
      } else {
        switch (view) {
          case "detail":
            if (!cmd.target) throw new Error();
            data = await loadDetail(cmd.target, signal);
            break;
          case "daily":
            data.tracks =
              active?.home?.featured === "daily" ? active.tracks : await dailySongs(signal);
            break;
          case "downloads":
            data.tracks = downloads();
            break;
          case "external":
            data.tracks = this.folder.id
              ? await call<Track[]>("scan", { folder: this.folder.id }, signal)
              : [];
            break;
          case "local":
            data.tracks = await call<Track[]>("scan", null, signal);
            break;
          case "streaming":
            data.tracks = accountStatus().server ? await syncServer(signal) : [];
            break;
          case "favorites":
            data.tracks = this.favorites;
            break;
          case "history":
            data.tracks = this.history;
            break;
          case "playlist":
            data.tracks = this.playlists.get(query) ?? [];
            break;
        }
        signal.throwIfAborted();
        this.install({ ...data, view, revision: ++this.revision, shown: 0, next: 0 });
      }
      this.publish(cmd, this.result!);
    } catch {
      if (!controller.signal.aborted)
        host.notify(
          JSON.stringify({
            type: "error",
            request,
            message: signal.aborted
              ? "请求超时"
              : view === "daily"
                ? "无法读取每日推荐，请检查 NCM 登录状态"
                : view === "external"
                  ? "目录不可用，请重新授权"
                  : view === "streaming"
                    ? "无法读取曲库，请检查账号、地址和局域网权限"
                    : "读取失败，请刷新重试",
          }),
        );
    }
  }

  /** 只给当前页面已经发布的卡片取图 */
  cardCover(revision: number, index: number) {
    const data = this.result;
    if (!data || data.revision !== revision) return;
    return (index === 0 ? data.header : data.cards[index - 1])?.cover;
  }

  /** 页面只能选取已发布的版本，不能直接指定待播放资源 */
  selection(view: Collection, revision: number, index: number) {
    const data = this.result;
    if (!data || view !== data.view || revision !== data.revision) return;
    if (data.recent && index >= data.tracks.length)
      return { list: data.recent, index: index - data.tracks.length };
    return index < data.shown ? { list: data.tracks, index } : undefined;
  }
}
