import { gunzipSync as gunzip, unzlibSync, decompressSync, inflateSync as raw } from "fflate";
import { call, host } from "../runtime/host";

/** 提供 NCM 请求所需的客户端信息，设备标识只在本次运行有效 */
export const type = () => "iPhone OS";
export const release = () => "iOS";
const deviceId = Buffer.from(host.random(16), "base64").toString("hex");
export const getDeviceId = () => deviceId;
export const getAnonymousToken = () => "";

/** 核心没有登录网页的脚本执行权限 */
export function getAntiCheatTokenV3(): never {
  throw new Error("需要网页环境");
}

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
  const payload = Buffer.from(reply.body, "base64");
  const bytes = reply.headers["content-encoding"] === "gzip" ? gunzipSync(payload) : payload;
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
  fetch: (url: string, init: RequestInit = {}) => {
    const address = String(url).replace(
      /^http:\/\/(mobilecdn|lyrics)\.kugou\.com\//,
      "https://$1.kugou.com/",
    );
    return fetchWithProxy(
      address,
      init,
      !/^https:\/\/([uc]\.y\.qq\.com|[a-z]+\.kugou\.com)\//.test(address),
    );
  },
});

/** 对应桌面歌词模块的三种压缩格式 */
export const inflateSync = (data: Uint8Array) => Buffer.from(unzlibSync(data));
export const inflateRawSync = (data: Uint8Array) => Buffer.from(raw(data));
export const unzipSync = (data: Uint8Array) => Buffer.from(decompressSync(data));
export const inflate = inflateSync;
/** KG 使用 promisify(inflate) 解压歌词 */
export const promisify = (fn: typeof inflate) => async (data: Uint8Array) => fn(data);
