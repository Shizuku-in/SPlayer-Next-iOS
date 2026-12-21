import type { Track } from "@shared/types/player";
import type { Collection, MobileCommand, MobileMode, MobileState } from "@shared/types/mobile";
import { call, host } from "./host";
import { Library, restore, sameTrack, summary, type Entry } from "./library";
import {
  accountStatus,
  configure,
  fetchCover,
  fetchLyrics,
  scrobble,
  setNetwork,
  setPlugin,
  folderId,
  type MediaSource,
  type Accounts,
} from "./sources";

import { Offline } from "./offline";

interface Status {
  generation: number;
  playing: boolean;
  position: number;
  duration: number;
  rate: number;
  channels: number;
  lyric?: string;
}
interface StoredQueue {
  entries: Entry[];
  order: string[];
  mode: MobileMode;
  revision: number;
}
type Command =
  | MobileCommand
  | {
      type: "thumbnail";
      view: Collection | "cards";
      index: number;
      revision: number;
      request: string;
    }
  | { type: "cancelThumbnail"; request: string }
  | { type: "interrupt" | "checkpoint" | "route" | "detach" }
  | { type: "resume"; allowed: boolean }
  | { type: "plugin"; id: string }
  | { type: "network"; cellular: boolean }
  | { type: "directory"; id: string; name: string; folders?: MobileState["folders"] }
  | { type: "configure"; accounts: Accounts };
type Edit = Extract<MobileCommand, { index: number }>;
interface Prepared {
  id: string;
  cancel: AbortController;
  source?: MediaSource;
  ready?: boolean;
}

/** 生成独立条目标识，重复曲目可以共存 */
function entry(track: Track, originId: string): Entry {
  return {
    track,
    entryId: host.random(12),
    context: { originId, originType: "page", provider: track.source },
  };
}

/** 核心持有唯一队列，网络和音频操作提交前均核对代次 */
export class PlaybackController {
  private offline = new Offline();
  private folderRevision = 0;
  private folders: MobileState["folders"];
  private library = new Library();
  private thumbnails = new Map<string, AbortController>();
  private queue = restore<StoredQueue>("queue", {
    entries: [],
    order: [],
    mode: "list",
    revision: 0,
  });
  private current?: Entry;
  private status: Status = {
    generation: 0,
    playing: false,
    position: 0,
    duration: 0,
    rate: 0,
    channels: 0,
  };
  private speed = 1;
  private intent = false;
  private interrupted = false;
  private resume = false;
  private loaded = false;
  private loading = false;
  private error = "";
  private sequence = 0;
  private epoch = 0;
  private pending = Promise.resolve();
  private active = new AbortController();
  private prepared?: Prepared;
  private session?: MediaSource["session"];
  private recorded = false;
  private retry = false;
  private lyric = "";
  private lastSave = 0;
  private lastFrame = 0;

  /** 冷启动仅恢复位置和元数据，收到播放命令后重新取链 */
  constructor() {
    const saved = restore("progress", { id: "", position: 0, speed: 1 });
    this.current = this.queue.entries.find((e) => e.entryId === saved.id);
    if (this.current) {
      this.status.position = saved.position;
      this.status.duration = this.current.track.duration;
      this.speed = saved.speed;
    }
  }

  /** 位置单独落盘，避免定时重写整条队列 */
  private checkpoint() {
    host.save(
      "progress",
      JSON.stringify({
        id: this.current?.entryId,
        position: this.status.position,
        speed: this.speed,
      }),
    );
    this.library.tick(this.status.playing);
    this.lastSave = host.now();
  }

  /** 每个状态包均为完整快照，进度帧不占状态序号 */
  private publish() {
    const e = this.current;
    const { position, playing, duration, generation, rate, channels } = this.status;
    const state: MobileState = {
      type: "state",
      sequence: ++this.sequence,
      queueRevision: this.queue.revision,
      count: this.queue.entries.length,
      index: e ? this.queue.entries.indexOf(e) : -1,
      current: e ? summary(e.track, e.entryId) : null,
      mode: this.queue.mode,
      position,
      playing,
      duration,
      generation,
      rate,
      channels,
      speed: this.speed,
      loading: this.loading,
      error: this.error,
      favorite: this.library.favorites.some((t) => sameTrack(t, e?.track)),
      playlists: [...this.library.playlists.keys()],
      folder: this.library.folder.name,
      folders: this.folders,
      folderRevision: this.folderRevision,
      ...this.offline.status(e?.track),
      ...accountStatus(),
    };
    host.notify(JSON.stringify(state));
  }

  /** 切换、编辑或变更输出设备时释放旧候选 */
  private discard() {
    if (this.prepared) {
      this.prepared.cancel.abort();
      host.discard(this.prepared.id);
      this.prepared = undefined;
    }
  }

  /** 随机队尾在曲终时才重排，避免提前加载错误候选 */
  private preload() {
    const { entries, mode } = this.queue;
    if (
      !this.current ||
      !this.status.playing ||
      entries.length < 2 ||
      mode === "one" ||
      this.prepared
    )
      return;
    const index = entries.indexOf(this.current) + 1;
    if (index === entries.length && mode === "shuffle") return;
    const next = entries[index % entries.length];
    const prepared: Prepared = { id: next.entryId, cancel: new AbortController() };
    this.prepared = prepared;
    const signal = prepared.cancel.signal;
    void this.offline
      .resolve(next.track, signal)
      .then(async (source) => {
        if (this.prepared !== prepared) return;
        prepared.source = source;
        if (source.path || source.offline)
          prepared.ready = await call<boolean>(
            "prepare",
            {
              path: source.path,
              folder: source.folder,
              offline: source.offline,
              prepared: prepared.id,
            },
            signal,
          );
      })
      .catch(() => {
        if (this.prepared === prepared) this.discard();
      });
  }

  /** 保留当前项并打乱其余条目，跨轮时避免连续播放同一项 */
  private shuffle(keep: boolean) {
    const items = this.queue.entries;
    for (let i = items.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [items[i], items[j]] = [items[j], items[i]];
    }
    const index = this.current ? items.indexOf(this.current) : -1;
    if (keep && index > 0) items.unshift(...items.splice(index, 1));
    if (!keep && index === 0 && items.length > 1) items.push(items.shift()!);
  }

  /** 编辑后旧页面的行号失效 */
  private saveQueue() {
    this.discard();
    this.queue.revision++;
    host.save("queue", JSON.stringify(this.queue));
  }

  /** 终止与当前目标冲突的任务，迟到事件不得覆盖新曲 */
  private reset(sameRound = false) {
    this.library.tick(false);
    this.epoch++;
    this.active.abort();
    this.active = new AbortController();
    if (this.loading) host.stop();
    else host.pause();
    this.loading = this.loaded = this.status.playing = false;
    scrobble.onState(false);
    if (!sameRound) {
      scrobble.onStopped();
      void this.session?.stop();
      this.session = undefined;
      this.recorded = this.retry = false;
      this.lyric = "";
    }
  }

  /** 从命中的预载槽位或新音源开始一轮播放 */
  private choose(next: Entry) {
    let prepared = this.prepared?.id === next.entryId ? this.prepared : undefined;
    if (
      prepared?.source &&
      ((!prepared.source.path && !prepared.source.offline) || prepared.ready) &&
      (!prepared.source.refreshAt || Date.now() < prepared.source.refreshAt)
    ) {
      this.prepared = undefined;
    } else {
      this.discard();
      prepared = undefined;
    }
    this.reset();
    this.current = next;
    this.intent = !this.interrupted;
    this.resume = false;
    this.status = {
      position: 0,
      generation: 0,
      duration: next.track.duration,
      playing: false,
      rate: 0,
      channels: 0,
    };
    this.checkpoint();
    this.schedule("play", undefined, prepared);
  }

  /** 自动曲终尊重单曲循环，显式操作始终切换曲目 */
  private step(delta: number, ended = false) {
    const { entries, mode } = this.queue;
    if (!entries.length) return;
    const index = this.current ? entries.indexOf(this.current) : -1;
    if (ended && mode === "one" && this.current) return this.choose(this.current);
    if (mode === "shuffle" && delta === 1 && index === entries.length - 1) {
      this.shuffle(false);
      this.saveQueue();
    }
    this.choose(entries[(index + delta + entries.length) % entries.length]);
  }

  /** 缩略图只进入原生缓存，歌词可以在界面重新订阅后重发 */
  private metadata(e: Entry, local?: string) {
    const signal = this.active.signal;
    const notify = (text?: string | null) => {
      if (signal.aborted) return;
      this.lyric = text ?? "";
      host.notify(JSON.stringify({ type: "lyric", entryId: e.entryId, text: this.lyric }));
    };
    if (e.track.source === "local") notify(local);
    else
      void fetchLyrics(e.track, signal)
        .then(notify)
        .catch(() => notify());
    void fetchCover(e.track, signal)
      .then((data) => {
        if (data && !signal.aborted)
          host.notify(
            JSON.stringify({
              type: "artwork",
              entryId: e.entryId,
              data,
              streaming: e.track.source === "streaming",
            }),
          );
      })
      .catch(() => {});
  }

  /** 串行提交引擎操作，暂停立即生效，取链和预载可独立取消 */
  private schedule(
    action: "play" | "seek" | "route" | "speed",
    value?: number,
    prepared?: Prepared,
  ) {
    const e = this.current;
    if (!e) return;
    const epoch = this.epoch;
    const signal = this.active.signal;
    this.error = "";
    if (!this.loaded) this.loading = true;
    this.publish();
    this.pending = this.pending
      .then(async () => {
        if (epoch !== this.epoch) return;
        let state: Status | undefined;
        let fresh = false;
        if (!this.loaded) {
          let source =
            prepared?.source ?? (await this.offline.resolve(e.track, signal, this.retry));
          if (epoch !== this.epoch) return;
          const load = () =>
            call<Status>(
              "load",
              {
                path: source.path,
                folder: source.folder,
                offline: source.offline,
                url: source.url,
                streaming: source.streaming,
                position: this.status.position,
                prepared: prepared?.ready ? prepared.id : undefined,
              },
              signal,
            );
          try {
            state = await load();
          } catch (error) {
            if (!source.offline || signal.aborted) throw error;
            source = await this.offline.resolve(e.track, signal, true);
            state = await load();
          }
          if (epoch !== this.epoch) return;
          this.loaded = fresh = true;
          this.session ??= source.session;
          this.metadata(e, state.lyric);
          if (this.speed !== 1) state = await call<Status>("speed", this.speed, signal);
        }
        if (action === "seek") {
          state = await call<Status>("seek", value, signal);
          this.session?.seek(state.position);
        } else if (action === "route" && !fresh)
          state = await call<Status>("rebuild", null, signal);
        else if (action === "speed") state = await call<Status>("speed", value, signal);
        if (epoch !== this.epoch) return;
        if (this.intent && !(state ?? this.status).playing)
          state = await call<Status>("play", null, signal);
        if (epoch !== this.epoch) return;
        if (state) this.status = state;
        if (!this.intent && this.status.playing) {
          host.pause();
          this.status.playing = false;
        }
        this.loading = false;
        this.session?.state(this.status.playing);
        scrobble.onState(this.status.playing);
        if (this.status.playing && !this.recorded) {
          scrobble.onTrackLoaded(e.track, e.context, this.status.duration, true);
          this.library.played(e.track);
          this.recorded = true;
        }
        this.checkpoint();
        this.publish();
        this.preload();
      })
      .catch(() => {
        if (epoch !== this.epoch) return;
        this.loading = false;
        this.loaded = false;
        this.error = folderId(e.track)
          ? "外部文件不可用，请重新授权目录"
          : e.track.source === "local"
            ? "无法播放，请检查文件是否仍在本机"
            : "音源不可用，请检查网络或账号权限";
        this.pause();
      });
  }

  /** 手动暂停、耳机拔出均撤销自动恢复 */
  private pause() {
    this.intent = false;
    this.status.playing = false;
    host.pause();
    this.session?.state(false);
    scrobble.onState(false);
    this.checkpoint();
    this.publish();
  }

  /** 仅接受当前列表版本和有效行号，保留重复入队项的身份 */
  private edit(cmd: Edit) {
    const { entries, mode, revision } = this.queue;
    const { index, view, type, to } = cmd;
    if (!Number.isSafeInteger(index) || index < 0) return;
    const result = this.library.selection(view, cmd.revision, index);
    const track =
      view === "queue" && cmd.revision === revision
        ? entries[index]?.track
        : result?.list[result.index];
    if (!track) return this.publish();
    if (type === "like" || type === "addTo") {
      this.library.collect(track, type === "addTo" ? cmd.name : undefined);
      return this.publish();
    }
    if (type === "playNext") {
      const added = entry(track, view);
      const after = this.current ? entries.indexOf(this.current) + 1 : 0;
      const ordered = this.current ? this.queue.order.indexOf(this.current.entryId) + 1 : 0;
      entries.splice(after, 0, added);
      this.queue.order.splice(ordered, 0, added.entryId);
      this.saveQueue();
      if (!this.current) return this.choose(added);
    } else if (result) {
      const { list } = result;
      if (type === "append" || type === "appendAll") {
        const added = (type === "append" ? [track] : list).map((t) => entry(t, view));
        for (const item of added) {
          entries.push(item);
          this.queue.order.push(item.entryId);
        }
        this.saveQueue();
        if (!this.current) return this.choose(added[0]);
      } else if (type === "select") {
        this.queue.entries = list.map((t) => entry(t, view));
        this.queue.order = this.queue.entries.map((e) => e.entryId);
        const selected = this.queue.entries[result.index];
        if (mode === "shuffle") {
          this.current = selected;
          this.shuffle(true);
        }
        this.saveQueue();
        return this.choose(selected);
      } else return;
    } else {
      if (type === "select") return this.choose(entries[index]);
      if (type === "remove") {
        const [removed] = entries.splice(index, 1);
        this.queue.order = this.queue.order.filter((id) => id !== removed.entryId);
        this.saveQueue();
        if (this.current === removed) {
          if (entries.length) return this.choose(entries[index % entries.length]);
          this.reset();
          this.current = undefined;
          this.intent = false;
          this.status = {
            position: 0,
            duration: 0,
            generation: 0,
            playing: false,
            rate: 0,
            channels: 0,
          };
          this.error = "";
          host.stop();
          this.checkpoint();
        }
      } else if (type === "move" && to !== undefined && Number.isSafeInteger(to) && entries[to]) {
        entries.splice(to, 0, ...entries.splice(index, 1));
        if (mode !== "shuffle") this.queue.order = entries.map((e) => e.entryId);
        this.saveQueue();
      } else return;
    }
    this.publish();
    this.preload();
  }

  /** 系统、锁屏与页面共用同一命令入口 */
  dispatch(cmd: Command) {
    switch (cmd.type) {
      case "thumbnail": {
        const { view, index, revision, request } = cmd;
        const controller = new AbortController();
        this.thumbnails.set(request, controller);
        const row = view !== "cards" && this.library.selection(view, revision, index);
        const track =
          view === "queue" && revision === this.queue.revision
            ? this.queue.entries[index]?.track
            : row && row.list[row.index];
        const result =
          view === "cards"
            ? this.library.cardCover(revision, index, controller.signal)
            : track
              ? fetchCover(track, controller.signal, true)
              : Promise.resolve(undefined);
        void result
          .catch(() => undefined)
          .then((data) => {
            if (this.thumbnails.delete(request))
              host.notify(JSON.stringify({ type: "thumbnail", request, data }));
          });
        return;
      }
      case "cancelThumbnail":
        this.thumbnails.get(cmd.request)?.abort();
        this.thumbnails.delete(cmd.request);
        return;
      case "directory":
        this.folderRevision++;
        this.folders = cmd.folders;
        this.library.invalidateFolders();
        this.library.folder = { id: cmd.id, name: cmd.name };
        this.discard();
        if (
          this.current &&
          folderId(this.current.track) &&
          folderId(this.current.track) !== cmd.id &&
          !cmd.folders?.some((folder) => folder.id === folderId(this.current!.track))
        ) {
          this.reset();
          this.intent = false;
          host.stop();
          this.checkpoint();
        }
        return this.publish();
      case "plugin":
        setPlugin(cmd.id);
        this.discard();
        return this.preload();
      case "network":
        if (accountStatus().cellular === cmd.cellular) return;
        setNetwork(cmd.cellular);
        this.discard();
        this.preload();
        return this.publish();
      case "cancelDownload":
        this.offline.cancel();
        return this.publish();
      case "cache":
      case "download":
      case "deleteDownload":
      case "clearCache":
        if ("entryId" in cmd && cmd.entryId !== this.current?.entryId) return;
        this.discard();
        return void this.offline.run(cmd.type, this.current?.track, () => this.publish());
      case "configure": {
        const changed = configure(cmd.accounts);
        this.library.invalidate();
        this.offline.cancel();
        const source = this.current?.track.source;
        this.discard();
        if (
          (this.loaded || this.loading) &&
          source &&
          source !== "local" &&
          source !== "plugin" &&
          changed[source]
        ) {
          this.reset();
          this.intent = false;
          host.stop();
          this.checkpoint();
        }
        this.preload();
        return this.publish();
      }
      case "snapshot":
        this.publish();
        if (this.current)
          host.notify(
            JSON.stringify({ type: "lyric", entryId: this.current.entryId, text: this.lyric }),
          );
        return;
      case "detach":
        return this.library.invalidate();
      case "checkpoint":
        return this.checkpoint();
      case "manage":
        return void this.library
          .manage(cmd, this.queue.entries, this.queue.revision)
          .then(() => this.publish());
      case "browse":
        return void this.library.browse(cmd, this.queue.entries, this.queue.revision, () =>
          this.offline.list(),
        );
      case "select":
      case "append":
      case "like":
      case "addTo":
      case "playNext":
      case "appendAll":
      case "move":
      case "remove":
        return this.edit(cmd);
      case "favorite":
      case "collect":
        if (this.current)
          this.library.collect(this.current.track, cmd.type === "collect" ? cmd.name : undefined);
        return this.publish();
      case "mode": {
        if (this.queue.mode === cmd.mode) return;
        if (cmd.mode === "shuffle") this.shuffle(true);
        else if (this.queue.mode === "shuffle") {
          const order = new Map(this.queue.order.map((id, i) => [id, i]));
          this.queue.entries.sort((a, b) => order.get(a.entryId)! - order.get(b.entryId)!);
        }
        this.queue.mode = cmd.mode;
        this.saveQueue();
        this.publish();
        return this.preload();
      }
      case "interrupt":
        if (!this.interrupted) this.resume = this.intent && this.status.playing;
        this.interrupted = true;
        return this.pause();
      case "pause":
        this.resume = false;
        return this.pause();
      case "resume":
        if (!this.interrupted) return;
        this.interrupted = false;
        this.intent = cmd.allowed && this.resume;
        this.resume = false;
        if (!this.intent) return;
        this.discard();
        return this.schedule("route");
      case "route":
        this.discard();
        if (this.loaded && !this.interrupted) this.schedule("route");
        return;
      case "play":
        if (this.interrupted) return;
        this.intent = true;
        return this.schedule("play");
      case "previous":
      case "next":
        return this.step(cmd.type === "next" ? 1 : -1);
      case "seek":
        if (
          this.current &&
          Number.isFinite(cmd.position) &&
          cmd.position >= 0 &&
          cmd.position <= this.status.duration
        ) {
          if (!this.loaded && !this.loading) {
            this.status.position = cmd.position;
            this.checkpoint();
            return this.publish();
          }
          this.schedule("seek", cmd.position);
        }
        return;
      case "speed":
        if (![0.75, 1, 1.25, 1.5, 2].includes(cmd.speed)) return;
        this.speed = cmd.speed;
        if (this.loaded) return this.schedule("speed", cmd.speed);
        this.checkpoint();
        return this.publish();
    }
  }

  /** 过滤旧代次。网络源只从最后确认的位置重试一次 */
  event(type: string, generation: number, position: number) {
    if (!this.loaded || !this.status.playing || generation !== this.status.generation) return;
    if (type === "position") {
      this.status.position = position;
      this.session?.position(position);
      if (host.now() - this.lastSave >= 10000) this.checkpoint();
      if (host.now() - this.lastFrame >= 200) {
        this.lastFrame = host.now();
        host.notify(JSON.stringify({ type, position, generation }));
      }
    } else if (type === "ended" && this.intent) this.step(1, true);
    else if (type === "sourceError" && !this.retry && this.current?.track.source !== "local") {
      this.retry = true;
      this.discard();
      this.status.position = position;
      this.reset(true);
      this.schedule("play");
    } else if (type === "failure" || type === "sourceError") {
      this.loaded = false;
      this.error = "播放中断，请检查音源或输出设备后重试";
      this.pause();
    }
  }
}
