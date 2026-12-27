import type { AudioStreamInfo, Track } from "@shared/types/player";
import { AbLoop } from "./abLoop";
import { isPlatform } from "@shared/types/platform";
import { Comments } from "./comments";
import { Radio } from "./radio";
import { heartSongs, randomLiked } from "./personal";
import { LyricMatch } from "./lyricMatch";
import type {
  Recommendation,
  MobileSleep,
  MobileAudioFormat,
  MobileLyric,
  MobileLayoutMode,
  MobileQuality,
  MobileEffects,
  Collection,
  MobileCommand,
  MobileEvent,
  MobileMode,
  MobileState,
} from "@shared/types/mobile";
import { call, host } from "./host";
import { Library, restore, sameTrack, summary, type Entry } from "./library";
import {
  accountStatus,
  configure,
  fetchCover,
  mediaKey,
  scrobble,
  setNetwork,
  setPlugin,
  folderId,
  type MediaSource,
  type Accounts,
} from "./sources";

import { mobileSettings, preferences } from "@shared/defaults/mobile";
import { PlaybackSources, Unavailable } from "./playbackSources";
import { Offline } from "./offline";

const URL_PRELOAD_MS = 20000;

interface Status {
  generation: number;
  playing: boolean;
  position: number;
  duration: number;
  rate: number;
  channels: number;
  lyric?: MobileLyric;
  format?: MobileAudioFormat;
  stream?: AudioStreamInfo;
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
      view: Collection | "cards" | "tasks" | "comments";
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
type Edit = Extract<MobileCommand, { index: number; view: Collection }>;
interface Prepared {
  id: string;
  cancel: AbortController;
  key?: string;
  quality: MobileQuality;
  revision: number;
  sources: PlaybackSources;
  slot: string;
  waiting?: boolean;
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
  private prefs = preferences(restore("preferences", {}));
  private offline = new Offline(this.prefs, () => this.publish());
  private folderRevision = 0;
  private folders: MobileState["folders"];
  private library = new Library();
  private comments = new Comments();
  private radio?: Radio;
  private heartMode = false;
  private recommendation?: { kind: Recommendation; controller: AbortController };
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
  private sources = new PlaybackSources();
  private failures = 0;
  private skipping = false;
  private early?: { type: string; generation: number; position: number; reason: string };
  private lyrics = new LyricMatch(this.prefs);
  private requestedQuality?: MobileQuality;
  private switching = false;
  private format?: MobileAudioFormat;
  private loop = new AbLoop();
  private pendingSeeks = 0;
  private sleep?: MobileSleep;
  private timer?: AbortController;
  private options = restore<{ layout: MobileLayoutMode; effects: MobileEffects }>("playerOptions", {
    layout: "classic",
    effects: {
      enabled: false,
      preamp: 0,
      bands: Array(10).fill(0),
      normalization: false,
      pitchSync: true,
      pitch: 0,
    },
  });
  private lastSave = 0;
  private lastFrame = 0;

  /** 冷启动仅恢复位置和元数据，收到播放命令后重新取链 */
  constructor() {
    const effects = this.options.effects;
    if (effects.enabled || effects.normalization || effects.pitch || !effects.pitchSync)
      this.setEffects(effects);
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
    const saved = this.radio?.saved;
    host.save(
      "progress",
      JSON.stringify({
        id: (saved ? saved.entry : this.current)?.entryId,
        position: saved?.position ?? this.status.position,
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
      fm: this.radio?.options,
      heartMode: this.heartMode,
      recommending: this.recommendation?.kind,
      position,
      playing,
      duration,
      generation,
      rate,
      channels,
      abLoop: this.loop.state,
      audio:
        this.loaded && this.status.stream && this.format
          ? { ...this.status.stream, ...this.format }
          : undefined,
      speed: this.speed,
      loading: this.loading,
      error: this.error,
      favorite: this.library.favorites.some((t) => sameTrack(t, e?.track)),
      playlists: [...this.library.playlists.keys()],
      searchHistory: this.library.searchHistory,
      folder: this.library.folder.name,
      folders: this.folders,
      folderRevision: this.folderRevision,
      ...this.offline.status(e?.track),
      ...accountStatus(),
      ...this.options,
      preferences: this.prefs,
      ...this.lyrics.state(e),
      sleep: this.sleep,
      requestedQuality: this.requestedQuality,
      switching: this.switching,
      trial: this.loaded && !!this.sources.current?.trial,
    };
    host.notify(JSON.stringify(state));
  }

  /** 切换、编辑或变更输出设备时释放旧候选 */
  private discard() {
    if (this.prepared) {
      this.prepared.cancel.abort();
      host.discard(this.prepared.slot);
      this.prepared = undefined;
    }
  }

  /** 本地候选可以立即解码，在线链接留到最后 20 秒再取，避免长曲播完时过期 */
  private preload() {
    const { entries, mode } = this.queue;
    if (
      this.radio ||
      this.loop.state.enable ||
      !this.prefs.preloadNextTrack ||
      !this.current ||
      !this.status.playing ||
      (this.sleep && Date.now() >= this.sleep.deadline) ||
      entries.length < 2 ||
      mode === "one"
    )
      return;
    const diskOnly = this.status.duration - this.status.position > URL_PRELOAD_MS * this.speed;
    if (this.prepared && (!this.prepared.waiting || diskOnly)) return;
    const index = entries.indexOf(this.current) + 1;
    if (index === entries.length && mode === "shuffle") return;
    const next = entries[index % entries.length];
    const prepared: Prepared = {
      id: next.entryId,
      slot: host.random(12),
      key: mediaKey(next.track),
      quality: accountStatus().quality,
      revision: this.offline.fileRevision,
      cancel: new AbortController(),
      sources: new PlaybackSources(),
    };
    this.prepared = prepared;
    const signal = prepared.cancel.signal;
    void prepared.sources
      .resolve(next.track, signal, this.offline, this.prefs.allowTrialPlay, undefined, diskOnly)
      .then(async (source) => {
        if (this.prepared !== prepared) return;
        if (!source) {
          prepared.waiting = true;
          return;
        }
        if (source.path || source.offline)
          prepared.ready = await call<boolean>(
            "prepare",
            {
              path: source.path,
              folder: source.folder,
              offline: source.offline,
              prepared: prepared.slot,
            },
            signal,
          );
        else prepared.ready = true;
      })
      .catch(() => {
        // 保留失败标记，避免每个进度帧都重新请求，切歌时再正常加载
        if (this.prepared === prepared) host.discard(prepared.slot);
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
    if (this.skipping) this.pause();
    this.discard();
    this.queue.revision++;
    host.save("queue", JSON.stringify(this.queue));
  }

  /** 终止与当前目标冲突的任务，迟到事件不得覆盖新曲 */
  private reset(sameRound = false) {
    this.loop.cancel();
    this.pendingSeeks = 0;
    this.format = undefined;
    this.switching = this.skipping = false;
    this.early = undefined;
    this.library.tick(false);
    if (sameRound) this.session?.state(false);
    this.epoch++;
    this.active.abort();
    this.active = new AbortController();
    if (this.loading) host.stop();
    else host.pause();
    this.loading = this.loaded = this.status.playing = false;
    scrobble.onState(false);
    if (!sameRound) {
      this.loop = new AbLoop();
      scrobble.onStopped();
      void this.session?.stop();
      this.session = undefined;
      this.recorded = false;
      this.sources = new PlaybackSources();
      this.requestedQuality = undefined;
      this.comments.trackChanged();
      this.lyrics.reset();
    }
  }

  /** 暂停、切歌和切换账号时撤销未完成的推荐播放意图 */
  private cancelRecommendation() {
    this.recommendation?.controller.abort();
    this.recommendation = undefined;
  }

  /** 退出 FM 时恢复原队列的播放位置，等待用户继续播放 */
  private exitRadio(refreshMetadata = true) {
    this.cancelRecommendation();
    const saved = this.radio?.saved;
    this.radio?.close();
    this.radio = undefined;
    if (!saved) return;
    this.discard();
    this.reset();
    host.stop();
    this.current =
      saved.entry && this.queue.entries.includes(saved.entry) ? saved.entry : this.queue.entries[0];
    this.intent = this.resume = false;
    this.status = {
      playing: false,
      generation: 0,
      position: this.current === saved.entry ? saved.position : 0,
      duration: this.current?.track.duration ?? 0,
      rate: 0,
      channels: 0,
    };
    this.error = "";
    this.checkpoint();
    this.publish();
    if (refreshMetadata && this.current) this.metadata(this.current);
  }

  /** 随机挑选本机或红心歌曲，未登录和网络失败时仍可从本机播放 */
  private async lucky(online: boolean, signal: AbortSignal) {
    const first = online && Math.random() < 0.5;
    const pick = () => randomLiked(signal).catch(() => undefined);
    if (first) {
      const track = await pick();
      if (track) return track;
    }
    const local = await call<Track[]>("scan", null, signal);
    return local.length
      ? local[Math.floor(Math.random() * local.length)]
      : online && !first
        ? pick()
        : undefined;
  }

  /** 首批推荐成功后再切换，失败或取消均保留原播放 */
  private async recommend(cmd: Extract<MobileCommand, { type: "recommend" }>) {
    const { kind, options } = cmd;
    const account = accountStatus();
    if (
      this.interrupted ||
      this.recommendation ||
      (kind !== "luck" && !account.signedIn.netease) ||
      account.accountRevision !== cmd.accountRevision
    )
      return;
    const controller = new AbortController();
    const { signal } = controller;
    this.recommendation = { kind, controller };
    this.publish();
    try {
      if (kind === "luck") {
        const track = await this.lucky(account.signedIn.netease, signal);
        signal.throwIfAborted();
        if (!track) throw new Error();
        if (!this.radio && this.loaded && sameTrack(track, this.current?.track)) {
          this.cancelRecommendation();
          if (!this.status.playing) this.dispatch({ type: "play" });
          else this.publish();
          return;
        }
        const added = this.insert(track, "luck");
        this.radio?.close();
        this.radio = undefined;
        this.heartMode = false;
        this.choose(added);
      } else if (kind === "heart") {
        const tracks = await heartSongs(signal, this.current?.track);
        signal.throwIfAborted();
        if (!tracks.length) throw new Error();
        this.replace(tracks, "heart", 0);
      } else if (kind === "fm") {
        const saved = this.radio?.saved ?? { entry: this.current, position: this.status.position };
        const radio = new Radio(options ?? { mode: "DEFAULT" }, saved);
        const cancel = () => radio.close();
        signal.addEventListener("abort", cancel);
        const song = await radio.next(signal);
        signal.throwIfAborted();
        signal.removeEventListener("abort", cancel);
        if (!this.radio) saved.position = this.status.position;
        this.radio?.close();
        this.radio = radio;
        this.heartMode = false;
        this.choose(entry(song, "fm"));
      }
    } catch {
      if (signal.aborted) return;
      this.cancelRecommendation();
      host.notify(
        JSON.stringify({
          type: "notice",
          message:
            kind === "luck"
              ? "曲库里还没有歌曲"
              : kind === "fm"
                ? "私人 FM 开启失败，请稍后重试"
                : "心动模式不可用，请先在 NCM 喜欢歌曲后重试",
        }),
      );
      this.publish();
    }
  }

  /** FM 不回绕普通队列，续推失败后停下并保留重试入口 */
  private async advanceRadio(automatic: boolean) {
    const radio = this.radio;
    if (!radio || this.recommendation) return;
    const controller = new AbortController();
    this.recommendation = { kind: "fm", controller };
    this.publish();
    try {
      const track = await radio.next(controller.signal);
      controller.signal.throwIfAborted();
      this.choose(entry(track, "fm"), automatic);
    } catch {
      if (controller.signal.aborted) return;
      this.reset();
      this.status.position = 0;
      this.error = "私人 FM 续推失败，请点下一首重试";
      this.pause();
    }
  }

  /** 从命中的预载槽位或新音源开始一轮播放 */
  private choose(next: Entry, automatic = false) {
    this.cancelRecommendation();
    let prepared = this.prepared;
    const source = prepared?.sources.current;
    if (
      prepared?.ready &&
      prepared.id === next.entryId &&
      source &&
      prepared.key === mediaKey(next.track) &&
      prepared.quality === accountStatus().quality &&
      prepared.revision === this.offline.fileRevision &&
      (source.refreshAt === undefined || Date.now() < source.refreshAt)
    )
      this.prepared = undefined;
    else {
      this.discard();
      prepared = undefined;
    }
    this.reset();
    if (!automatic) this.failures = 0;
    if (prepared) this.sources = prepared.sources;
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

  /** 曲终尊重单曲循环，跳过坏曲时保留当前顺序，避免在随机队尾重复尝试 */
  private step(delta: number, reason: "manual" | "ended" | "skip" = "manual") {
    if (this.radio) {
      if (delta > 0) void this.advanceRadio(reason === "skip");
      return;
    }
    const { entries, mode } = this.queue;
    if (!entries.length) return;
    const index = this.current ? entries.indexOf(this.current) : -1;
    if (reason === "ended" && mode === "one" && this.current) return this.choose(this.current);
    if (reason !== "skip" && mode === "shuffle" && delta === 1 && index === entries.length - 1) {
      this.shuffle(false);
      this.saveQueue();
    }
    this.choose(entries[(index + delta + entries.length) % entries.length], reason === "skip");
  }

  /** 缩略图只进入原生缓存，歌词可以在界面重新订阅后重发 */
  private metadata(e: Entry, local?: MobileLyric) {
    const signal = this.active.signal;
    void this.lyrics.load(e, local);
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

  /** 仅在当前解码代次稳定播放时计时，暂停、拖动和切歌会取消等待 */
  private watchLoop() {
    if (!this.status.playing || !this.intent || this.pendingSeeks) return;
    this.loop.watch(this.status.generation, () => this.repeatSection());
  }

  /** 曲尾和 B 点可能在同一帧到达，定位完成前不能再触发一次 */
  private repeatSection() {
    const { pointA, enable } = this.loop.state;
    if (!enable || pointA === null || this.pendingSeeks || !this.intent) return;
    if (this.sleep && Date.now() >= this.sleep.deadline) {
      if (!this.sleep.waitEnd) this.stopForSleep();
      return;
    }
    this.schedule("seek", pointA);
  }

  /** 串行提交引擎操作，暂停立即生效，取链和预载可独立取消 */
  private schedule(
    action: "play" | "seek" | "route" | "speed",
    value?: number,
    prepared?: Prepared,
    change?: { sources: PlaybackSources; quality: MobileQuality },
  ) {
    const e = this.current;
    if (!e) return;
    this.loop.cancel();
    if (action === "seek") this.pendingSeeks++;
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
          const sources = change?.sources ?? this.sources;
          const candidate = change || prepared ? sources.current : undefined;
          const source =
            candidate && (candidate.refreshAt === undefined || candidate.refreshAt > Date.now())
              ? candidate
              : await sources.resolve(
                  e.track,
                  signal,
                  this.offline,
                  this.prefs.allowTrialPlay,
                  change?.quality ?? this.requestedQuality,
                );
          signal.throwIfAborted();
          if (!source) throw new Unavailable("暂无可用音源");
          state = await call<Status>(
            "load",
            {
              path: source.path,
              folder: source.folder,
              offline: source.offline,
              url: source.url,
              streaming: source.streaming,
              position: this.status.position,
              prepared: prepared && (source.path || source.offline) ? prepared.slot : undefined,
            },
            signal,
          );
          signal.throwIfAborted();
          if (change) {
            this.sources = sources;
            this.requestedQuality = change.quality;
          }
          this.format = state.format;
          const { pointA, pointB } = this.loop.state;
          if ((pointA ?? 0) > state.duration || (pointB ?? 0) > state.duration)
            this.loop = new AbLoop();
          this.loaded = fresh = true;
          this.session ??= source.session;
          if (!this.recorded) this.metadata(e, state.lyric);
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
        if (action === "seek") this.pendingSeeks--;
        const early = this.early;
        this.early = undefined;
        if (early && early.generation === this.status.generation && this.intent)
          return this.finish(early.type, early.position, early.reason);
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
        this.watchLoop();
        this.preload();
      })
      .catch((error: Error) => {
        if (epoch !== this.epoch) return;
        if (change && !this.loaded && error.message !== "[Device]") {
          this.reset(true);
          host.notify(JSON.stringify({ type: "notice", message: "音质切换失败，正在恢复播放" }));
          this.schedule("play");
          return;
        }
        this.failed(error);
      })
      .finally(() => {
        if (prepared) host.discard(prepared.slot);
      });
  }

  /** 取链、加载、定位和播放中的失败共用同一轮预算，换源不重复计数 */
  private failed(error: Error) {
    const track = this.current?.track;
    if (!track) return;
    this.discard();
    this.reset(true);
    this.checkpoint();
    if (this.intent && this.sources.recover(error.message)) {
      this.schedule("play");
      return;
    }
    this.sources = new PlaybackSources();
    const unavailable =
      error instanceof Unavailable ||
      (!folderId(track) &&
        ["[SourceNotFound]", "[DecodeFailed]", "[HttpStatus:404]", "[HttpStatus:410]"].includes(
          error.message,
        ));
    this.error =
      error instanceof Unavailable
        ? error.message
        : error.message === "[Device]"
          ? "播放中断，请检查输出设备"
          : folderId(track)
            ? "外部文件不可用，请重新授权目录"
            : track.source === "local"
              ? "无法播放，请检查文件是否仍在本机"
              : "音源不可用，请检查网络或账号权限";
    if (unavailable) this.failures++;
    if (
      !unavailable ||
      !this.intent ||
      !this.prefs.skipUnavailable ||
      this.failures >= (this.radio ? 5 : Math.min(5, this.queue.entries.length)) ||
      (this.sleep && Date.now() >= this.sleep.deadline)
    ) {
      if (this.failures >= 5) this.error = "连续 5 首无法播放，已停止自动跳过";
      this.pause();
      return;
    }
    this.error += "，即将播放下一首";
    this.skipping = this.loading = true;
    this.publish();
    const signal = this.active.signal;
    void call("delay", 1000, signal)
      .then(() => {
        if (signal.aborted || !this.intent) return;
        if (this.sleep && Date.now() >= this.sleep.deadline) return this.stopForSleep();
        this.step(1, "skip");
      })
      .catch(() => {
        if (!signal.aborted) this.pause();
      });
  }

  /** 音效串行写入原生引擎，确认后再保存配置，不阻塞进度帧 */
  private setEffects(effects: MobileEffects) {
    this.pending = this.pending
      .then(async () => {
        this.discard();
        const { stream, generation } = await call<Status>("effects", effects);
        if (this.loaded && generation === this.status.generation) this.status.stream = stream;
        this.options.effects = effects;
        host.save("playerOptions", JSON.stringify(this.options));
        this.preload();
        this.publish();
      })
      .catch(() => host.notify(JSON.stringify({ type: "notice", message: "无法应用音效" })));
  }

  /** 原生延时不依赖页面存活，前台恢复和曲终再核对截止时间 */
  private setSleep(minutes: number, waitEnd: boolean) {
    if (!Number.isInteger(minutes) || minutes < 0 || minutes > 1440) return;
    this.timer?.abort();
    this.sleep = undefined;
    if (minutes) {
      const delay = minutes * 60000;
      this.sleep = { minutes, deadline: Date.now() + delay, waitEnd };
      const timer = (this.timer = new AbortController());
      void call("delay", delay, timer.signal)
        .then(() => {
          if (timer.signal.aborted) return;
          if (waitEnd) {
            this.loop.cancel();
            this.loop.state.enable = false;
            this.discard();
            this.publish();
          } else this.stopForSleep();
        })
        .catch(() => {});
    } else this.preload();
    this.publish();
  }

  /** 到点取消打断恢复和下一首预载，停在本曲末尾时再次播放从头开始 */
  private stopForSleep(ended = false) {
    this.timer?.abort();
    this.sleep = undefined;
    this.resume = false;
    this.discard();
    if (ended) {
      this.reset();
      this.status.position = 0;
    }
    this.pause();
  }

  /** 先取得目标音质再重开当前曲，保留暂停状态、进度与本轮播放计数 */
  private async switchQuality(quality: MobileQuality) {
    const current = this.current;
    if (
      !current ||
      !isPlatform(current.track.source) ||
      this.loading ||
      this.switching ||
      this.interrupted
    )
      return;
    const signal = this.active.signal;
    this.switching = true;
    this.publish();
    try {
      const sources = new PlaybackSources();
      await sources.resolve(
        current.track,
        signal,
        this.offline,
        this.prefs.allowTrialPlay,
        quality,
      );
      signal.throwIfAborted();
      this.discard();
      this.reset(true);
      this.schedule("play", undefined, undefined, { sources, quality });
    } catch {
      if (signal.aborted) return;
      this.switching = false;
      this.publish();
      host.notify(JSON.stringify({ type: "notice", message: "无法获取所选音质，已保留当前播放" }));
    }
  }

  /** 手动暂停、耳机拔出均撤销自动恢复 */
  private pause() {
    this.loop.cancel();
    this.cancelRecommendation();
    this.intent = false;
    this.discard();
    if (this.loading) {
      this.reset(true);
      this.sources = new PlaybackSources();
      this.error = "";
    }
    this.status.playing = false;
    host.pause();
    this.session?.state(false);
    scrobble.onState(false);
    this.checkpoint();
    this.publish();
  }

  /** 清空时同步作废预载、播放意图及可恢复的位置 */
  private clearQueue() {
    this.heartMode = false;
    this.cancelRecommendation();
    this.radio?.close();
    this.radio = undefined;
    this.queue.entries = [];
    this.queue.order = [];
    this.saveQueue();
    this.reset();
    this.current = undefined;
    this.intent = this.resume = false;
    this.status = { position: 0, duration: 0, generation: 0, playing: false, rate: 0, channels: 0 };
    this.error = "";
    host.stop();
    this.checkpoint();
    this.publish();
  }

  /** 用户主动替换队列时结束 FM，按照原有播放模式建立顺序 */
  private replace(tracks: Track[], origin: string, index: number) {
    this.radio?.close();
    this.radio = undefined;
    this.heartMode = origin === "heart";
    if (this.heartMode) this.queue.mode = "list";
    this.queue.entries = tracks.map((t) => entry(t, origin));
    this.queue.order = this.queue.entries.map((e) => e.entryId);
    const selected = this.queue.entries[index];
    if (this.queue.mode === "shuffle") {
      this.current = selected;
      this.shuffle(true);
    }
    this.saveQueue();
    this.choose(selected);
  }

  /** 下一首与试试手气都插入当前播放位置，并同步保存随机播放前的顺序 */
  private insert(track: Track, origin: string) {
    const added = entry(track, origin);
    const current = this.radio ? this.radio.saved.entry : this.current;
    const { entries, order } = this.queue;
    entries.splice(current ? entries.indexOf(current) + 1 : 0, 0, added);
    order.splice(current ? order.indexOf(current.entryId) + 1 : 0, 0, added.entryId);
    this.saveQueue();
    return added;
  }

  /** 追加时保留重复条目的独立身份，空队列从首个新增项开始播放 */
  private append(tracks: Track[], view: Collection) {
    const { entries, order } = this.queue;
    const start = entries.length;
    for (const track of tracks) {
      const item = entry(track, view);
      entries.push(item);
      order.push(item.entryId);
    }
    this.saveQueue();
    if (!this.current) return this.choose(entries[start]);
    this.publish();
    this.preload();
  }

  /** 同一批次按列表顺序一次提交，版本过期时整批拒绝 */
  private batch(cmd: Extract<MobileCommand, { type: "batch" }>) {
    const { request, action, view } = cmd;
    const reply: Extract<MobileEvent, { type: "managed" }> = { type: "managed", request };
    try {
      const tracks = this.library.selected(cmd);
      if (!tracks.length) throw new Error();
      if (action === "append") this.append(tracks, view);
      else if (action === "download") reply.options = { queued: this.offline.enqueueMany(tracks) };
      else {
        const name = cmd.name?.trim();
        if (action !== "favorite" && (action !== "playlist" || !name || name.length > 50))
          throw new Error();
        this.library.collectMany(tracks, action === "playlist" ? name : undefined);
        this.publish();
      }
    } catch {
      reply.error = "批量操作失败，请刷新后重试";
    }
    host.notify(JSON.stringify(reply));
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
    if (type === "downloadRow") return this.offline.enqueue(track, false);
    if (type === "deleteRow" && view === "downloads") {
      this.discard();
      return void this.offline.clean("deleteDownload", track);
    }
    if (type === "like" || type === "addTo") {
      this.library.collect(track, type === "addTo" ? cmd.name : undefined);
      return this.publish();
    }
    if (type === "playNext") {
      if (this.radio) return;
      const added = this.insert(track, view);
      if (!this.current) return this.choose(added);
    } else if (result) {
      const { list } = result;
      if (type === "append" || type === "appendAll") {
        return this.append(type === "append" ? [track] : list, view);
      } else if (type === "select") {
        return this.replace(list, view, result.index);
      } else return;
    } else {
      if (type === "select") {
        this.radio?.close();
        this.radio = undefined;
        return this.choose(entries[index]);
      }
      if (type === "remove") {
        const [removed] = entries.splice(index, 1);
        this.queue.order = this.queue.order.filter((id) => id !== removed.entryId);
        if (!entries.length) return this.clearQueue();
        this.saveQueue();
        if (this.current === removed) return this.choose(entries[index % entries.length]);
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
      case "fft":
        return host.fft(cmd.enabled === true);
      case "abLoop":
        if (cmd.entryId !== this.current?.entryId || !this.status.duration || this.skipping) return;
        this.loop.edit(cmd.action, this.status.duration, cmd.value);
        if (this.loop.state.enable) this.discard();
        else this.preload();
        this.watchLoop();
        return this.publish();
      case "recommend":
        return void this.recommend(cmd);
      case "heartExit":
        if (
          this.heartMode &&
          cmd.entryId === this.current?.entryId &&
          cmd.accountRevision === accountStatus().accountRevision
        ) {
          this.heartMode = false;
          this.publish();
        }
        return;
      case "fmDislike":
      case "fmExit":
        if (
          !this.radio ||
          this.current?.entryId !== cmd.entryId ||
          accountStatus().accountRevision !== cmd.accountRevision
        )
          return;
        if (cmd.type === "fmExit") return this.exitRadio();
        if (this.recommendation) return;
        this.radio.dislike(this.status.position);
        return this.step(1);
      case "comments": {
        if ("entryId" in cmd)
          return void this.comments.load(
            cmd,
            this.current?.entryId === cmd.entryId ? this.current.track : undefined,
          );
        const { view, revision, row } = cmd;
        const selection = this.library.selection(view, revision, row);
        const track =
          view === "queue" && revision === this.queue.revision
            ? this.queue.entries[row]?.track
            : selection?.list[selection.index];
        return void this.comments.load(cmd, track);
      }
      case "cancelComments":
        return this.comments.cancel(cmd.request);
      case "cancelCloud":
        return this.library.cancelCloud(cmd.request);
      case "preference": {
        const { key, value } = cmd;
        if (
          !Object.prototype.hasOwnProperty.call(mobileSettings, key) ||
          !mobileSettings[key].some((item) => item === value) ||
          this.prefs[key] === value
        )
          return;
        if (key === "cacheLimit" && this.offline.status().transfer) {
          host.notify(JSON.stringify({ type: "notice", message: "请先暂停下载任务" }));
          return;
        }
        Object.assign(this.prefs, { [key]: value });
        host.save("preferences", JSON.stringify(this.prefs));
        if ((key === "skipUnavailable" || key === "allowTrialPlay") && this.skipping)
          return this.pause();
        if (key === "preloadNextTrack" || key === "allowTrialPlay") {
          this.discard();
          this.preload();
        }
        if (key === "enableOnlineTTMLLyric") {
          this.lyrics.cancel();
          if (this.current && this.loaded) void this.lyrics.load(this.current);
        }
        if (key === "wifiOnly") return this.offline.reconcile();
        if (key === "cacheLimit") {
          this.discard();
          return void this.offline.clean("trim");
        }
        return this.publish();
      }
      case "layout":
        if (!["classic", "fullCover", "fullLyric", "apple"].includes(cmd.layout)) return;
        this.options.layout = cmd.layout;
        host.save("playerOptions", JSON.stringify(this.options));
        return this.publish();
      case "effects":
        return this.setEffects(cmd.effects);
      case "sleep":
        return this.setSleep(cmd.minutes, cmd.waitEnd);
      case "quality":
        if (cmd.entryId === this.current?.entryId) return void this.switchQuality(cmd.quality);
        return;
      case "offset":
      case "lyricSearch":
      case "lyricPreview":
      case "lyricApply":
      case "lyricRestore":
      case "lyricCancel":
        if (this.current && cmd.entryId === this.current.entryId)
          return void this.lyrics.handle(cmd, this.current, () => this.publish());
        return;
      case "thumbnail": {
        const { view, index, revision, request } = cmd;
        const controller = new AbortController();
        this.thumbnails.set(request, controller);
        const row =
          view !== "cards" &&
          view !== "tasks" &&
          view !== "comments" &&
          this.library.selection(view, revision, index);
        const track =
          view === "tasks"
            ? this.offline.thumbnail(revision, index)
            : view === "queue" && revision === this.queue.revision
              ? this.queue.entries[index]?.track
              : row && row.list[row.index];
        const result =
          view === "comments"
            ? this.comments.thumbnail(revision, index, controller.signal)
            : view === "cards"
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
        if (this.skipping) return this.pause();
        this.publish();
        this.discard();
        return this.preload();
      case "network":
        if (accountStatus().cellular === cmd.cellular) return;
        setNetwork(cmd.cellular);
        this.discard();
        this.preload();
        return this.offline.reconcile();
      case "storage":
        return void this.offline.measure();
      case "transfer":
        return this.offline.control(cmd.action, cmd.id);
      case "cancelDownload":
        return this.offline.control("cancel");
      case "cache":
      case "download":
        if (this.current && this.current.entryId === cmd.entryId)
          this.offline.enqueue(this.current.track, cmd.type === "cache");
        return;
      case "deleteDownload":
      case "clearCache":
        if ("entryId" in cmd && cmd.entryId !== this.current?.entryId) return;
        this.discard();
        return void this.offline.clean(cmd.type, this.current?.track);
      case "configure": {
        const changed = configure(cmd.accounts);
        this.comments.cancel();
        this.cancelRecommendation();
        if (changed.netease) this.heartMode = false;
        if (changed.netease && this.radio) this.exitRadio(false);
        this.library.invalidate();
        this.lyrics.cancel();
        const source = this.current?.track.source;
        this.discard();
        if (
          (this.loaded || this.loading || this.switching || this.recorded) &&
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
        return this.offline.reconcile(true);
      }
      case "snapshot":
        if (this.sleep && !this.sleep.waitEnd && Date.now() >= this.sleep.deadline)
          this.stopForSleep();
        else this.publish();
        if (this.current) this.lyrics.publish(this.current);
        return;
      case "detach":
        host.fft(false);
        this.comments.cancel();
        this.lyrics.cancel();
        return this.library.invalidate();
      case "checkpoint":
        return this.checkpoint();
      case "clearQueue":
        if (cmd.revision === this.queue.revision) return this.clearQueue();
        return this.publish();
      case "batch":
        return this.batch(cmd);
      case "suggest":
        return void this.library.suggest(cmd);
      case "searchHistory":
        this.library.remember(cmd);
        return this.publish();
      case "manage":
        return void this.library
          .manage(cmd, this.queue.entries, this.queue.revision)
          .then(() => this.publish());
      case "browse":
        return void this.library.browse(cmd, this.queue.entries, this.queue.revision, () =>
          this.offline.list(),
        );
      case "downloadRow":
      case "deleteRow":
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
        if (this.radio || (this.heartMode && cmd.mode === "shuffle")) return;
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
        if (this.skipping) this.pause();
        if (this.interrupted || this.loading) return;
        this.failures = 0;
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
          if (this.skipping) this.pause();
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

  /** 播放结果返回前可能已经收到引擎错误，按代次归属到对应的加载 */
  event(type: string, generation: number, position: number, reason = ""): void {
    if (!this.loaded || !this.status.playing || generation !== this.status.generation) {
      if (
        this.intent &&
        !this.skipping &&
        (this.loading || (this.loaded && !this.status.playing)) &&
        (type === "sourceError" || type === "failure" || type === "ended")
      )
        this.early = { type, generation, position, reason };
      return;
    }
    if (this.pendingSeeks && (type === "ended" || type === "position")) return;
    if (type === "position") {
      if (this.sleep && !this.sleep.waitEnd && Date.now() >= this.sleep.deadline)
        return this.stopForSleep();
      if (
        this.loop.state.enable &&
        this.loop.state.pointB !== null &&
        position >= this.loop.state.pointB
      )
        return this.repeatSection();
      if (position > this.status.position) this.failures = 0;
      this.status.position = position;
      if (this.prepared?.waiting && this.status.duration - position <= URL_PRELOAD_MS * this.speed)
        this.preload();
      this.session?.position(position);
      if (host.now() - this.lastSave >= 10000) this.checkpoint();
      if (host.now() - this.lastFrame >= 200) {
        this.lastFrame = host.now();
        host.notify(JSON.stringify({ type, position, generation }));
      }
    } else this.finish(type, position, reason);
  }

  /** 仅处理已归属到本曲的终止事件，定时关闭优先于自动接续 */
  private finish(type: string, position: number, reason: string) {
    if (this.sleep && Date.now() >= this.sleep.deadline) return this.stopForSleep(type === "ended");
    if (type === "ended" && this.loop.state.enable) return this.repeatSection();
    if (type === "ended" && this.intent) this.step(1, "ended");
    else if (type === "failure" || type === "sourceError") {
      if (type === "sourceError" && Number.isFinite(position) && position >= 0)
        this.status.position = position;
      this.failed(new Error(type === "failure" ? "[Device]" : reason));
    }
  }
}
