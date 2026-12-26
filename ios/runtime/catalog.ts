import { RADAR_PLAYLIST_IDS } from "@shared/defaults/recommend";
import type {
  DiscoveryKind,
  MobilePage,
  MobileCard,
  MobileTarget,
  SearchKind,
  MobileSuggestion,
} from "@shared/types/mobile";
import type { Platform } from "@shared/types/platform";
import type { Track } from "@shared/types/player";
import type { NeteaseSong } from "@shared/types/platform/netease";
import type {
  QMAlbumItem,
  QMArtistItem,
  QMPlaylistItem,
  QMSong,
} from "@shared/types/platform/qqmusic";
import type {
  KGAlbumItem,
  KGArtistItem,
  KGPlaylistItem,
  KGSong,
} from "@shared/types/platform/kugou";
import type { CoverItem } from "@/types/artist";
import { songsToTracks, toAlbum, toArtist, toPlaylist } from "../../src/utils/format/netease";
import {
  albumToCoverItem,
  artistToCoverItem,
  playlistToCoverItem,
} from "../../src/utils/format/coverItem";
import {
  qqAlbumCover,
  qqArtistCover,
  qqSongsToTracks,
  qqAlbumToCoverItem,
  qqArtistToCoverItem,
  qqPlaylistToCoverItem,
} from "../../src/utils/format/qqmusic";
import {
  kgSongsToTracks,
  kgAlbumToCoverItem,
  kgArtistToCoverItem,
  kgPlaylistToCoverItem,
} from "../../src/utils/format/kugou";
import searchSuggest from "@main/apis/netease/modules/search_suggest";
import cloudsearch from "@main/apis/netease/modules/cloudsearch";
import recommendSongs from "@main/apis/netease/modules/recommend_songs";
import recommend from "@main/apis/netease/modules/recommend_resource";
import personalized from "@main/apis/netease/modules/personalized";
import topArtists from "@main/apis/netease/modules/top_artists";
import newAlbums from "@main/apis/netease/modules/album_new";
import playlistDetail from "@main/apis/netease/modules/playlist_detail";
import songDetail from "@main/apis/netease/modules/song_detail";
import album from "@main/apis/netease/modules/album";
import artists from "@main/apis/netease/modules/artists";
import artistAlbums from "@main/apis/netease/modules/artist_album";
import qmSearch from "@main/apis/qqmusic/modules/search";
import qmAlbum from "@main/apis/qqmusic/modules/album";
import qmArtist from "@main/apis/qqmusic/modules/artist";
import qmPlaylist from "@main/apis/qqmusic/modules/song_list";
import kgSearch from "@main/apis/kugou/modules/search";
import kgAlbum from "@main/apis/kugou/modules/album";
import kgArtist from "@main/apis/kugou/modules/artist";
import kgPlaylist from "@main/apis/kugou/modules/playlist";
import { ncm } from "./sources";

export interface Catalog {
  tracks: Track[];
  cards: MobileCard[];
  header?: MobileCard;
  total?: number;
  profile?: MobilePage["profile"];
}

export interface NcmItem {
  id: number;
  name: string;
  picUrl?: string;
  coverImgUrl?: string;
  copywriter?: string;
  creator?: { nickname?: string; userId?: number };
  description?: string;
  briefDesc?: string;
  tracks?: NeteaseSong[];
  trackIds?: { id: number }[];
}

interface OnlineResult {
  code: number;
  total?: number;
  name?: string;
  description?: string;
  creator?: string;
  cover?: string;
  artist?: string | { name?: string; cover?: string; intro?: string };
  songs?: QMSong[] | KGSong[];
  albums?: QMAlbumItem[] | KGAlbumItem[];
  artists?: QMArtistItem[] | KGArtistItem[];
  playlists?: QMPlaylistItem[] | KGPlaylistItem[];
}

/** 复用桌面端转换器，队列只保存重新取链与展示所需的小图和元数据 */
export function compact(tracks: Track[]) {
  return tracks
    .filter((t) => t.id && t.id !== "undefined")
    .map((t): Track => ({
      id: t.id,
      source: t.source,
      extId: t.extId,
      mediaId: t.mediaId,
      title: t.title,
      artists: t.artists,
      album: t.album,
      duration: t.duration,
      cover: t.cover?.replace(/^http:/, "https:"),
    }));
}

/** 卡片原始封面地址只在核心使用，传给页面前替换为版本化缩略图 */
function cards(source: Platform, kind: DiscoveryKind, items: CoverItem[]): MobileCard[] {
  return items
    .filter((item) => item.id && item.title)
    .map((item) => ({
      ...item,
      source,
      kind,
      id: String(item.id),
      cover: item.cover?.replace(/^http:/, "https:"),
    }));
}

/** NCM 推荐歌单与详情分别返回 picUrl 和 coverImgUrl */
export function ncmCards(kind: DiscoveryKind, items: NcmItem[] = []) {
  return cards(
    "netease",
    kind,
    items
      .filter((item) => item.id > 0)
      .map((item) => {
        if (kind === "album") return albumToCoverItem(toAlbum(item));
        if (kind === "artist") return artistToCoverItem(toArtist(item));
        return {
          ...playlistToCoverItem(toPlaylist(item)),
          cover: item.coverImgUrl ?? item.picUrl,
          subtitle: item.creator?.nickname ?? item.copywriter,
        };
      }),
  );
}

/** QM 歌手接口没有提供专辑封面时沿用桌面端的 MID 封面规则 */
function onlineCatalog(source: "qqmusic" | "kugou", data: OnlineResult): Catalog {
  if (data.code !== 200) throw new Error("读取失败");
  const qm = source === "qqmusic";
  const tracks = qm
    ? qqSongsToTracks(data.songs as QMSong[])
    : kgSongsToTracks(data.songs as KGSong[]);
  const albums = qm
    ? ((data.albums as QMAlbumItem[]) ?? []).map((item) => ({
        ...qqAlbumToCoverItem(item),
        cover: item.cover || qqAlbumCover(item.id),
      }))
    : ((data.albums as KGAlbumItem[]) ?? []).map(kgAlbumToCoverItem);
  const singers = qm
    ? ((data.artists as QMArtistItem[]) ?? []).map(qqArtistToCoverItem)
    : ((data.artists as KGArtistItem[]) ?? []).map(kgArtistToCoverItem);
  const lists = qm
    ? ((data.playlists as QMPlaylistItem[]) ?? []).map(qqPlaylistToCoverItem)
    : ((data.playlists as KGPlaylistItem[]) ?? []).map(kgPlaylistToCoverItem);
  return {
    tracks: compact(tracks),
    cards: [
      ...cards(source, "album", albums),
      ...cards(source, "artist", singers),
      ...cards(source, "playlist", lists),
    ],
  };
}

// QM 歌手搜索单页最多 30 条，三平台统一按服务端页码推进
export const pageSize = 30;

/** 只查询当前分类，服务端总数与已加载数量分别记录 */
export async function searchCatalog(
  source: Platform,
  keywords: string,
  kind: SearchKind,
  offset: number,
  signal: AbortSignal,
  limit = pageSize,
): Promise<Catalog> {
  if (!keywords) return { tracks: [], cards: [] };
  if (source === "netease") {
    const type = { song: 1, album: 10, artist: 100, playlist: 1000 }[kind];
    const body = await ncm(cloudsearch, { keywords, type, offset, limit }, signal);
    const result = body.result as {
      songs?: NeteaseSong[];
      albums?: NcmItem[];
      artists?: NcmItem[];
      playlists?: NcmItem[];
    } & Partial<Record<`${SearchKind}Count`, number>>;
    return {
      tracks: compact(songsToTracks(result?.songs)),
      cards: kind === "song" ? [] : ncmCards(kind, result?.[`${kind}s`]),
      total: result?.[`${kind}Count`],
    };
  }
  const type = { song: 0, album: 8, artist: 9, playlist: 2 }[kind];
  const data = (await (source === "qqmusic" ? qmSearch : kgSearch)({
    keywords,
    type,
    page: offset / pageSize + 1,
    limit,
  })) as OnlineResult;
  signal.throwIfAborted();
  return { ...onlineCatalog(source, data), total: data.total };
}

/** NCM 复用桌面联想接口，QM、KG 每类只取首页的少量结果 */
export async function suggestions(
  source: Platform,
  keywords: string,
  signal: AbortSignal,
): Promise<MobileSuggestion[]> {
  if (source === "netease") {
    const body = await ncm(searchSuggest, { keywords, type: "web" }, signal);
    const result = body.result as Partial<
      Record<
        `${SearchKind}s`,
        (NcmItem & { artists?: { name: string }[]; artist?: { name: string } })[]
      >
    >;
    return (["song", "artist", "album", "playlist"] as const).flatMap((kind) =>
      (result?.[`${kind}s`] ?? [])
        .slice(0, 4)
        .filter((item) => item.id > 0 && item.name)
        .map((item) => ({
          kind,
          id: String(item.id),
          title: item.name,
          subtitle: item.artists?.map((a) => a.name).join(" / ") ?? item.artist?.name,
        })),
    );
  }
  const groups = await Promise.allSettled(
    (["song", "artist", "album", "playlist"] as const).map((kind) =>
      searchCatalog(source, keywords, kind, 0, signal, 4),
    ),
  );
  return groups.flatMap((group) => {
    if (group.status === "rejected") return [];
    const { tracks, cards } = group.value;
    return [
      ...tracks.slice(0, 4).map((t) => ({
        kind: "song" as const,
        title: t.title,
        subtitle: t.artists.map((a) => a.name).join(" / "),
      })),
      ...cards.slice(0, 4).map(({ kind, id, title, subtitle }) => ({ kind, id, title, subtitle })),
    ];
  });
}

/** 登录态失效时不把空的每日推荐当作成功 */
export async function dailySongs(signal: AbortSignal) {
  const body = await ncm(recommendSongs, {}, signal);
  const songs = (body.data as { dailySongs?: NeteaseSong[] })?.dailySongs;
  if (!songs?.length) throw new Error("每日推荐不可用");
  return compact(songsToTracks(songs));
}

/** 雷达卡片只请求歌单摘要，打开详情时再取完整曲目 */
async function radarPlaylists(signal: AbortSignal) {
  const results = await Promise.allSettled(
    RADAR_PLAYLIST_IDS.map(async (id) => {
      const { playlist } = await ncm(playlistDetail, { id, n: 1, s: 0 }, signal);
      return ncmCards("playlist", [playlist as NcmItem])[0];
    }),
  );
  signal.throwIfAborted();
  return results.flatMap((r) =>
    r.status === "fulfilled" && r.value ? [{ ...r.value, radar: true }] : [],
  );
}

/** 首页各分区独立降级，个人推荐失败后仍可浏览公开内容 */
export async function discover(signedIn: boolean, signal: AbortSignal) {
  let incomplete = false;
  const [lists, singers, albums, daily, radar] = await Promise.allSettled([
    signedIn
      ? ncm(recommend, {}, signal).catch(() => {
          incomplete = true;
          return ncm(personalized, { limit: 12 }, signal);
        })
      : ncm(personalized, { limit: 12 }, signal),
    ncm(topArtists, { limit: 12 }, signal),
    ncm(newAlbums, { limit: 12 }, signal),
    signedIn ? dailySongs(signal) : Promise.resolve([]),
    signedIn ? radarPlaylists(signal) : Promise.resolve([]),
  ]);
  signal.throwIfAborted();
  const picks = radar.status === "fulfilled" ? radar.value : [];
  const results = [
    ...ncmCards(
      "playlist",
      lists.status === "fulfilled"
        ? ((lists.value.recommend ?? lists.value.result) as NcmItem[])
        : [],
    )
      .filter((c) => !picks.some((p) => p.id === c.id))
      .slice(0, 12),
    ...picks,
    ...ncmCards(
      "artist",
      singers.status === "fulfilled" ? (singers.value.artists as NcmItem[]) : [],
    ).slice(0, 12),
    ...ncmCards(
      "album",
      albums.status === "fulfilled" ? (albums.value.albums as NcmItem[]) : [],
    ).slice(0, 12),
  ];
  return {
    cards: results,
    daily: daily.status === "fulfilled" ? daily.value : [],
    incomplete:
      incomplete ||
      (signedIn && !picks.length) ||
      [lists, singers, albums, daily].some((r) => r.status === "rejected"),
  };
}

/** 详情有时只附上前几首歌曲，按 trackIds 原顺序补齐缺失项 */
export async function playlistSongs(list: NcmItem, signal: AbortSignal) {
  const items = list.tracks ?? [];
  if (!list.trackIds?.length) return items;
  const ids = list.trackIds
    .map((item) => item.id)
    .filter((id) => Number.isSafeInteger(id) && id > 0);
  const known = new Map(items.map((song) => [song.id, song]));
  const missing = ids.filter((id) => !known.has(id));
  for (let i = 0; i < missing.length; i += 200) {
    const data = await ncm(songDetail, { ids: missing.slice(i, i + 200).join(",") }, signal);
    for (const song of data.songs as NeteaseSong[]) known.set(song.id, song);
  }
  return ids.flatMap((id) => known.get(id) ?? []);
}

/** 详情仅接受平台资源标识，封面与歌曲始终来自内置接口 */
export async function loadDetail(target: MobileTarget, signal: AbortSignal): Promise<Catalog> {
  const { source, kind, id } = target;
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(id) || (source === "netease" && !/^[1-9]\d*$/.test(id)))
    throw new Error("无效的资源标识");
  if (source === "netease") {
    const module = { album, artist: artists, playlist: playlistDetail }[kind];
    const [data, more] = await Promise.all([
      ncm(module, { id }, signal),
      kind === "artist"
        ? ncm(artistAlbums, { id, limit: 50 }, signal).catch(() => undefined)
        : undefined,
    ]);
    const item = data[kind] as NcmItem;
    const header = ncmCards(kind, [item])[0];
    header.description = item.briefDesc ?? item.description;
    const songs =
      kind === "playlist"
        ? await playlistSongs(item, signal)
        : ((data.songs ?? data.hotSongs) as NeteaseSong[]);
    return {
      header,
      tracks: compact(songsToTracks(songs)),
      cards: ncmCards("album", more?.hotAlbums as NcmItem[]),
    };
  }
  if (source !== "qqmusic" && source !== "kugou") throw new Error("无效的来源");
  const module =
    source === "qqmusic"
      ? { album: qmAlbum, artist: qmArtist, playlist: qmPlaylist }[kind]
      : { album: kgAlbum, artist: kgArtist, playlist: kgPlaylist }[kind];
  const data = (await module({ id, mid: id })) as OnlineResult;
  signal.throwIfAborted();
  const result = onlineCatalog(source, data);
  const artist = typeof data.artist === "object" ? data.artist : undefined;
  const cover =
    data.cover ||
    artist?.cover ||
    (kind === "artist" && source === "qqmusic" ? qqArtistCover(id) : result.tracks[0]?.cover);
  result.header = {
    ...target,
    title: data.name || artist?.name || target.title,
    subtitle: data.creator || (typeof data.artist === "string" ? data.artist : undefined),
    cover: cover?.replace(/^http:/, "https:"),
    description: data.description || artist?.intro,
    trackCount: result.tracks.length,
  };
  return result;
}
