import type { AbLoopAction, AbLoopState } from "@shared/types/abLoop";
import { call } from "./host";

/** 在核心内维护本曲标记，页面销毁、切到后台都不影响循环 */
export class AbLoop {
  readonly state: AbLoopState = { pointA: null, pointB: null, enable: false };
  private boundary?: AbortController;

  /** 微调在已确认的标记上累加，快速连点不依赖页面刷新 */
  edit(action: AbLoopAction, duration: number, value?: number) {
    const state = this.state;
    if (action === "enable" || action === "disable") {
      state.enable = action === "enable";
    } else {
      const key = action.endsWith("A") ? "pointA" : "pointB";
      let point = state[key];
      switch (action) {
        case "clearA":
        case "clearB":
          point = null;
          break;
        case "setA":
        case "setB":
          if (value === undefined || !Number.isFinite(value) || value < 0 || value > duration)
            return;
          point = Math.floor(value);
          break;
        case "nudgeA":
        case "nudgeB":
          if (point === null || (value !== 100 && value !== -100)) return;
          point = Math.max(0, Math.min(Math.floor(duration), point + value));
          break;
        default:
          return;
      }
      state[key] = point;
    }
    const { pointA, pointB } = state;
    if (pointA === null || pointB === null || pointB <= pointA || pointB > duration)
      state.enable = false;
  }

  /** 取消在途边界等待，暂停和同曲换源保留标记 */
  cancel() {
    this.boundary?.abort();
    this.boundary = undefined;
  }

  /** 每段播放只等待一次，进度回调和自然结束可在任务失败时兜底 */
  watch(generation: number, repeat: () => void) {
    this.cancel();
    if (!this.state.enable) return;
    const { signal } = (this.boundary = new AbortController());
    void call<boolean>("loopBoundary", [generation, this.state.pointB], signal).then(
      (reached) => {
        if (reached && !signal.aborted) repeat();
      },
      () => {},
    );
  }
}
