import { isPlatform } from "@shared/types/platform";
import type { Track } from "@shared/types/player";
import type { StreamingRuntimeConfig } from "@shared/types/streaming";
import { cookieToJson } from "@main/apis/netease/core/cookie";
import { createRequest } from "@main/apis/netease/core/request";
import type { NeteaseModule } from "@main/apis/netease/core/types";
import search from "@main/apis/netease/modules/search";
import songUrl from "@main/apis/netease/modules/song_url";
import detail from "@main/apis/netease/modules/song_detail";
import lyrics from "@main/apis/netease/modules/lyric_new";
import {
  invalidateStreamingSession,
  resolveStreamingAdapter,
} from "@main/services/streaming/adapters/resolve";
import { StreamingPlaybackSession } from "@main/services/streaming/playbackSession";
import { isStreamingAuthError } from "@main/services/streaming/errors";
import { streamPages } from "@main/services/streaming/pagination";
import { resetQQMusicSession } from "@main/apis/qqmusic/core/request";
import { loadSessions } from "../shims/sessions";
import { onlineLyrics, onlineUrl } from "./online";
import type { MobileQuality } from "@shared/types/mobile";
export { searchOnline } from "./online";
export * as scrobble from "@main/services/neteaseScrobble";
import { call, host } from "./host";

export interface Accounts {
  cookie?: string;
  qqmusic?: string;
  kugou?: string;
  login?: string;
  scopes?: Record<string, string>;
  report?: boolean;
  wifiQuality?: MobileQuality;
  cellularQuality?: MobileQuality;
  server?: StreamingRuntimeConfig;
}
declare const __LX_SHIM__: string;
let plugin = "";
let pluginRequest = new AbortController();
/** 仅原生设置可切换用户安装的脚本 */
export function setPlugin(id: string) {
  pluginRequest.abort();
  pluginRequest = new AbortController();
  plugin = id;
}

let accounts: Accounts = {};
let accountRevision = 0;
let cellular = false;
/** 网络类型变化只作废预载，当前曲继续播放 */
export function setNetwork(next: boolean) {
  cellular = next;
}

/** 只暴露配置状态，凭据仅在可信核心内使用 */
export function accountStatus() {
  return {
    signedIn: {
      netease: !!accounts.cookie,
      qqmusic: !!accounts.qqmusic,
      kugou: !!cookieToJson(accounts.kugou).token,
    },
    cellular,
    quality: cellular ? (accounts.cellularQuality ?? "sq") : (accounts.wifiQuality ?? "hq"),
    server: accounts.server?.name ?? "",
    accountRevision,
  };
}

/** 原生设置发生变化时丢弃旧登录会话 */
export function configure(next: Accounts) {
  const streamingChanged =
    accounts.server?.id !== next.server?.id ||
    accounts.server?.password !== next.server?.password ||
    accounts.server?.mediaRevision !== next.server?.mediaRevision;
  const ncmChanged = accounts.cookie !== next.cookie;
  if (accounts.server && streamingChanged) invalidateStreamingSession(accounts.server.id);
  host.server(next.server?.url ?? "");
  const qmChanged = accounts.qqmusic !== next.qqmusic;
  const kgChanged = accounts.kugou !== next.kugou;
  loadSessions(next.login, next.qqmusic, next.kugou, next.cookie, next.report);
  resetQQMusicSession();
  accounts = next;
  accountRevision++;
  return { streaming: streamingChanged, netease: ncmChanged, qqmusic: qmChanged, kugou: kgChanged };
}

/** 所有 NCM 调用都使用同一份 Keychain 会话 */
async function ncm(
  module: NeteaseModule,
  query: Record<string, string | number>,
  signal: AbortSignal,
) {
  const cookie = { os: "iphone", ...cookieToJson(accounts.cookie) };
  const res = await module(query, (uri, data, options) =>
    createRequest(uri, data, { ...options, cookie, signal, retry: false }),
  );
  signal.throwIfAborted();
  return res.body;
}

interface Song {
  id: number;
  name: string;
  artists?: { name: string }[];
  ar?: { name: string }[];
  album?: { name: string; picUrl?: string };
  al?: { name: string; picUrl?: string };
  dt?: number;
  duration?: number;
}

/** 保留可重新取链的歌曲身份，播放地址只在装载时解析 */
export async function searchNcm(keywords: string, signal: AbortSignal) {
  const body = await ncm(search, { keywords, limit: 60 }, signal);
  const songs = (body.result as { songs?: Song[] })?.songs ?? [];
  return songs
    .filter((s) => Number.isSafeInteger(s.id) && s.id > 0)
    .map((s): Track => {
      const album = s.album ?? s.al;
      return {
        id: String(s.id),
        source: "netease",
        title: s.name,
        artists: (s.artists ?? s.ar ?? []).map((a) => ({ name: a.name })),
        album: album ? { name: album.name } : undefined,
        duration: s.duration ?? s.dt ?? 0,
        cover: album?.picUrl,
      };
    });
}

/** 账号变更后旧队列不能借用新服务器的同名媒体 ID */
async function streaming(signal: AbortSignal, track?: Track) {
  const config = accounts.server;
  if (
    !config ||
    (track &&
      (!track.originalId ||
        track.serverId !== config.id ||
        track.serverRevision !== config.mediaRevision))
  )
    throw new Error("服务器已变更");
  const resolved = await resolveStreamingAdapter({ ...config, signal });
  signal.throwIfAborted();
  if (config !== accounts.server) throw new Error("服务器已变更");
  return resolved;
}

/** 分页全部完成后再发布，断网或取消保留旧列表 */
export async function syncServer(signal: AbortSignal) {
  const { adapter, config } = await streaming(signal);
  const tracks: Track[] = [];
  try {
    const pages =
      adapter.scanSongs?.(config) ??
      streamPages(
        (p) => adapter.listSongs(config, p),
        (t) => t.id,
        signal,
      );
    for await (const page of pages) {
      for (const t of page)
        tracks.push({
          id: t.id,
          source: t.source,
          title: t.title,
          artists: t.artists,
          album: t.album,
          duration: t.duration,
          serverId: t.serverId,
          originalId: t.originalId,
          serverRevision: t.serverRevision,
          cover: t.cover,
        });
    }
  } catch (e) {
    if (isStreamingAuthError(e)) invalidateStreamingSession(config.id);
    throw e;
  }
  return tracks;
}

/** 外部曲目按目录标识和相对路径重新定位 */
export function folderId(track: Track) {
  return track.source === "local" && track.id.startsWith("external:")
    ? track.id.split(":")[1]
    : undefined;
}

/** 不使用凭据构造文件名，旧服务器的媒体身份不能跨账号重用 */
export function mediaKey(t: Track) {
  if (t.source === "local") return;
  if (
    t.source === "streaming" &&
    (!accounts.server ||
      accounts.server.id !== t.serverId ||
      accounts.server.mediaRevision !== t.serverRevision)
  )
    return;
  return JSON.stringify([
    t.source,
    accounts.scopes?.[t.source],
    t.id,
    t.extId,
    t.mediaId,
    t.serverId,
    t.serverRevision,
    t.originalId,
  ]);
}

export interface MediaSource {
  folder?: string;
  path?: string;
  url?: string;
  streaming?: boolean;
  refreshAt?: number;
  trial?: boolean;
  offline?: string;
  session?: StreamingPlaybackSession;
}

/** 独立的播放会话在确认播放后才开始上报 */
export async function resolveSource(
  track: Track,
  signal: AbortSignal,
  download = false,
): Promise<MediaSource> {
  if (track.source === "local") return { path: track.path, folder: folderId(track) };
  if (track.source === "streaming") {
    const { config, adapter } = await streaming(signal, track);
    if (download)
      return { url: await adapter.getDownloadUrl(config, track.originalId!), streaming: true };
    const sessionId = Buffer.from(host.random(16), "base64").toString("hex");
    const trackId = track.originalId!;
    const { url, mediaSourceId } = await adapter.preparePlayback(config, trackId, sessionId);
    const session = new StreamingPlaybackSession(
      { trackId, mediaSourceId, sessionId, durationMs: track.duration },
      (report) => adapter.reportPlayback({ ...config, signal: undefined }, report).catch(() => {}),
    );
    return { url, streaming: true, session, refreshAt: Date.now() + 60000 };
  }
  const level = accountStatus().quality;
  if (plugin && !download && isPlatform(track.source)) {
    const source = { netease: "wy", qqmusic: "tx", kugou: "kg" }[track.source];
    try {
      const url = await call<string>(
        "plugin",
        {
          shim: __LX_SHIM__,
          id: plugin,
          query: {
            source,
            quality: level,
            musicInfo: {
              songmid: track.id,
              hash: source === "kg" ? track.id : undefined,
              strMediaMid: track.mediaId,
              name: track.title,
              singer: track.artists.map((a) => a.name).join(" / "),
              albumName: track.album?.name,
              albumId: track.album?.id,
            },
          },
        },
        AbortSignal.any([signal, pluginRequest.signal, AbortSignal.timeout(5000)]),
      );
      return { url, refreshAt: Date.now() + 60000 };
    } catch {
      signal.throwIfAborted();
    }
  }
  if (track.source === "qqmusic" || track.source === "kugou")
    return onlineUrl(track, level, signal);
  const levels = { sq: "standard", hq: "exhigh", lossless: "lossless", "hi-res": "hires" };
  const body = await ncm(songUrl, { id: track.id, level: levels[level] }, signal);
  const item = (
    body.data as { id: number; url?: string; expi?: number; freeTrialInfo?: unknown }[]
  )?.[0];
  if (!item?.url || String(item.id) !== track.id) throw new Error("暂无音源");
  return {
    trial: !!item.freeTrialInfo,
    url: item.url.replace(/^http:/, "https:"),
    refreshAt: Date.now() + Math.max(0, (item.expi ?? 60) - 10) * 1000,
  };
}

/** 歌词与封面加载不阻塞出声 */
export async function fetchLyrics(track: Track, signal: AbortSignal) {
  if (track.source === "streaming") {
    const { adapter, config } = await streaming(signal, track);
    return adapter.getLyrics(config, track.originalId!, {
      artist: track.artists[0]?.name,
      title: track.title,
    });
  }
  if (track.source === "qqmusic" || track.source === "kugou") return onlineLyrics(track, signal);
  const body = await ncm(lyrics, { id: track.id }, signal);
  return (body.yrc as { lyric?: string })?.lyric || (body.lrc as { lyric?: string })?.lyric;
}

/** 从受信任的来源生成缩略图，服务端令牌不离开核心 */
export async function fetchCover(track: Track, signal: AbortSignal, list = false) {
  if (list && track.source === "local")
    return call<string>("artwork", { path: track.path, folder: folderId(track) }, signal);
  let url = track.cover;
  if (track.source === "streaming") {
    const { adapter, config } = await streaming(signal, track);
    if (!url) return;
    const params = new URL(url).searchParams;
    const id = params.get("coverId");
    if (!id || params.get("serverId") !== config.id) return;
    url = await adapter.getCoverUrl(config, id, 300, params.get("tag") ?? undefined);
  } else if (track.source === "netease") {
    if (!url && !list) {
      const body = await ncm(detail, { ids: track.id }, signal);
      url = (body.songs as Song[])?.[0]?.al?.picUrl;
    }
    if (!url) return;
    url = url.replace(/^http:/, "https:").split("?")[0] + "?param=300y300";
  }
  if (!url && track.source !== "local") return;
  return call<string>("artwork", { url, streaming: track.source === "streaming" }, signal);
}
