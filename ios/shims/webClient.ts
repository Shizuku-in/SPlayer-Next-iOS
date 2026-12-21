import { DOMAIN, WEB_LOG_DOMAIN } from "@main/apis/netease/core/config";
import { weapi } from "@main/apis/netease/core/crypto";
import type { RequestOptions } from "@main/apis/netease/core/request";
import { fetchWithProxy } from "./platform";

const mutations = new Set([
  "/api/song/like",
  "/api/playlist/manipulate/tracks",
  "/api/album/sub",
  "/api/album/unsub",
  "/api/artist/sub",
  "/api/artist/unsub",
]);

/** 仅向对应的固定 NCM 端点发送网页凭据，写操作不重试 */
export async function requestWithWebClient(
  uri: string,
  data: Record<string, unknown>,
  options: RequestOptions,
) {
  const cookies = options.cookie;
  const log = uri === "/api/feedback/weblog";
  if (
    (log ? options.domain !== WEB_LOG_DOMAIN : !mutations.has(uri) || !!options.domain) ||
    typeof cookies !== "object" ||
    !cookies.MUSIC_U ||
    !cookies.__csrf
  )
    throw new Error("网页会话不可用");
  const csrf = cookies.__csrf;
  const response = await fetchWithProxy(
    (log ? WEB_LOG_DOMAIN : DOMAIN) +
      uri.replace("/api/", "/weapi/") +
      "?csrf_token=" +
      encodeURIComponent(csrf),
    {
      method: "POST",
      signal: options.signal,
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "x-music-web-os": "web3",
        Origin: DOMAIN,
        Referer: DOMAIN + "/",
        Cookie: "MUSIC_U=" + cookies.MUSIC_U + "; __csrf=" + csrf,
      },
      body: new URLSearchParams(weapi({ ...data, csrf_token: csrf })).toString(),
    },
  );
  if (!response.ok) throw new Error("网页请求失败");
  return { status: response.status, body: await response.json(), cookie: [] };
}
