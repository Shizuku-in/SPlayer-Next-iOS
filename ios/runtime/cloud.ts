import detail from "@main/apis/netease/modules/song_detail";
import type { NeteaseSong } from "@shared/types/platform/netease";
import { songsToTracks } from "../../src/utils/format/netease";
import { searchCatalog, compact } from "./catalog";
import check from "@main/apis/netease/modules/cloud_upload_check";
import checkImport from "@main/apis/netease/modules/cloud_upload_check_v2";
import importSong from "@main/apis/netease/modules/cloud_song_import";
import allocate from "@main/apis/netease/modules/cloud_nos_token";
import info from "@main/apis/netease/modules/cloud_upload_info";
import publish from "@main/apis/netease/modules/cloud_pub";
import match from "@main/apis/netease/modules/cloud_match";
import type { Track } from "@shared/types/player";
import { call, host } from "./host";
import { profile } from "./personal";
import { ncm, folderId } from "./sources";

/** 支持桌面端按 ID 校验，也允许在手机上直接搜索曲名和歌手 */
export async function cloudCandidates(value: string, signal: AbortSignal) {
  if (/^[1-9]\d{0,15}$/.test(value)) {
    const { songs } = await ncm(detail, { ids: value }, signal);
    const verified = compact(songsToTracks(songs as NeteaseSong[])).filter((t) => t.id === value);
    if (verified.length) return verified;
  }
  return (await searchCatalog("netease", value, "song", 0, signal, 20)).tracks.slice(0, 20);
}

/** 云盘 ID 来自已发布的个人列表，目标 ID 只来自本次搜索结果 */
export async function matchCloud(song: Track, target: Track | undefined, signal: AbortSignal) {
  const { userId: uid } = await profile(signal);
  if (
    song.source !== "netease" ||
    !/^[1-9]\d*$/.test(song.id) ||
    (target &&
      (target.id === song.id || target.source !== "netease" || !/^[1-9]\d*$/.test(target.id)))
  )
    throw new Error();
  await ncm(match, { uid, sid: song.id, asid: target?.id ?? 0 }, signal);
}

/** 先查重，已存在的文件仅建立云盘关联，上传凭据和相对路径不会进入页面 */
export async function uploadCloud(track: Track, request: string, signal: AbortSignal) {
  if (track.source !== "local" || !track.path) throw new Error();
  await profile(signal);
  const file = { path: track.path, folder: folderId(track) };
  const { size, filename, ext, md5, modified } = await call<{
    size: number;
    filename: string;
    ext: string;
    md5: string;
    modified: string;
  }>("cloudInfo", file, signal);
  const tags = {
    song: track.title,
    artist: track.artists.map((a) => a.name).join(" / ") || "未知艺术家",
    album: track.album?.name || "未知专辑",
  };
  const result = await ncm(check, { md5, length: size }, signal);
  if (typeof result.needUpload !== "boolean") throw new Error();
  if (!result.needUpload) {
    const checked = await ncm(checkImport, { md5, fileSize: size }, signal);
    const item = (checked.data as { songId: number; upload: number }[])?.[0];
    if (!item?.songId || Number(item.upload) === 2) throw new Error();
    host.notify(JSON.stringify({ type: "cloudStage", request, stage: "finishing" }));
    await ncm(importSong, { ...tags, songId: item.songId, fileType: ext }, signal);
    return { instant: true };
  }
  if (result.songId == null) throw new Error();
  const response = await ncm(
    allocate,
    {
      ext,
      md5,
      filename: filename
        .slice(0, -ext.length - 1)
        .replace(/\s/g, "")
        .replace(/\./g, "_"),
    },
    signal,
  );
  const token = response.result as { objectKey: string; token: string; resourceId: string };
  if (!token?.token || !token.objectKey || token.resourceId == null) throw new Error();
  host.notify(JSON.stringify({ type: "cloudStage", request, stage: "uploading" }));
  await call(
    "cloudUpload",
    { ...file, id: request, size, modified, md5, token: token.token, objectKey: token.objectKey },
    signal,
  );
  host.notify(JSON.stringify({ type: "cloudStage", request, stage: "finishing" }));
  const submitted = await ncm(
    info,
    { ...tags, md5, songid: String(result.songId), filename, resourceId: token.resourceId },
    signal,
  );
  if (!submitted.songId) throw new Error();
  await ncm(publish, { songid: String(submitted.songId) }, signal);
  return { instant: false };
}
