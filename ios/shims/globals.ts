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
  setTimeout: (callback: () => void, ms: number) => void call("delay", ms).then(callback),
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
    href: string;
    search: string;
    searchParams: URLSearchParams;
    /** 由宿主按标准 URL 规则解析相对地址 */
    constructor(input: string, base = "") {
      const parsed = JSON.parse(host.url(input, base));
      this.href = parsed.href;
      this.search = parsed.search;
      this.searchParams = new URLSearchParams(parsed.params);
    }
    /** 重新拼接适配器补入媒体源 ID 的播放地址 */
    toString() {
      const query = this.searchParams.toString();
      return this.href.split("?")[0] + (query ? "?" + query : "");
    }
  },
  URLSearchParams: class {
    /** 接收协议层构造的表单对象 */
    private values: Record<string, string>;
    constructor(values: Record<string, string> | [string, string][] = {}) {
      this.values = Array.isArray(values) ? Object.fromEntries(values) : values;
    }
    /** 网关请求中的字段为单值 */
    append(key: string, value: string) {
      this.set(key, value);
    }
    /** 更新单值参数 */
    set(key: string, value: string) {
      this.values[key] = String(value);
    }
    /** 读取封面身份参数 */
    get(key: string) {
      return this.values[key] ?? null;
    }
    /** 序列化请求体 */
    toString() {
      return Object.entries(this.values)
        .map(([k, v]) => encode(k) + "=" + encode(v))
        .join("&");
    }
  },
});
