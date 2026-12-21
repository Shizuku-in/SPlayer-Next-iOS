import { gunzipSync as gunzip } from "fflate";
import { call, host } from "../runtime/host";

/** 提供 NCM 请求所需的客户端信息，设备标识只在本次运行有效 */
export const type = () => "iPhone OS";
export const release = () => "iOS";
const deviceId = Buffer.from(host.random(16), "base64").toString("hex");
export const getDeviceId = () => deviceId;
export const getAnonymousToken = () => "";

/** 业务包只开放原生搜索和取链 */
export function requestWithWebClient(): never {
  throw new Error("iOS 未接入网页会话");
}
export const getAntiCheatTokenV3 = requestWithWebClient;

/** 兼容请求模块的异步退避 */
export const setTimeout = (ms: number, _: unknown, options?: { signal?: AbortSignal }) =>
  call("delay", ms, options?.signal);

/** 恢复压缩的 JSON 响应 */
export const gunzipSync = (data: Uint8Array) => Buffer.from(gunzip(data));

interface Reply {
  status: number;
  headers: Record<string, string>;
  cookies: string[];
  body: string;
}

/** 返回请求层实际使用的响应字段，原始字节保留至协议层处理 */
export async function fetchWithProxy(
  url: string,
  { signal, headers = {}, body = "", method = "GET" }: RequestInit,
  streaming = false,
) {
  const reply = await call<Reply>(
    "http",
    { url, method, headers, body, streaming },
    signal ?? undefined,
  );
  const bytes = Buffer.from(reply.body, "base64");
  return {
    status: reply.status,
    ok: reply.status >= 200 && reply.status < 300,
    headers: {
      get: (key: string) => reply.headers[key.toLowerCase()] ?? null,
      getSetCookie: () => reply.cookies,
    },
    text: async () => bytes.toString(),
    json: async () => JSON.parse(bytes.toString()),
    arrayBuffer: async () =>
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  };
}

Object.assign(globalThis, {
  fetch: (url: string, init: RequestInit = {}) => fetchWithProxy(url, init, true),
});
