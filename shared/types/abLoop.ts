/** AB 循环只属于当前播放条目，时间单位为毫秒 */
export interface AbLoopState {
  pointA: number | null;
  pointB: number | null;
  enable: boolean;
}

export type AbLoopAction =
  "setA" | "setB" | "nudgeA" | "nudgeB" | "clearA" | "clearB" | "enable" | "disable";
