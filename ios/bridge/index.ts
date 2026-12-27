import type { MobileCommand, MobileEvent } from "../../shared/types/mobile";

const page = crypto.randomUUID();
const listeners = new Set<(event: MobileEvent) => void>();
const native = (
  window as unknown as {
    webkit?: {
      messageHandlers: { player: { postMessage(command: MobileCommand & { page: string }): void } };
    };
  }
).webkit?.messageHandlers.player;

/** 主页面先监听、再取得完整快照，每次重建都创建独立会话 */
export const api = Object.freeze({
  system: { platform: "ios" as const },
  player: {
    /** 与桌面频谱和流体背景共用采集引用计数 */
    setFftEnabled(enabled: boolean) {
      api.send({ type: "fft", enabled });
    },
  },
  /** 页面无权直接访问原生宿主方法 */
  send(command: MobileCommand) {
    native?.postMessage({ ...command, page });
  },
  /** 每个订阅只移除自己的处理器 */
  subscribe(listener: (event: MobileEvent) => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  request: (id: number) => page + ":" + id,
});
Object.defineProperty(window, "api", { value: api });
Object.defineProperty(window, "splayerReceive", {
  value: (session: string, event: MobileEvent) => {
    if (session === page) for (const listener of listeners) listener(event);
  },
});
