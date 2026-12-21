import type { Track } from "@shared/types/player";
import type { MobileStorage, MobileTransfer } from "@shared/types/mobile";
import type { MobilePreferences } from "@shared/defaults/mobile";
import { call, host } from "./host";
import { accountStatus, mediaKey, resolveSource, type MediaSource } from "./sources";
import { restore } from "./library";

interface Task {
  id: string;
  key: string;
  track: Track;
  cache: boolean;
  status: "queued" | "paused" | "failed";
}

/** 缓存和用户下载分开管理。只持久化歌曲和媒体身份，重试时重新取链 */
export class Offline {
  private downloads = new Map(restore<[string, Track][]>("downloads", []));
  private cached = new Set<string>();
  private tasks = restore<Task[]>("downloadTasks", []);
  private active?: { task: Task; controller: AbortController };
  private maintenance = false;
  private storage?: MobileStorage;
  private revision = 0;
  private measured = 0;
  private taskRevision = Date.now();

  /** 冷启动不自动消耗流量，交给用户恢复未完成的任务 */
  constructor(
    private prefs: MobilePreferences,
    private publish: () => void,
  ) {
    for (const task of this.tasks) if (task.status === "queued") task.status = "paused";
  }

  /** 只显示当前账号和服务器版本可用的项目 */
  list() {
    return [...this.downloads].filter(([key, t]) => mediaKey(t) === key).map(([, t]) => t);
  }

  /** 仅对有效版本的任务提供封面，操作完成后旧行号失效 */
  thumbnail(revision: number, index: number) {
    if (revision !== this.taskRevision) return;
    const task = this.tasks[index];
    return task && mediaKey(task.track) === task.key ? task.track : undefined;
  }

  /** 仅返回任务摘要，不暴露离线文件名、凭据和播放地址 */
  status(track?: Track) {
    const key = track && mediaKey(track);
    const tasks: MobileTransfer[] = this.tasks.flatMap((t, i) =>
      t.key !== mediaKey(t.track)
        ? []
        : [
            {
              thumbnail:
                (t.track.source === "streaming" ? "streaming-cover" : "cache") +
                "://list/tasks/" +
                this.taskRevision +
                "/" +
                i,
              artist: t.track.artists.map((a) => a.name).join(" / "),
              id: t.id,
              title: t.track.title,
              cache: t.cache,
              status:
                this.active?.task === t
                  ? "downloading"
                  : t.status === "queued" && this.blocked
                    ? "waiting"
                    : t.status,
            },
          ],
    );
    return {
      tasks,
      storage: this.storage,
      transfer: this.maintenance ? "清理中" : this.active?.task.track.title,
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

  /** 仅在管理页按需统计，忽略已过期的扫描结果 */
  async measure() {
    const id = ++this.measured;
    const storage = await call<MobileStorage>("storage", null).catch(() => undefined);
    if (id !== this.measured) return;
    this.storage = storage;
    this.publish();
  }

  private get blocked() {
    return this.prefs.wifiOnly && accountStatus().cellular;
  }

  /** 中断任务的临时文件由宿主回收，迟到的结果不能修改新任务 */
  private stop() {
    this.active?.controller.abort();
    this.active = undefined;
  }

  /** 切换身份后移除旧任务，网络策略变化时保留排队顺序 */
  reconcile(accountsChanged = false) {
    if (accountsChanged) {
      this.stop();
      this.taskRevision++;
      this.tasks = this.tasks.filter((t) => mediaKey(t.track) === t.key);
    } else if (this.blocked) this.stop();
    this.pump();
  }

  /** 同一媒体同类任务只排一次，限制状态包和重启时的开销 */
  enqueue(track: Track, cache: boolean) {
    const key = mediaKey(track);
    if (!key) return;
    if (!cache && this.downloads.has(key)) return this.notice("该歌曲已下载");
    if (this.tasks.some((t) => t.key === key && t.cache === cache))
      return this.notice("该歌曲已在下载队列");
    if (this.tasks.length >= 50) return this.notice("最多保留 50 个下载任务");
    this.tasks.push({ key, id: host.random(12), track, cache, status: "queued" });
    this.pump();
  }

  /** 只排入可用且未下载的歌曲，整批只写一次任务表 */
  enqueueMany(tracks: Track[]) {
    const before = this.tasks.length;
    for (const track of tracks) {
      if (this.tasks.length >= 50) break;
      const key = mediaKey(track);
      if (!key || this.downloads.has(key) || this.tasks.some((t) => !t.cache && t.key === key))
        continue;
      this.tasks.push({ key, id: host.random(12), track, cache: false, status: "queued" });
    }
    const queued = this.tasks.length - before;
    if (queued) this.pump();
    return queued;
  }

  /** 任务操作绑定独立标识，不随列表排序变化 */
  control(action: "pause" | "resume" | "cancel", id = this.active?.task.id) {
    const task = this.tasks.find((t) => t.id === id);
    if (!task || task.key !== mediaKey(task.track)) return;
    if (this.active?.task === task) {
      if (action === "resume") return;
      this.stop();
    }
    if (action === "cancel") {
      this.taskRevision++;
      this.tasks.splice(this.tasks.indexOf(task), 1);
    } else task.status = action === "pause" ? "paused" : "queued";
    this.pump();
  }

  /** 只允许一个任务取链和写文件，失败不阻塞后续任务 */
  private pump() {
    host.save("downloadTasks", JSON.stringify(this.tasks));
    if (!this.active && !this.maintenance && !this.blocked) {
      const task = this.tasks.find((t) => t.status === "queued" && t.key === mediaKey(t.track));
      if (task) {
        const controller = new AbortController();
        this.active = { task, controller };
        void this.run(task, controller.signal);
      }
    }
    this.publish();
  }

  /** 每次重试从头写入临时文件，完整校验后才提交到离线索引 */
  private async run(task: Task, signal: AbortSignal) {
    const { cache, key, track } = task;
    const target = cache ? this.cacheKey(key) : key;
    const quality =
      cache || this.prefs.downloadQuality === "network"
        ? accountStatus().quality
        : this.prefs.downloadQuality;
    try {
      const source = await resolveSource(track, signal, true, quality);
      signal.throwIfAborted();
      if (source.trial || !source.url) throw new Error();
      await call(
        "download",
        {
          key: target,
          url: source.url,
          streaming: source.streaming,
          id: task.id,
          limit: this.prefs.cacheLimit,
        },
        signal,
      );
      signal.throwIfAborted();
      if (cache) {
        this.cached.clear();
        this.cached.add(target);
      } else {
        this.downloads.set(key, track);
        host.save("downloads", JSON.stringify([...this.downloads]));
      }
      this.taskRevision++;
      this.tasks.splice(this.tasks.indexOf(task), 1);
      this.revision++;
      this.notice(cache ? "已缓存" : "下载完成");
    } catch {
      if (!signal.aborted) {
        task.status = "failed";
        this.notice("下载失败，可在下载任务中重试");
      }
    } finally {
      if (!signal.aborted) {
        this.active = undefined;
        this.pump();
      }
    }
  }

  /** 清理与写入互斥，缩小缓存时只淘汰最早写入的文件 */
  async clean(action: "clearCache" | "deleteDownload" | "trim", track?: Track) {
    if (this.maintenance || this.active) return this.notice("请先暂停下载任务");
    const key = track && mediaKey(track);
    if (action === "deleteDownload" && (!key || !this.downloads.has(key))) return;
    this.maintenance = true;
    this.publish();
    try {
      if (action === "deleteDownload" && key) {
        await call("deleteDownload", key);
        this.downloads.delete(key);
        host.save("downloads", JSON.stringify([...this.downloads]));
        this.notice("已移除下载");
      } else {
        await call("clearCache", action === "trim" ? this.prefs.cacheLimit * 1048576 : 0);
        this.cached.clear();
        if (action === "clearCache") this.notice("缓存已清空");
      }
      this.revision++;
    } catch {
      this.notice("清理失败，请重试");
    } finally {
      this.maintenance = false;
      this.pump();
    }
  }

  /** 使用统一的非阻塞提示 */
  private notice(message: string) {
    host.notify(JSON.stringify({ type: "notice", message }));
  }
}
