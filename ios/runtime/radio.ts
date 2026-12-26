import type { Track } from "@shared/types/player";
import type { PersonalFmOptions } from "@shared/types/platform/netease";
import { MODES, SUBMODE_CATEGORIES } from "@shared/defaults/recommend";
import { radioSongs, dislikeRadio } from "./community";
import { host } from "./host";
import type { Entry } from "./library";

/** 每次开启独立曲池，普通队列不写入 FM 曲目 */
export class Radio {
  private pool: Track[] = [];
  private fetching?: Promise<void>;
  private session = new AbortController();
  private current?: Track;

  /** 只保留桌面端支持的模式和场景 */
  constructor(
    readonly options: PersonalFmOptions,
    readonly saved: { entry?: Entry; position: number },
  ) {
    const { mode, submode } = options;
    if (
      !MODES.some((m) => m.key === mode) ||
      (mode === "SCENE_RCMD"
        ? !SUBMODE_CATEGORIES.some((c) => c.items.some((item) => item.key === submode))
        : submode !== undefined)
    )
      throw new Error();
  }

  /** 同一时刻只发起一次续推，批次内和正在播放的曲目都去重 */
  private async refill() {
    if (this.fetching) return this.fetching;
    const { signal } = this.session;
    this.fetching = radioSongs(this.options, signal)
      .then((tracks) => {
        signal.throwIfAborted();
        const ids = new Set([this.current?.id, ...this.pool.map((t) => t.id)]);
        for (const track of tracks) {
          if (ids.has(track.id)) continue;
          this.pool.push(track);
          ids.add(track.id);
          if (this.pool.length >= 20) break;
        }
      })
      .finally(() => {
        this.fetching = undefined;
      });
    return this.fetching;
  }

  /** 暂停或手动选曲后，在途续推不能消费下一首 */
  async next(signal: AbortSignal) {
    if (!this.pool.length) await this.refill();
    signal.throwIfAborted();
    const track = this.pool.shift();
    if (!track) throw new Error();
    this.current = track;
    if (this.pool.length <= 1) void this.refill().catch(() => undefined);
    return track;
  }

  /** 反馈失败不阻塞下一首，退出或换账号后不再显示提示 */
  dislike(position: number) {
    const { signal } = this.session;
    if (!this.current) return;
    void dislikeRadio(this.current.id, position, signal).catch(() => {
      if (!signal.aborted)
        host.notify(JSON.stringify({ type: "notice", message: "减少推荐失败，请稍后重试" }));
    });
  }

  /** 退出时停止续推和当前会话的反馈 */
  close() {
    this.session.abort();
  }
}
