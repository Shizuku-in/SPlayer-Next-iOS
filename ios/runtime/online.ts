import qmSearch from "@main/apis/qqmusic/modules/search";
import qmUrl from "@main/apis/qqmusic/modules/song_url";
import qmLyric from "@main/apis/qqmusic/modules/lyric";
import kgSearch from "@main/apis/kugou/modules/search";
import kgUrl from "@main/apis/kugou/modules/song_url";
import kgLyric from "@main/apis/kugou/modules/lyric";
import type { Track } from "@shared/types/player";
import type { KGSong, KGSongUrlResponse } from "@shared/types/platform/kugou";
import type { QMSong } from "@shared/types/platform/qqmusic";
import type { MobileQuality } from "@shared/types/mobile";

/** 只持久化重新取链所需的字段，平台标识沿用桌面端 */
export async function searchOnline(
  source: "qqmusic" | "kugou",
  keywords: string,
  signal: AbortSignal,
) {
  const query = { keywords, limit: 60 };
  const result = (await (source === "qqmusic" ? qmSearch : kgSearch)(query)) as {
    code: number;
    songs?: (QMSong | KGSong)[];
  };
  signal.throwIfAborted();
  if (result.code !== 200) throw new Error("搜索失败");
  const songs = new Map<string, Track>();
  for (const song of result.songs ?? []) {
    const kg = "hash" in song;
    const id = kg ? song.hash : song.mid;
    if (!id || songs.has(id)) continue;
    songs.set(id, {
      source,
      id,
      extId: kg ? String(song.albumAudioId ?? song.audioId) : song.id,
      mediaId: kg ? undefined : song.mediaMid,
      title: song.name,
      artists: song.artists?.length
        ? song.artists.map((a) => ({ name: a.name ?? "" }))
        : [{ name: song.artist }],
      album: { id: kg ? String(song.albumId) : song.albumMid, name: song.album ?? "" },
      duration: song.duration,
      cover: song.cover?.replace(/^http:/, "https:"),
    });
  }
  return [...songs.values()];
}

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
