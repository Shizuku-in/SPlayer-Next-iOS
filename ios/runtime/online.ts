import qmUrl from "@main/apis/qqmusic/modules/song_url";
import qmLyric from "@main/apis/qqmusic/modules/lyric";
import kgUrl from "@main/apis/kugou/modules/song_url";
import kgLyric from "@main/apis/kugou/modules/lyric";
import type { Track } from "@shared/types/player";
import type { MobileLyric, MobileQuality } from "@shared/types/mobile";

/** 由原版协议处理音质降级和会话续期，试听片段禁止离线保存 */
export async function onlineUrl(track: Track, level: MobileQuality, signal: AbortSignal) {
  const item =
    track.source === "qqmusic"
      ? (await qmUrl({ mid: track.id, mediaMid: track.mediaId, level }, signal)).data?.[0]
      : (
          await kgUrl(
            {
              hash: track.id,
              albumId: track.album?.id,
              audioId: track.extId,
              durationMs: track.duration,
              level,
            },
            signal,
          )
        ).data;
  signal.throwIfAborted();
  if (!item?.url) return;
  return {
    url: item.url.replace(/^http:/, "https:"),
    trial: "isTrial" in item && !!item.isTrial,
    refreshAt: Date.now() + 60000,
  };
}

/** 同时支持逐字歌词与普通行歌词 */
export async function onlineLyrics(
  track: Track,
  signal: AbortSignal,
): Promise<MobileLyric | undefined> {
  const module = track.source === "qqmusic" ? qmLyric : kgLyric;
  const result = (await module({
    id: track.extId,
    hash: track.id,
    name: track.title,
    artist: track.artists.map((a) => a.name).join(" / "),
    album: track.album?.name,
    duration: Math.round(track.duration / 1000),
  })) as { qrc?: string; krc?: string; lrc?: string; trans?: string; roma?: string };
  signal.throwIfAborted();
  const timed = result.qrc?.trim() || result.krc?.trim();
  const text = timed || result.lrc?.trim();
  if (!text) return;
  return {
    text,
    translation: result.trans,
    romaji: result.roma,
    fallback: timed ? result.lrc : undefined,
  };
}
