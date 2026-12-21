import type { MobileQuality } from "@shared/types/mobile";
import type { Track } from "@shared/types/player";
import type { Offline } from "./offline";
import { resolveSource, type MediaSource } from "./sources";

/** 仅明确的单曲故障允许跳过，其他异常保留在当前曲目 */
export class Unavailable extends Error {}

/** 同一轮播放共用文件排除表和一次刷新机会，手动重试重新探测 */
export class PlaybackSources {
  private failedFiles = new Set<string>();
  private skipPlugin = false;
  private refreshed = false;
  private refreshSession = false;
  private sessionId?: string;
  current?: MediaSource;

  /** 按顺序探测下载、缓存和本地文件，远程取链可推迟到曲末 */
  async resolve(
    track: Track,
    signal: AbortSignal,
    offline: Offline,
    allowTrial: boolean,
    quality?: MobileQuality,
    diskOnly = false,
  ): Promise<MediaSource | undefined> {
    if (!quality && track.source !== "local") {
      const files = await offline.lookup(track, signal);
      signal.throwIfAborted();
      const file = files.find((key) => !this.failedFiles.has(key));
      if (file) return (this.current = { offline: file });
      if (diskOnly) return;
    }
    const source = await resolveSource(track, signal, {
      quality,
      skipPlugin: this.skipPlugin,
      sessionId: this.sessionId,
      refreshSession: this.refreshSession,
    });
    signal.throwIfAborted();
    this.refreshSession = false;
    if (!source) throw new Unavailable("暂无可用音源");
    if (source.trial && !allowTrial) throw new Unavailable("仅提供试听，已关闭试听播放");
    this.sessionId = source.sessionId;
    return (this.current = source);
  }

  /** 设备故障不换源，流媒体只在认证失效时更新会话 */
  recover(reason: string) {
    const source = this.current;
    if (!source || reason === "[Device]" || reason === "[Cancelled]") return false;
    this.current = undefined;
    if (source.offline) {
      this.failedFiles.add(source.offline);
      return true;
    }
    if (!source.url) return false;
    const expired =
      reason === "[HttpStatus:401]" || (!source.streaming && reason === "[HttpStatus:403]");
    const transient = ["[NetworkTimeout]", "[NetworkUnreachable]", "[SourceReadFailed]"].includes(
      reason,
    );
    if (
      !this.refreshed &&
      (expired ||
        transient ||
        (!source.streaming && source.refreshAt && Date.now() >= source.refreshAt))
    ) {
      this.refreshed = true;
      this.refreshSession = source.streaming === true && expired;
      return true;
    }
    if (source.plugin) {
      this.skipPlugin = true;
      return true;
    }
    return false;
  }
}
