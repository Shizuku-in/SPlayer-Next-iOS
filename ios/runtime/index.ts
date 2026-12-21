import "../shims/globals";
import { initSchema } from "@main/database/schema";
import search from "@main/apis/netease/modules/search";
import songUrl from "@main/apis/netease/modules/song_url";
import { createRequest } from "@main/apis/netease/core/request";
import { complete, host } from "./host";
import { PlaybackController, type AudioCommand } from "./playback";

/** 迁移阶段只需读取 PRAGMA 结果和执行无参数 SQL */
const rows = (sql: string): Record<string, unknown>[] => JSON.parse(host.sql(sql));
host.exec("BEGIN IMMEDIATE");
initSchema({
  exec: host.exec,
  prepare: (sql) => ({ all: () => rows(sql) }),
  pragma: (sql, options) =>
    options?.simple ? Object.values(rows("PRAGMA " + sql)[0])[0] : host.exec("PRAGMA " + sql),
});

host.exec("COMMIT");
const player = new PlaybackController();
const requests = new Map<number, AbortController>();
interface Query {
  type: "search" | "songUrl" | "cancel";
  id: number;
  keywords?: string;
  songId?: number;
  timeout?: number;
}

/** 仅向宿主返回业务结果，不转发会话头和 Cookie */
async function request(command: Query) {
  const { id, type } = command;
  requests.get(id)?.abort();
  requests.delete(id);
  if (type === "cancel") return;
  const controller = new AbortController();
  requests.set(id, controller);
  const signal = AbortSignal.any([
    controller.signal,
    AbortSignal.timeout(command.timeout ?? 15000),
  ]);
  try {
    const module = type === "search" ? search : songUrl;
    const query = type === "search" ? { keywords: command.keywords } : { id: command.songId };
    const reply = await module(query, (uri, data, options) =>
      createRequest(uri, data, { ...options, cookie: { os: "iphone" }, signal, retry: false }),
    );
    signal.throwIfAborted();
    host.notify(JSON.stringify({ type, id, body: reply.body }));
  } catch {
    if (requests.get(id) === controller) {
      host.notify(JSON.stringify({ type, id, error: signal.reason?.message ?? "请求失败" }));
    }
  } finally {
    if (requests.get(id) === controller) requests.delete(id);
  }
}

/** 统一接收 Swift 命令和原生异步结果 */
function dispatch(json: string) {
  const command: AudioCommand | Query = JSON.parse(json);
  if ("id" in command) {
    if (
      !Number.isSafeInteger(command.id) ||
      (command.timeout !== undefined &&
        (!Number.isInteger(command.timeout) || command.timeout < 1 || command.timeout > 60000)) ||
      !["search", "songUrl", "cancel"].includes(command.type) ||
      (command.type === "search" &&
        (typeof command.keywords !== "string" || !command.keywords.trim())) ||
      (command.type === "songUrl" &&
        (!Number.isSafeInteger(command.songId) || !command.songId || command.songId < 0))
    ) {
      host.notify(JSON.stringify({ type: "error", message: "无效的数据源命令" }));
      return;
    }
    void request(command);
  } else player.dispatch(command);
}

Object.assign(globalThis, { dispatch, complete, audioEvent: player.event.bind(player) });
host.notify(
  JSON.stringify({ type: "ready", version: rows("PRAGMA user_version")[0].user_version }),
);
