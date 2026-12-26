import { pickBestCandidate } from "../../electron/main/apis/common/lyric/utils";
import type { MobileCommand, MobileEvent } from "@shared/types/mobile";
import { isPlatform, type Platform } from "@shared/types/platform";
import type { Track } from "@shared/types/player";
import { searchCatalog } from "./catalog";
import { fetchComments } from "./community";
import { call, host } from "./host";
import { accountStatus } from "./sources";

/** 内置评论接口需要数值 ID，QM 和 KG 播放所用的标识可能不同 */
function songId(track: Track) {
  const id = track.source === "netease" ? track.id : (track.extId ?? track.id);
  return /^\d+$/.test(id) ? id : undefined;
}

/** 只保留当前歌曲各平台的匹配结果和当前页的缩略图地址 */
export class Comments {
  private active?: AbortController;
  private request?: string;
  private song?: Track;
  private playing = false;
  private revision = 0;
  private images: string[] = [];
  private ids = new Map<Platform, string>();

  /** 切歌、账号变更或关闭面板时取消在途请求 */
  cancel(request?: string) {
    if (request !== undefined && request !== this.request) return;
    this.request = undefined;
    this.song = undefined;
    this.active?.abort();
    this.active = undefined;
    this.images = [];
    this.ids.clear();
  }

  /** 从列表打开的评论不随后台播放自动切换 */
  trackChanged() {
    if (this.playing) this.cancel();
  }

  /** 图片走原生缩略图通道，页面不接收评论里的外部地址 */
  thumbnail(revision: number, index: number, signal: AbortSignal) {
    const url = this.images[index];
    if (!url || revision !== this.revision || !this.active) return Promise.resolve(undefined);
    return call<string>("artwork", { url }, AbortSignal.any([signal, this.active.signal]));
  }

  /** 仅在用户打开评论或主动切源时用歌名和歌手跨平台匹配 */
  async load(cmd: Extract<MobileCommand, { type: "comments" }>, track?: Track) {
    const { request, source, tab, pageNumber, cursor } = cmd;
    if (!track || accountStatus().accountRevision !== cmd.accountRevision) {
      host.notify(JSON.stringify({ type: "comments", request }));
      return;
    }
    if (this.song !== track) this.ids.clear();
    this.song = track;
    this.playing = "entryId" in cmd;
    this.request = request;
    this.active?.abort();
    this.images = [];
    const { signal } = (this.active = new AbortController());
    const reply: Extract<MobileEvent, { type: "comments" }> = { type: "comments", request };
    try {
      if (
        !isPlatform(source) ||
        !["hot", "new"].includes(tab) ||
        (source === "kugou" && tab !== "hot") ||
        !Number.isSafeInteger(pageNumber) ||
        pageNumber < 1
      )
        throw new Error();

      let id = this.ids.get(source) ?? (source === track.source ? songId(track) : undefined);
      if (!id) {
        const word = [track.title, ...track.artists.map((a) => a.name)]
          .join(" ")
          .trim()
          .slice(0, 120);
        const { tracks } = await searchCatalog(source, word, "song", 0, signal, 20);
        signal.throwIfAborted();
        id = pickBestCandidate(
          tracks.map((t) => ({
            name: t.title,
            artist: t.artists.map((a) => a.name).join(" / "),
            album: t.album?.name,
            duration: t.duration,
            extra: songId(t),
          })),
          track,
        )?.extra;
      }
      if (!id) {
        reply.data = { list: [], total: 0, page: pageNumber, limit: 20 };
        return;
      }
      this.ids.set(source, id);
      const data = await fetchComments(source, id, tab, pageNumber, cursor, signal);
      signal.throwIfAborted();
      const revision = ++this.revision;
      const image = (url: string) =>
        "cache://list/comments/" +
        revision +
        "/" +
        (this.images.push(url.replace(/^http:/, "https:")) - 1);
      data.list = data.list.slice(0, data.limit).map((item) => ({
        ...item,
        avatar: item.avatar ? image(item.avatar) : undefined,
        images: item.images?.slice(0, 9).map(image),
        reply: item.reply?.map(({ id, userName, text }) => ({ id, userName, text })),
      }));
      reply.data = data;
    } catch {
      // 页面保留来源和页码，允许重试同一页
    } finally {
      if (!signal.aborted) host.notify(JSON.stringify(reply));
    }
  }
}
