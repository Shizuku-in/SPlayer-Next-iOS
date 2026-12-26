import type { PlaybackQueueItem, Track } from "@shared/types/player";
import type {
  Collection,
  MobileCommand,
  MobilePage,
  MobileTrack,
  MobileCard,
  MobileTarget,
  MobileHome,
  MobileEvent,
  ListOrder,
} from "@shared/types/mobile";
import { call, host } from "./host";
import { localGroups, type Group } from "./groups";
import { cloudCandidates, matchCloud, uploadCloud } from "./cloud";
import { personal, manageOnline } from "./personal";
import {
  accountStatus,
  syncServer,
  serverGroups,
  serverSongs,
  serverCover,
  fetchCover,
} from "./sources";
import { isPlatform } from "@shared/types/platform";
import {
  dailySongs,
  discover,
  loadDetail,
  pageSize,
  searchCatalog,
  suggestions,
  type Catalog,
} from "./catalog";

interface Result extends Catalog {
  view: Collection;
  revision: number;
  shown: number;
  next: number;
  search?: Pick<Browse, "category" | "query">;
  home?: Omit<MobileHome, "recent">;
  recent?: Track[];
  groups?: Group[];
  query?: string;
  stats?: MobilePage["stats"];
  unfiltered?: Track[];
  filter?: string;
  plays?: number[];
  order?: ListOrder;
  original?: Pick<Result, "tracks" | "plays">;
}

export type Entry = PlaybackQueueItem & { entryId: string };
type Browse = Extract<MobileCommand, { type: "browse" }>;

/** 从内部固定键恢复检查点，业务数据仅通过绑定参数写入 */
export function restore<T>(
  key:
    | "downloads"
    | "downloadTasks"
    | "preferences"
    | "queue"
    | "progress"
    | "favorites"
    | "playlists"
    | "history"
    | "searchHistory"
    | "ranking"
    | "listening"
    | "playerOptions"
    | "lyricPreferences",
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
  searchHistory = restore<string[]>("searchHistory", []);
  private suggesting?: AbortController;
  history = restore<Track[]>("history", []);
  private revision = 0;
  private result?: Result;
  private previous = new Map<number, Result>();
  private query?: AbortController;
  private changing?: AbortController;
  private cloudRequest?: string;
  private candidates?: { request: string; song: Track; tracks: Track[] };
  private listening = restore("listening", {
    plays: 0,
    duration: 0,
    daily: {} as Record<string, number>,
  });
  private ranking = restore<{ track: Track; count: number }[]>("ranking", []);
  private started?: number;

  /** 用播放状态之间的实际时间统计，拖动进度条不会增加听歌时长 */
  tick(playing: boolean) {
    const now = host.now();
    if (this.started !== undefined) {
      this.listening.duration += Math.max(0, now - this.started);
      host.save("listening", JSON.stringify(this.listening));
    }
    this.started = playing ? now : undefined;
  }

  /** 同一轮播放只在第一次成功出声时调用 */
  played(track: Track) {
    this.history = [track, ...this.history.filter((t) => !sameTrack(t, track))].slice(0, 100);
    host.save("history", JSON.stringify(this.history));
    this.listening.plays++;
    const now = new Date();
    const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].join("-");
    const daily = this.listening.daily;
    daily[day] = (daily[day] ?? 0) + 1;
    const keys = Object.keys(daily);
    if (keys.length > 90) delete daily[keys[0]];
    host.save("listening", JSON.stringify(this.listening));
    const prior = this.ranking.find((item) => sameTrack(item.track, track));
    this.ranking = [
      { track, count: (prior?.count ?? 0) + 1 },
      ...this.ranking.filter((item) => item !== prior),
    ].slice(0, 500);
    host.save("ranking", JSON.stringify(this.ranking));
  }

  /** 收藏和自建歌单使用与队列一致的稳定身份 */
  collect(track: Track, name?: string) {
    if (name) return this.collectMany([track], name);
    this.favorites = this.favorites.some((t) => sameTrack(t, track))
      ? this.favorites.filter((t) => !sameTrack(t, track))
      : [track, ...this.favorites];
    host.save("favorites", JSON.stringify(this.favorites));
  }

  /** 批量收藏只添加缺少的歌曲，已有收藏不会被反选移除 */
  collectMany(tracks: Track[], name?: string) {
    const list = name ? (this.playlists.get(name) ?? []) : this.favorites;
    /** 与 sameTrack 保持一致，批量去重只遍历一次 */
    const key = (t: Track) => JSON.stringify([t.source, t.id, t.serverId, t.serverRevision]);
    const seen = new Set(list.map(key));
    const added = tracks.filter((t) => {
      const id = key(t);
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
    if (name) {
      this.playlists.set(name, list.concat(added));
      host.save("playlists", JSON.stringify([...this.playlists]));
    } else {
      this.favorites = added.concat(list);
      host.save("favorites", JSON.stringify(this.favorites));
    }
  }

  /** 只记主动提交的关键词，与桌面端一样最多保留 20 条 */
  remember(cmd: Extract<MobileCommand, { type: "searchHistory" }>) {
    const word = cmd.word.trim();
    if (cmd.action === "clear") this.searchHistory = [];
    else if (word && word.length <= 120) {
      this.searchHistory = this.searchHistory.filter((item) => item !== word);
      if (cmd.action === "add") this.searchHistory = [word, ...this.searchHistory].slice(0, 20);
    }
    host.save("searchHistory", JSON.stringify(this.searchHistory));
  }

  /** 联想与正式检索互不占用列表版本，失败时仍能提交搜索 */
  async suggest({ request, source, query }: Extract<MobileCommand, { type: "suggest" }>) {
    this.suggesting?.abort();
    if (!query.trim() || !isPlatform(source)) return;
    const controller = (this.suggesting = new AbortController());
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(6000)]);
    const items = await suggestions(source, query.trim(), signal).catch(() => []);
    if (!controller.signal.aborted)
      host.notify(JSON.stringify({ type: "suggestions", request, items } satisfies MobileEvent));
  }

  /** 页面离开只取消查询，不干扰已提交的播放 */
  cancel() {
    this.suggesting?.abort();
    this.query?.abort();
    this.query = undefined;
  }

  /** 授权变更后禁止从历史分类继续引用旧文件 */
  invalidateFolders() {
    for (const [key, item] of this.previous)
      if (item.view === "external" || item.header?.source === "local") this.previous.delete(key);
    if (this.result?.view === "external" || this.result?.header?.source === "local")
      this.result = undefined;
  }

  /** 登录或页面会话变更后不再接受旧列表的选择 */
  invalidate() {
    this.cancel();
    this.changing?.abort();
    this.changing = undefined;
    this.cloudRequest = undefined;
    this.candidates = undefined;
    this.previous.clear();
    this.result = undefined;
  }

  /** 只保留最近五个在线页面，避免返回时重新请求多页搜索结果 */
  private install(result: Result) {
    const old = this.result;
    // 仅保留进入详情的那一份分类，切换分类不叠加整库引用
    if (result.groups) {
      for (const [key, item] of this.previous) if (item.groups) this.previous.delete(key);
    }
    if (
      old &&
      old.revision !== result.revision &&
      (isPlatform(old.view) ||
        old.view === "detail" ||
        old.view === "home" ||
        (old.groups && result.view === "detail") ||
        (old.view === "personal" && result.view === "detail")) &&
      (old.groups ||
        (old.unfiltered ?? old.original?.tracks ?? old.tracks).length + old.cards.length <= 1200)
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

  /** 在未分页的快照上排列，播放、封面、统计与批量操作共用同一顺序 */
  private arrange(data: Result, order: ListOrder) {
    const { field, desc, word } = order;
    const source = data.original ?? { tracks: data.tracks, plays: data.plays };
    const text = word.trim().toLowerCase();
    data.revision = ++this.revision;
    data.shown = 0;
    data.order = order;
    if (field === "none" && !text) {
      data.order = undefined;
      data.original = undefined;
      data.tracks = source.tracks;
      data.plays = source.plays;
      return;
    }
    data.original = source;
    const rows = source.tracks.flatMap((track, index) => {
      const artist = track.artists.map((a) => a.name).join(" / ");
      const album = track.album?.name ?? "";
      if (text && ![track.title, artist, album].some((value) => value.toLowerCase().includes(text)))
        return [];
      const key =
        field === "duration"
          ? track.duration
          : (field === "album" ? album : field === "artist" ? artist : track.title)
              .toLowerCase()
              // QuickJS 无 Intl.Collator，按数字长度排列曲目编号
              .replace(/\d+/g, (digits) => {
                const number = digits.replace(/^0+(?=\d)/, "");
                return number.length.toString().padStart(6, "0") + number;
              });
      return [{ track, index, key }];
    });
    if (field !== "none")
      rows.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0) * (desc ? -1 : 1));
    data.tracks = rows.map((r) => r.track);
    data.plays = source.plays && rows.map((r) => source.plays![r.index]);
  }

  /** 页面只收到协议路径，封面下标 0 留给详情头图 */
  private publish(cmd: Browse, result: Result, pending = false) {
    const { view, request, offset } = cmd;
    const { tracks, revision, home, recent, header, cards } = result;
    const row = (t: Track, i: number): MobileTrack => ({
      ...summary(t),
      plays: result.plays?.[i],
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
      id: index && result.groups ? revision + "_" + index : item.id,
      cover:
        item.cover || item.source === "local"
          ? "cache://list/cards/" + revision + "/" + index
          : undefined,
    });
    const searchCards =
      (isPlatform(view) && cmd.category && cmd.category !== "song") ||
      (view !== "detail" && !home && !!cards.length);
    const cardEnd =
      searchCards && !isPlatform(view)
        ? Math.min(cards.length, Math.max(result.shown, offset + 60))
        : cards.length;
    const end = isPlatform(view)
      ? tracks.length
      : Math.min(tracks.length, Math.max(result.shown, offset + 80));
    result.shown = searchCards ? cardEnd : end;
    const page: MobilePage = {
      type: "page",
      view,
      request,
      revision,
      offset,
      pending,
      order: result.order,
      loaded:
        isPlatform(view) && !searchCards ? (result.original?.tracks ?? tracks).length : undefined,
      stats: result.stats,
      filter: result.filter,
      profile: result.profile && {
        ...result.profile,
        avatar: result.profile.avatar ? "cache://list/cards/" + revision + "/0" : undefined,
      },
      tracks: tracks.slice(offset, end).map((t, i) => row(t, offset + i)),
      cards: cards
        .slice(searchCards ? offset : 0, cardEnd)
        .map((item, i) => card(item, i + 1 + (searchCards ? offset : 0))),
      header: header && card(header, 0),
      total:
        result.total ??
        (searchCards
          ? cards.length
          : isPlatform(view)
            ? (result.original?.tracks.length ?? tracks.length)
            : tracks.length),
      home: home && { ...home, recent: recent!.map((t, i) => row(t, tracks.length + i)) },
    };
    host.notify(JSON.stringify(page));
  }

  /** 普通列表在本地分页，分类搜索按需请求下一页并核对结果版本 */
  async browse(cmd: Browse, queue: Entry[], queueRevision: number, downloads: () => Track[]) {
    const { view, query, offset, request } = cmd;
    // 队列滚动只读内存，不打断后面的资料库查询或创建网络超时任务
    if (view === "queue") {
      if (offset && cmd.revision !== queueRevision) return;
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
    this.cancel();
    const controller = (this.query = new AbortController());
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(
        view === "streaming" || view === "personal" || cmd.target?.source === "streaming"
          ? 120000
          : 20000,
      ),
    ]);
    try {
      if (cmd.order) {
        const data = this.result;
        if (
          !data ||
          data.revision !== cmd.revision ||
          data.view !== view ||
          data.home ||
          data.groups ||
          offset
        )
          throw new Error();
        this.arrange(data, cmd.order);
        return this.publish(cmd, data);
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
          (active.original && active.search ? active.original.tracks.length : active.shown) !==
            offset ||
          (active.search &&
            (active.search.query !== cmd.query || active.search.category !== cmd.category)))
      )
        throw new Error();
      if (offset && !isPlatform(view)) return this.publish(cmd, active!);
      let data: Omit<Result, "view" | "revision" | "next" | "shown"> = { tracks: [], cards: [] };
      if (isPlatform(view)) {
        const from = offset ? active!.next : 0;
        data = await searchCatalog(view, query, cmd.category ?? "song", from, signal);
        signal.throwIfAborted();
        const count = data.tracks.length + data.cards.length;
        if (offset) {
          data.tracks = (active!.original?.tracks ?? active!.tracks).concat(data.tracks);
          data.cards = active!.cards.concat(data.cards);
        }
        // 服务器有时高报总数，空页必须终止
        if (!count) data.total = offset;
        const result: Result = {
          ...data,
          view,
          revision: offset ? active!.revision : ++this.revision,
          shown: offset,
          next: from + pageSize,
          search: { query, category: cmd.category },
        };
        if (offset && active?.order) {
          this.arrange(result, active.order);
          this.result = result;
          return this.publish({ ...cmd, offset: 0 }, result);
        }
        this.install(result);
      } else if (view === "home") {
        const home = await this.homepage(cmd, signal);
        signal.throwIfAborted();
        this.result = home;
      } else {
        switch (view) {
          case "detail":
            if (!cmd.target) throw new Error();
            if (cmd.target.source === "local" || cmd.target.source === "streaming") {
              const [rev, index] = cmd.target.id.split("_").map(Number);
              const parent = active?.revision === rev ? active : this.previous.get(rev);
              const group = parent?.groups?.[index - 1];
              if (
                !parent ||
                index > parent.shown ||
                !group ||
                group.card.source !== cmd.target.source ||
                group.card.kind !== cmd.target.kind
              )
                throw new Error();
              data.tracks = group.tracks ?? (await serverSongs(group.card, signal));
              data.header = { ...group.card, id: cmd.target.id, trackCount: data.tracks.length };
            } else data = await loadDetail(cmd.target, signal);
            break;
          case "daily":
            data.tracks =
              active?.home?.featured === "daily" ? active.tracks : await dailySongs(signal);
            break;
          case "downloads":
            data.tracks = downloads();
            break;
          case "personal":
            if (!accountStatus().signedIn.netease) break;
            if (query === "cloud") {
              const filter = cmd.filter?.trim() ?? "";
              const reuse =
                active?.unfiltered && active.revision === cmd.revision && active.filter !== filter;
              const snapshot = reuse
                ? { tracks: active.unfiltered!, profile: active.profile }
                : await personal(query, signal);
              const text = filter.toLowerCase();
              data.profile = snapshot.profile;
              data.unfiltered = snapshot.tracks;
              data.filter = filter;
              data.tracks = text
                ? snapshot.tracks.filter((t) =>
                    [t.title, t.album?.name, ...t.artists.map((a) => a.name)].some((name) =>
                      name?.toLowerCase().includes(text),
                    ),
                  )
                : snapshot.tracks;
            } else data = await personal(query, signal);
            break;
          case "stats": {
            this.tick(this.started !== undefined);
            const ranked = [...this.ranking].sort((a, b) => b.count - a.count);
            data.tracks = ranked.map((item) => item.track);
            data.plays = ranked.map((item) => item.count);
            data.stats = this.listening;
            break;
          }
          case "external":
          case "local": {
            if (view === "external" && !this.folder.id) break;
            const tracks = await call<Track[]>(
              "scan",
              view === "external" ? { folder: this.folder.id } : null,
              signal,
            );
            if (query === "album" || query === "artist" || query === "folder")
              data.groups = localGroups(tracks, query);
            else data.tracks = tracks;
            break;
          }
          case "streaming":
            if (!accountStatus().server) break;
            if (query === "artist" || query === "album" || query === "playlist")
              data.groups = await serverGroups(query, signal);
            else data.tracks = await syncServer(signal);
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
        if (data.groups) data.cards = data.groups.map((g) => g.card);
        this.install({ ...data, query, view, revision: ++this.revision, shown: 0, next: 0 });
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
              : view === "personal"
                ? "无法读取个人音乐，请检查 NCM 登录状态"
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

  /** 取消只作用于页面发起的那次云盘请求 */
  cancelCloud(request: string) {
    if (this.cloudRequest === request) this.changing?.abort();
    if (this.candidates?.request === request) this.candidates = undefined;
  }

  /** 修改只接受当前快照，成功后清除返回栈中可能失效的个人数据 */
  async manage(
    cmd: Extract<MobileCommand, { type: "manage" }>,
    queue: Entry[],
    queueRevision: number,
  ) {
    const { request, action, view, revision, row } = cmd;
    const value = cmd.value?.trim() ?? "";
    const reply: Extract<MobileEvent, { type: "managed" }> = { type: "managed", request };
    const controller = new AbortController();
    try {
      const data = this.result;
      if (
        this.changing ||
        cmd.accountRevision !== accountStatus().accountRevision ||
        (view === "queue"
          ? revision !== queueRevision
          : !data || view !== data.view || revision !== data.revision)
      )
        throw new Error();
      this.changing = controller;
      const selected = row === undefined ? undefined : this.selection(view, revision, row);
      const song =
        row === undefined
          ? undefined
          : view === "queue"
            ? queue[row]?.track
            : selected?.list[selected.index];
      if (row !== undefined && !song) throw new Error();
      if (action === "deleteCloud" && (view !== "personal" || data?.query !== "cloud" || !song))
        throw new Error();
      if (
        action === "cloudUpload" ||
        action === "cloudSearch" ||
        action === "cloudMatch" ||
        action === "cloudReset"
      ) {
        if (!song || !accountStatus().signedIn.netease) throw new Error();
        this.cloudRequest = request;
        const signal = controller.signal;
        if (action === "cloudUpload") {
          if (view !== "local" && view !== "external") throw new Error();
          reply.options = await uploadCloud(song, request, signal);
        } else {
          if (view !== "personal" || data?.query !== "cloud") throw new Error();
          if (action === "cloudSearch") {
            this.candidates = undefined;
            if (!value || value.length > 120) throw new Error();
            const tracks = await cloudCandidates(value, signal);
            signal.throwIfAborted();
            this.candidates = { request, song, tracks };
            reply.options = { candidates: tracks.map((t) => summary(t)) };
            return;
          }
          let target: Track | undefined;
          if (action === "cloudMatch") {
            const results = this.candidates;
            if (
              !results ||
              results.song !== song ||
              results.request !== cmd.search ||
              cmd.candidate === undefined ||
              !Number.isSafeInteger(cmd.candidate)
            )
              throw new Error();
            target = results.tracks[cmd.candidate];
            if (!target) throw new Error();
          }
          await matchCloud(song, target, signal);
          this.candidates = undefined;
        }
        signal.throwIfAborted();
      } else if (action === "clearHistory" && view === "history") {
        this.history = [];
        host.save("history", "[]");
      } else if (
        (view === "playlist" || (view === "local" && action === "create")) &&
        ["create", "rename", "delete", "removeSong"].includes(action)
      ) {
        const key = data!.query ?? "";
        const tracks = this.playlists.get(key);
        if (action === "create" || action === "rename") {
          if (!value || this.playlists.has(value)) throw new Error();
          if (action === "rename") {
            if (!tracks) throw new Error();
            this.playlists.delete(key);
          }
          this.playlists.set(value, action === "rename" ? tracks! : []);
        } else if (view === "playlist" && tracks) {
          if (action === "delete") this.playlists.delete(key);
          else if (song)
            this.playlists.set(
              key,
              tracks.filter((t) => !sameTrack(t, song)),
            );
          else throw new Error();
        } else throw new Error();
        host.save("playlists", JSON.stringify([...this.playlists]));
      } else {
        if (!accountStatus().signedIn.netease || (action === "create" && view !== "personal"))
          throw new Error();
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]);
        reply.options = await manageOnline(
          action,
          value,
          song,
          view === "detail" ? data?.header : undefined,
          signal,
        );
        signal.throwIfAborted();
      }
      if (action !== "inspect") {
        for (const [key, item] of this.previous)
          if (item.view === "personal" || item.header?.source === "netease" || item.home)
            this.previous.delete(key);
      }
    } catch {
      if (controller.signal.aborted) reply.cancelled = true;
      else
        reply.error =
          action === "cloudUpload"
            ? "上传失败，请检查文件、网络和云盘权限"
            : "操作失败，请检查名称、登录状态和权限后刷新";
    } finally {
      if (this.changing === controller) {
        this.changing = undefined;
        this.cloudRequest = undefined;
      }
      host.notify(JSON.stringify(reply));
    }
  }

  /** 只给当前页面已经发布的卡片取图 */
  async cardCover(revision: number, index: number, signal: AbortSignal) {
    const data = this.result;
    if (!data || data.revision !== revision) return;
    if (data.groups && index > data.shown) return;
    const card = index === 0 ? data.header : data.cards[index - 1];
    if (card?.source === "local") {
      const track = index === 0 ? data.tracks[0] : data.groups?.[index - 1]?.tracks?.[0];
      if (track) return fetchCover(track, signal, true);
      return;
    }
    const url = card?.cover ?? (index === 0 ? data.profile?.avatar : undefined);
    if (!url) return;
    if (card?.source === "streaming") return serverCover(url, signal);
    return call<string>("artwork", { url }, signal);
  }

  /** 全选用排除行号表示，未翻到的本地分页也能参与操作 */
  selected(cmd: Extract<MobileCommand, { type: "batch" }>) {
    const data = this.result;
    if (
      !data ||
      data.revision !== cmd.revision ||
      data.view !== cmd.view ||
      data.home ||
      data.groups ||
      cmd.indices.some((i) => !Number.isSafeInteger(i) || i < 0 || i >= data.shown)
    )
      return [];
    const indices = new Set(cmd.indices);
    return data.tracks.filter((_, i) => indices.has(i) !== cmd.all);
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
