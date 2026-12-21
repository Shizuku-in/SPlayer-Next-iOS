import qmUrl from "@main/apis/qqmusic/modules/song_url";
import qmLyric from "@main/apis/qqmusic/modules/lyric";
import kgUrl from "@main/apis/kugou/modules/song_url";
import kgLyric from "@main/apis/kugou/modules/lyric";
import type { Track } from "@shared/types/player";
import type { KGSongUrlResponse } from "@shared/types/platform/kugou";
import type { MobileQuality } from "@shared/types/mobile";

/** 由原版协议处理音质降级和会话续期，试听片段禁止离线保存 */
export async function onlineUrl(track: Track, level: MobileQuality, signal: AbortSignal) {
  const item =
    track.source === "qqmusic"
      ? (
          (await qmUrl({ mid: track.id, mediaMid: track.mediaId, level })) as {
            data?: { url: string; isTrial?: boolean }[];
          }
        ).data?.[0]
      : (
          (await kgUrl({
            hash: track.id,
            albumId: track.album?.id,
            audioId: track.extId,
            durationMs: track.duration,
            level,
          })) as KGSongUrlResponse
        ).data;
  signal.throwIfAborted();
  if (!item?.url) throw new Error("暂无音源");
  return {
    url: item.url.replace(/^http:/, "https:"),
    trial: !!item.isTrial,
    refreshAt: Date.now() + 60000,
  };
}

/** 同时支持逐字歌词与普通行歌词 */
export async function onlineLyrics(track: Track, signal: AbortSignal) {
  const module = track.source === "qqmusic" ? qmLyric : kgLyric;
  const text = (await module({
    id: track.extId,
    hash: track.id,
    name: track.title,
    artist: track.artists.map((a) => a.name).join(" / "),
    album: track.album?.name,
    duration: Math.round(track.duration / 1000),
  })) as { qrc?: string; krc?: string; lrc?: string };
  signal.throwIfAborted();
  return text.qrc || text.krc || text.lrc;
}
