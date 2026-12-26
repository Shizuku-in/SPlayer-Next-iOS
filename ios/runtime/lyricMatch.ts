import type { MobilePreferences } from "@shared/defaults/mobile";
import type { LyricChoice, MobileCommand, MobileLyric } from "@shared/types/mobile";
import type { Track } from "@shared/types/player";
import { isPlatform, PLATFORM_SHORT_NAME } from "@shared/types/platform";
import { restore, summary, type Entry } from "./library";
import { host } from "./host";
import { searchCatalog } from "./catalog";
import { fetchLyrics } from "./sources";
import { fetchTTML, searchTTML, type TTMLChoice } from "./ttml";

type Candidate = Track | TTMLChoice;

interface Preference {
  offsetMs: number;
  track?: Candidate;
}
type MatchCommand = Extract<
  MobileCommand,
  {
    type: "lyricSearch" | "lyricPreview" | "lyricApply" | "lyricRestore" | "lyricCancel" | "offset";
  }
>;

/** 区分不同平台和服务器的同名媒体，队列中的重复项共用设置 */
function key(track: Track) {
  return JSON.stringify([track.source, track.id, track.serverId, track.serverRevision]);
}

/** 候选列表和歌词预览独立于资料库，保存时仅记来源标识和元数据 */
export class LyricMatch {
  private prefs = new Map(restore<[string, Preference][]>("lyricPreferences", []));
  private auto?: AbortController;
  private query?: AbortController;
  private results?: {
    entry: string;
    id: string;
    tracks: Candidate[];
    preview?: { index: number; lyric: MobileLyric };
  };
  private original?: MobileLyric;
  private lyric: MobileLyric = { text: "" };

  /** 在线匹配沿用核心偏好，关闭后不再请求 TTML */
  constructor(private settings: MobilePreferences) {}

  /** 页面只接收已确认的偏移和匹配来源 */
  state(entry?: Entry) {
    const pref = entry && this.prefs.get(key(entry.track));
    const song =
      pref?.track?.source === "ttml" && !this.settings.enableOnlineTTMLLyric
        ? undefined
        : pref?.track;
    return {
      offsetMs: pref?.offsetMs ?? 0,
      match:
        song?.source === "ttml"
          ? "TTML · " + song.title
          : song && isPlatform(song.source)
            ? PLATFORM_SHORT_NAME[song.source] + " · " + song.title
            : undefined,
    };
  }

  /** 撤销未完成的搜索与预览，保留正在播放的歌词 */
  cancel() {
    this.query?.abort();
    this.results = undefined;
  }

  /** 切歌后迟到的自动取词不再覆盖当前结果 */
  reset() {
    this.cancel();
    this.auto?.abort();
    this.lyric = { text: "" };
    this.original = undefined;
  }

  /** 重连和重新匹配都用完整歌词覆盖页面 */
  publish(entry: Entry) {
    host.notify(JSON.stringify({ type: "lyric", entryId: entry.entryId, ...this.lyric }));
  }

  /** 只有确认过的 TTML 条目可以不经平台比对直接使用 */
  private async fetch(track: Candidate, signal: AbortSignal): Promise<MobileLyric | undefined> {
    if (track.source !== "ttml") return fetchLyrics(track, signal);
    if (!this.settings.enableOnlineTTMLLyric) return;
    const text = await fetchTTML(track, signal);
    return text ? { text } : undefined;
  }

  /** 优先展示已匹配或原曲歌词，在线 TTML 迟到时交给页面校验再替换 */
  async load(entry: Entry, local = this.original) {
    this.original = local;
    this.auto?.abort();
    const controller = (this.auto = new AbortController());
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]);
    const { track } = entry;
    const match = this.prefs.get(key(track))?.track;
    const selected = match && (await this.fetch(match, signal).catch(() => undefined));
    if (controller.signal.aborted) return;
    // 只保留当前曲目的原词，关闭在线 TTML 或撤销手动匹配时离线也能恢复
    if (!selected && !this.original && track.source !== "local") {
      const original = await fetchLyrics(track, signal).catch(() => undefined);
      if (controller.signal.aborted) return;
      this.original = original;
    }
    const base = selected ?? this.original ?? { text: "" };
    if (base !== this.lyric) {
      this.lyric = base;
      this.publish(entry);
    }
    if (
      selected ||
      !this.settings.enableOnlineTTMLLyric ||
      (track.source !== "netease" && track.source !== "qqmusic")
    )
      return;
    const ttml = await fetchTTML(track, signal).catch(() => undefined);
    if (!ttml || signal.aborted || !this.settings.enableOnlineTTMLLyric) return;
    this.lyric = { ...this.lyric, ttml };
    this.publish(entry);
  }

  /** 最多保留 200 首的偏移与匹配，不保存歌词正文和封面地址 */
  private save(id: string, pref: Preference) {
    this.prefs.delete(id);
    if (pref.track || pref.offsetMs) this.prefs.set(id, pref);
    if (this.prefs.size > 200) this.prefs.delete(this.prefs.keys().next().value!);
    host.save("lyricPreferences", JSON.stringify([...this.prefs]));
  }

  /** 手动确认只能使用同一轮搜索已预览的结果 */
  async handle(cmd: MatchCommand, entry: Entry, publish: () => void) {
    const id = key(entry.track);
    const pref = this.prefs.get(id) ?? { offsetMs: 0 };
    if (cmd.type === "offset") {
      if (!Number.isInteger(cmd.offsetMs) || Math.abs(cmd.offsetMs) > 60000) return;
      this.save(id, { ...pref, offsetMs: cmd.offsetMs });
      return publish();
    }
    if (cmd.type === "lyricRestore") {
      this.cancel();
      this.save(id, { offsetMs: pref.offsetMs });
      publish();
      return this.load(entry);
    }
    if (!("request" in cmd)) return this.cancel();
    this.query?.abort();
    const controller = (this.query = new AbortController());
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]);
    const result: LyricChoice = {
      type: "lyricChoice",
      entryId: entry.entryId,
      request: cmd.request,
    };
    try {
      if (cmd.type === "lyricSearch") {
        this.results = undefined;
        if (cmd.source === "ttml" && !this.settings.enableOnlineTTMLLyric) throw new Error();
        const tracks =
          cmd.source === "ttml"
            ? await searchTTML(cmd.query.trim(), entry.track, signal)
            : (await searchCatalog(cmd.source, cmd.query.trim(), "song", 0, signal)).tracks;
        signal.throwIfAborted();
        this.results = { entry: entry.entryId, id: cmd.request, tracks };
        result.items = tracks.map((t) => (t.source === "ttml" ? t : summary(t)));
      } else {
        const list = this.results;
        if (
          !list ||
          list.entry !== entry.entryId ||
          list.id !== cmd.search ||
          !list.tracks[cmd.index]
        )
          throw new Error();
        const track = list.tracks[cmd.index];
        if (cmd.type === "lyricPreview") {
          list.preview = undefined;
          const lyric = await this.fetch(track, signal);
          signal.throwIfAborted();
          if (!lyric?.text.trim()) throw new Error();
          list.preview = { index: cmd.index, lyric };
          Object.assign(result, lyric);
        } else {
          if (list.preview?.index !== cmd.index) throw new Error();
          this.auto?.abort();
          this.save(id, {
            ...pref,
            track: track.source === "ttml" ? track : { ...track, cover: undefined },
          });
          this.lyric = list.preview.lyric;
          this.results = undefined;
          this.publish(entry);
          publish();
        }
      }
    } catch {
      result.error =
        cmd.type === "lyricSearch" ? "歌词搜索失败，请重试" : "没有可用歌词，请重新选择";
    }
    if (!controller.signal.aborted) host.notify(JSON.stringify(result));
  }
}
