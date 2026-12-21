import type { Track } from "@shared/types/player";
import { call, host } from "./host";
import { accountStatus, mediaKey, resolveSource, type MediaSource } from "./sources";
import { restore } from "./library";

/** 缓存和用户下载分开管理，索引不保存直链 */
export class Offline {
  private downloads = new Map(restore<[string, Track][]>("downloads", []));
  private cached = new Set<string>();
  private job?: AbortController;
  private title?: string;
  revision = 0;

  /** 只显示当前账号和服务器版本可用的项目 */
  list() {
    return [...this.downloads].filter(([key, t]) => mediaKey(t) === key).map(([, t]) => t);
  }

  /** 仅返回当前曲目状态，不暴露离线文件名 */
  status(track?: Track) {
    const key = track && mediaKey(track);
    return {
      transfer: this.title,
      downloaded: !!key && this.downloads.has(key),
      cached: !!key && this.cached.has(this.cacheKey(key)),
      offlineRevision: this.revision,
    };
  }

  /** 临时缓存按音质分开，主动下载允许跨网络播放 */
  private cacheKey(key: string) {
    return "cache:" + accountStatus().quality + ":" + key;
  }

  /** 探测磁盘，系统清理缓存后自动回源 */
  async resolve(track: Track, signal: AbortSignal, skip = false): Promise<MediaSource> {
    const key = mediaKey(track);
    if (key && !skip) {
      const cache = this.cacheKey(key);
      const files = await call<string[]>("lookup", [key, cache], signal);
      if (files.includes(cache)) this.cached.add(cache);
      else this.cached.delete(cache);
      if (this.cached.size > 256) this.cached.delete(this.cached.values().next().value!);
      if (files.length) return { offline: files[0] };
    }
    return resolveSource(track, signal);
  }

  /** 切换账号或取消时中止请求，迟到任务不再发布 */
  cancel() {
    this.job?.abort();
    this.job = undefined;
    this.title = undefined;
  }

  /** 只允许对当前播放项执行离线操作，避免并发下载抢占音频 */
  async run(
    action: "cache" | "download" | "deleteDownload" | "clearCache",
    track: Track | undefined,
    publish: () => void,
  ) {
    if (this.job) return;
    const key = track && mediaKey(track);
    if (action !== "clearCache" && !key) return;
    const controller = (this.job = new AbortController());
    const signal = controller.signal;
    this.title = action === "clearCache" ? "清理缓存" : track?.title;
    publish();
    try {
      let message: string;
      if (action === "clearCache") {
        await call("clearCache", null, signal);
        this.cached.clear();
        message = "缓存已清空";
      } else if (track && key) {
        if (action === "deleteDownload") {
          await call("deleteDownload", key, signal);
          this.downloads.delete(key);
          message = "已移除下载";
        } else {
          const target = action === "cache" ? this.cacheKey(key) : key;
          const source = await resolveSource(track, signal, true);
          if (source.trial || !source.url) throw new Error();
          await call(
            "download",
            { key: target, url: source.url, streaming: source.streaming },
            signal,
          );
          if (action === "cache") {
            this.cached.clear();
            this.cached.add(target);
            message = "已缓存";
          } else {
            this.downloads.set(key, track);
            message = "下载完成";
          }
        }
        if (action !== "cache") host.save("downloads", JSON.stringify([...this.downloads]));
      } else return;
      this.revision++;
      host.notify(JSON.stringify({ type: "notice", message }));
    } catch {
      if (!signal.aborted)
        host.notify(
          JSON.stringify({ type: "notice", message: "操作失败，请检查下载权限、网络或存储空间" }),
        );
    } finally {
      if (this.job === controller) {
        this.cancel();
        publish();
      }
    }
  }
}
