import commentHot from "@main/apis/netease/modules/comment_hot";
import commentNew from "@main/apis/netease/modules/comment_music";
import radio from "@main/apis/netease/modules/personal_fm";
import dislike from "@main/apis/netease/modules/fm_trash";
import commentQM from "@main/apis/qqmusic/modules/comment";
import commentKG from "@main/apis/kugou/modules/comment";
import {
  normalizeNeteaseCommentPage,
  normalizeQQMusicCommentPage,
  normalizeKugouCommentPage,
  type QQMusicCommentBody,
  type KugouCommentBody,
} from "@main/services/comments/data";
import type { NeteaseSong, PersonalFmOptions } from "@shared/types/platform/netease";
import type { CommentTab } from "@shared/types/comment";
import type { Platform } from "@shared/types/platform";
import { compact } from "./catalog";
import { ncm } from "./sources";
import { songsToTracks } from "../../src/utils/format/netease";

/** FM 只传当前选择的模式及场景，丢弃缺少歌曲身份的推荐 */
export async function radioSongs(options: PersonalFmOptions, signal: AbortSignal) {
  const body = await ncm(
    radio,
    { mode: options.mode ?? "DEFAULT", ...(options.submode ? { submode: options.submode } : {}) },
    signal,
  );
  return compact(songsToTracks(body.data as NeteaseSong[]));
}

/** 反馈按平台约定使用已播放秒数 */
export async function dislikeRadio(id: string, position: number, signal: AbortSignal) {
  await ncm(dislike, { id, time: Math.floor(position / 1000) }, signal);
}

/** 复用桌面端热门和最新评论协议与归一化规则 */
export async function fetchComments(
  source: Platform,
  id: string,
  tab: CommentTab,
  page: number,
  cursor: string | undefined,
  signal: AbortSignal,
) {
  const limit = 20;
  if (source === "netease") {
    const body = await ncm(
      tab === "hot" ? commentHot : commentNew,
      { id, offset: (page - 1) * limit, limit },
      signal,
    );
    return normalizeNeteaseCommentPage(body, tab, page, limit);
  }
  if (source === "qqmusic") {
    const body = await commentQM({ id, type: tab, page, limit, cursor });
    signal.throwIfAborted();
    return normalizeQQMusicCommentPage(body as QQMusicCommentBody, page, limit);
  }
  const body = (await commentKG({ id, page, limit })) as KugouCommentBody;
  signal.throwIfAborted();
  return normalizeKugouCommentPage(body, page, limit);
}
