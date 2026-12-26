import type { LibraryAction, LibraryOptions, MobileCard } from "@shared/types/mobile";
import type { Track } from "@shared/types/player";
import type { NeteaseSong } from "@shared/types/platform/netease";
import songDetail from "@main/apis/netease/modules/song_detail";
import intelligence from "@main/apis/netease/modules/playmode_intelligence";
import userAccount from "@main/apis/netease/modules/user_account";
import userPlaylist from "@main/apis/netease/modules/user_playlist";
import deleteCloud from "@main/apis/netease/modules/user_cloud_del";
import cloud from "@main/apis/netease/modules/user_cloud";
import likes from "@main/apis/netease/modules/likelist";
import albums from "@main/apis/netease/modules/album_sublist";
import artists from "@main/apis/netease/modules/artist_sublist";
import songLike from "@main/apis/netease/modules/song_like";
import albumSub from "@main/apis/netease/modules/album_sub";
import artistSub from "@main/apis/netease/modules/artist_sub";
import playlistSub from "@main/apis/netease/modules/playlist_subscribe";
import create from "@main/apis/netease/modules/playlist_create";
import rename from "@main/apis/netease/modules/playlist_name_update";
import remove from "@main/apis/netease/modules/playlist_delete";
import changeTracks from "@main/apis/netease/modules/playlist_tracks";
import { songsToTracks } from "../../src/utils/format/netease";
import { ncm } from "./sources";
import { compact, ncmCards, playlistSongs, type Catalog, type NcmItem } from "./catalog";

/** 个人资源只使用当前会话返回的账号，不接受页面提供的用户 ID */
export async function profile(signal: AbortSignal) {
  const { profile } = await ncm(userAccount, {}, signal);
  const user = profile as { userId: number; nickname: string; avatarUrl?: string };
  if (!(user?.userId > 0)) throw new Error();
  return user;
}

/** 按接口实际返回的条数推进偏移，不发布中断的半份歌单 */
async function pages(module: typeof userPlaylist, uid: number, signal: AbortSignal) {
  const items: (NcmItem & { userId?: number; subscribed?: boolean; simpleSong?: NeteaseSong })[] =
    [];
  let used = 0,
    capacity = 0;
  for (;;) {
    const data = await ncm(module, { uid, limit: 200, offset: items.length }, signal);
    const rows = data.playlist ?? data.data;
    if (!Array.isArray(rows)) throw new Error();
    items.push(...rows);
    used = Number(data.size) || 0;
    capacity = Number(data.maxSize) || 0;
    if (!rows.length || !(data.more ?? data.hasMore ?? items.length < Number(data.count))) break;
  }
  return { items, used, capacity };
}

/** 桌面端将第一个自建歌单保留给红心歌曲，禁止用普通歌单接口修改 */
async function lists(uid: number, signal: AbortSignal) {
  const { items } = await pages(userPlaylist, uid, signal);
  const own = items.filter((p) => !p.subscribed && Number(p.userId ?? p.creator?.userId) === uid);
  return {
    created: ncmCards("playlist", own.slice(1)),
    saved: ncmCards(
      "playlist",
      items.filter((p) => p.subscribed),
    ),
    special: String(own[0]?.id ?? ""),
  };
}

/** 喜欢列表和歌曲菜单共用红心 ID，详情按原序分批补全 */
async function liked(uid: number, signal: AbortSignal) {
  const { ids } = await ncm(likes, { uid }, signal);
  if (!Array.isArray(ids)) throw new Error();
  return ids.map(Number).filter((id) => Number.isSafeInteger(id) && id > 0);
}

/** 试试手气只取一首红心歌曲的详情 */
export async function randomLiked(signal: AbortSignal) {
  const { userId } = await profile(signal);
  const ids = await liked(userId, signal);
  if (!ids.length) return;
  const id = ids[Math.floor(Math.random() * ids.length)];
  const { songs } = await ncm(songDetail, { ids: id }, signal);
  return compact(songsToTracks(songs as NeteaseSong[]))[0];
}

/** 和桌面一致，优先用当前 NCM 歌曲作为种子，否则随机选一首红心歌曲 */
export async function heartSongs(signal: AbortSignal, current?: Track) {
  const { userId: uid } = await profile(signal);
  const seed = current?.source === "netease" ? current.id : undefined;
  const [{ special }, ids] = await Promise.all([
    lists(uid, signal),
    seed ? [] : liked(uid, signal),
  ]);
  const id = seed ?? ids[Math.floor(Math.random() * ids.length)];
  if (!special || !id) return [];
  const result = await ncm(intelligence, { id, pid: special }, signal);
  return compact(
    songsToTracks(
      (result.data as { songInfo?: NeteaseSong }[]).flatMap((item) => item.songInfo ?? []),
    ),
  );
}

/** 仅拉取选中的个人分区，云盘容量与曲目来自同一快照 */
export async function personal(section: string, signal: AbortSignal): Promise<Catalog> {
  const { userId: uid, nickname, avatarUrl } = await profile(signal);
  const user = { name: nickname, avatar: avatarUrl?.replace(/^http:/, "https:") };
  if (section === "liked") {
    const ids = await liked(uid, signal);
    const songs = await playlistSongs(
      { id: uid, name: nickname, trackIds: ids.map((id) => ({ id })) },
      signal,
    );
    return { profile: user, tracks: compact(songsToTracks(songs)), cards: [] };
  }
  if (section === "created" || section === "saved")
    return { profile: user, tracks: [], cards: (await lists(uid, signal))[section] };
  if (section === "cloud") {
    const { items, used, capacity } = await pages(cloud, uid, signal);
    return {
      profile: { ...user, used, capacity },
      tracks: compact(songsToTracks(items.flatMap((item) => item.simpleSong ?? []))),
      cards: [],
    };
  }
  if (section !== "album" && section !== "artist") throw new Error();
  const { items } = await pages(section === "album" ? albums : artists, uid, signal);
  return { profile: user, tracks: [], cards: ncmCards(section, items) };
}

/** 写操作先核对资源所属账号和歌单权限，禁止通过任意字符串直接指定修改目标 */
export async function manageOnline(
  action: LibraryAction,
  value: string,
  song: Track | undefined,
  header: MobileCard | undefined,
  signal: AbortSignal,
): Promise<LibraryOptions | undefined> {
  const { userId: uid } = await profile(signal);
  if (action === "create" && value) {
    await ncm(create, { name: value, privacy: 10 }, signal);
    return;
  }
  if (song) {
    if (song.source !== "netease" || !/^[1-9]\d*$/.test(song.id)) throw new Error();
    if (action === "deleteCloud") {
      await ncm(deleteCloud, { id: Number(song.id) }, signal);
      return;
    }
    if (action === "likeSong" || action === "unlikeSong") {
      await ncm(songLike, { uid, id: song.id, like: String(action === "likeSong") }, signal);
      return;
    }
    const { created } = await lists(uid, signal);
    if (action === "inspect")
      return {
        removable:
          header?.kind === "playlist" &&
          header.source === "netease" &&
          created.some((p) => p.id === header.id),
        liked: (await liked(uid, signal)).includes(Number(song.id)),
        playlists: created.map(({ id, title }) => ({ id, title })),
      };
    const pid =
      action === "add"
        ? value
        : header?.kind === "playlist" && header.source === "netease"
          ? header.id
          : undefined;
    if (!pid || !created.some((p) => p.id === pid) || !["removeSong", "add"].includes(action))
      throw new Error();
    await ncm(changeTracks, { pid, op: action === "add" ? "add" : "del", tracks: song.id }, signal);
    return;
  }
  if (!header || header.source !== "netease" || !/^[1-9]\d*$/.test(header.id)) throw new Error();
  const { kind, id } = header;
  if (kind === "playlist") {
    const { created, saved, special } = await lists(uid, signal);
    if (id === special) throw new Error();
    const owned = created.some((p) => p.id === id);
    if (action === "inspect") return { owned, subscribed: saved.some((p) => p.id === id) };
    if (owned) {
      if (action === "rename" && value) await ncm(rename, { id, name: value }, signal);
      else if (action === "delete") await ncm(remove, { id }, signal);
      else throw new Error();
      return;
    }
  } else if (action === "inspect") {
    const { items } = await pages(kind === "album" ? albums : artists, uid, signal);
    return { subscribed: items.some((p) => String(p.id) === id) };
  }
  if (action !== "subscribe" && action !== "unsubscribe") throw new Error();
  await ncm(
    { playlist: playlistSub, artist: artistSub, album: albumSub }[kind],
    { id, t: action === "subscribe" ? 1 : 2 },
    signal,
  );
  return undefined;
}
