/** 仅注入可信业务包，异步任务使用宿主内部的单调 ID */
declare const __splayerHost: {
  start(id: number, method: string, input: string): void;
  cancel(id: number): void;
  notify(json: string): void;
  sql(sql: string): string;
  exec(sql: string): void;
  publicEncrypt(key: string, data: string, padded: boolean): string;
  random(length: number): string;
  url(input: string, base: string): string;
  now(): number;
  fft(enabled: boolean): void;
  pause(): void;
  stop(): void;
  discard(id: string): void;
  server(url: string): void;
  save(key: string, value: string): void;
};
export const host = __splayerHost;

let nextId = 0;
const jobs = new Map<number, (result: string, error: string) => void>();

/** 先移除任务再交付结果，取消后的迟到消息直接丢弃 */
export function complete(id: number, result: string, error: string) {
  const finish = jobs.get(id);
  jobs.delete(id);
  finish?.(result, error);
}

/** 下发一次异步操作，取消时释放宿主资源及监听器 */
export function call<T>(method: string, input: unknown, signal?: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const id = ++nextId;
    const abort = () => {
      jobs.delete(id);
      host.cancel(id);
      reject(signal?.reason);
    };
    host.start(id, method, JSON.stringify(input));
    signal?.addEventListener("abort", abort, { once: true });
    jobs.set(id, (result, error) => {
      signal?.removeEventListener("abort", abort);
      if (error) reject(new Error(error));
      else resolve(JSON.parse(result));
    });
  });
}
