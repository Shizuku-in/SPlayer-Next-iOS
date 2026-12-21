import { Buffer } from "buffer/";
import { call, host } from "../runtime/host";

const stringify = Buffer.prototype.toString;
/** 补足浏览器版 Buffer 缺少的 URL 安全编码 */
Buffer.prototype.toString = function (encoding, start, end) {
  if (encoding !== "base64url") return stringify.call(this, encoding, start, end);
  return stringify
    .call(this, "base64", start, end)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
};

class Signal {
  reason?: Error;
  private listeners = new Set<() => void>();

  /** 兼容依赖方对取消状态的直接读取 */
  get aborted() {
    return this.reason !== undefined;
  }

  /** 在启动异步操作前拒绝已取消的请求 */
  throwIfAborted() {
    if (this.reason) throw this.reason;
  }

  /** 核心仅订阅 abort 事件 */
  addEventListener(_: string, listener: () => void) {
    this.listeners.add(listener);
  }

  /** 请求结束后释放监听器 */
  removeEventListener(_: string, listener: () => void) {
    this.listeners.delete(listener);
  }

  /** 取消只生效一次 */
  abort(reason = new Error("cancelled")) {
    if (this.reason) return;
    this.reason = reason;
    for (const listener of this.listeners) listener();
    this.listeners.clear();
  }

  /** 使用原生单调时钟触发超时 */
  static timeout(ms: number) {
    const signal = new Signal();
    void call("delay", ms).then(() => signal.abort(new Error("timeout")));
    return signal;
  }

  /** 透传第一个取消原因 */
  static any(signals: Signal[]) {
    const combined = new Signal();
    for (const signal of signals) {
      if (signal.reason) {
        combined.abort(signal.reason);
        break;
      }
      const abort = () => combined.abort(signal.reason);
      signal.addEventListener("abort", abort);
      combined.addEventListener("abort", () => signal.removeEventListener("abort", abort));
    }
    return combined;
  }
}

class Controller {
  signal = new Signal();
  /** 中止所有关联的原生请求 */
  abort(reason?: Error) {
    this.signal.abort(reason);
  }
}

/** 按表单编码规则处理业务模块传入的键值 */
const encode = (value: string) =>
  encodeURIComponent(value)
    .replace(/%20/g, "+")
    .replace(/[!'()~]/g, (v) => "%" + v.charCodeAt(0).toString(16).toUpperCase());

Object.assign(globalThis, {
  Buffer,
  AbortController: Controller,
  AbortSignal: Signal,
  performance: { now: host.now },
  TextEncoder: class {
    /** 转为 UTF-8 字节 */
    encode(value: string) {
      return Uint8Array.from(Buffer.from(value));
    }
  },
  TextDecoder: class {
    /** 读取 UTF-8 字节 */
    decode(value: Uint8Array) {
      return Buffer.from(value).toString();
    }
  },
  URL: class {
    /** 由宿主按标准 URL 规则解析相对地址 */
    constructor(input: string, base = "") {
      Object.assign(this, JSON.parse(host.url(input, base)));
    }
  },
  URLSearchParams: class {
    /** 只接收 NCM 模块构造的表单对象 */
    constructor(private values: Record<string, string>) {}
    /** 序列化请求体 */
    toString() {
      return Object.entries(this.values)
        .map(([k, v]) => encode(k) + "=" + encode(v))
        .join("&");
    }
  },
});
