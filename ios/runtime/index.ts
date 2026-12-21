import "../shims/globals";
import { initSchema } from "@main/database/schema";
import { complete, host } from "./host";
import { PlaybackController } from "./playback";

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
/** 原生桥限制了指令与参数，单个请求异常不退出核心线程 */
function dispatch(json: string) {
  try {
    player.dispatch(JSON.parse(json));
  } catch {
    host.notify(JSON.stringify({ type: "error", message: "操作失败，请重试" }));
  }
}

Object.assign(globalThis, { dispatch, complete, audioEvent: player.event.bind(player) });
host.notify(
  JSON.stringify({ type: "ready", version: rows("PRAGMA user_version")[0].user_version }),
);
