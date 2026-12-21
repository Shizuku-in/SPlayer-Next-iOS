import { cookieToJson } from "@main/apis/netease/core/cookie";
import scrobble from "@main/apis/netease/modules/scrobble";
import { createRequest } from "@main/apis/netease/core/request";
import { host } from "../runtime/host";

type Source = "qqmusic" | "kugou";
type Session = Record<string, string>;
let login = "";
let ncm: Session = {};
let enabled = false;
let sessions: Record<Source, Session> = { qqmusic: {}, kugou: {} };

/** 只接受由原生钥匙串载入的登录，切换后旧续期结果失效 */
export function loadSessions(id = "", qm?: string, kg?: string, cookie?: string, report?: boolean) {
  ncm = cookieToJson(cookie);
  enabled = !!report;
  login = id;
  sessions = { qqmusic: cookieToJson(qm), kugou: cookieToJson(kg) };
  if (sessions.kugou.token) sessions.kugou.loginAt = id;
}

/** 桌面协议只读当前登录的凭据快照 */
export const getSessionCookies = (source: Source) => sessions[source];

/** 由 Swift 核对登录代次后更新钥匙串，该事件不会进入 WebView */
export function saveSessionCookies(source: Source, value: Session) {
  sessions[source] = value;
  if (login) host.notify(JSON.stringify({ type: "credentials", login, source, value }));
}

/** 退出时同步清空内存登录态 */
export const clearSessionCookies = (source: Source) => saveSessionCookies(source, {});
export const store = {
  get: (key: string) =>
    key === "system.neteaseScrobbleEnabled"
      ? enabled
      : key === "system.kugouLoginVersion"
        ? sessions.kugou.edition
        : undefined,
};
export const getNeteaseCookies = () => ncm;
/** 网页会话只开放播放日志，缺少网页凭据时跳过 */
export async function callNetease(method: string, query: Record<string, unknown>) {
  if (method !== "scrobble" || !ncm.MUSIC_U || !ncm.__csrf) throw new Error("网页会话不可用");
  return scrobble(query, createRequest);
}
const noop = () => {};
export const neteaseLog = {
  debug: noop,
  warn: () => host.notify(JSON.stringify({ type: "reportSkipped" })),
};
export const coreLog = { debug: noop, info: noop, warn: noop, error: noop };
