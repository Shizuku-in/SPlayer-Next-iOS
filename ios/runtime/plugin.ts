import "../shims/globals";
import { installLxShim } from "@main/plugins/lx-shim";
import type {
  HostApi,
  HostRequestOptions,
  MusicUrlReq,
  PluginAction,
  SourceCapability,
} from "@shared/types/plugin";

declare function pluginRequest(json: string): string;
const actions = new Map<PluginAction, (input: unknown) => Promise<unknown>>();
let sources: Record<string, SourceCapability> = {};
const noop = () => {};

/** 独立运行时只能访问用户授权的域名，不转交主账号或原生对象 */
async function request(url: string, options: HostRequestOptions = {}) {
  const body =
    typeof options.body === "string"
      ? options.body
      : options.body
        ? Buffer.from(new Uint8Array(options.body)).toString()
        : "";
  return JSON.parse(
    pluginRequest(
      JSON.stringify({
        url,
        method: options.method ?? "GET",
        headers: options.headers ?? {},
        body,
      }),
    ),
  );
}
installLxShim(
  globalThis,
  { request, log: { error: noop, warn: noop } } as HostApi,
  actions,
  (caps) => {
    sources = caps;
  },
  noop,
);

/** 在 LX 注册完成后只调用其已声明的音乐地址能力 */
async function resolvePlugin(json: string) {
  const req = JSON.parse(json) as MusicUrlReq;
  const caps = sources[req.source];
  if (!caps?.actions.includes("musicUrl")) throw new Error("不支持此音源");
  if (caps.qualities?.length && !caps.qualities.includes(req.quality))
    req.quality = caps.qualities[0];
  const result = (await actions.get("musicUrl")!(req)) as { url: string };
  return result.url;
}
Object.assign(globalThis, {
  resolvePlugin,
  console: { log: noop, info: noop, warn: noop, error: noop, debug: noop },
});
