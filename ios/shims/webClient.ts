import { DOMAIN, WEB_LOG_DOMAIN } from "@main/apis/netease/core/config";
import { weapi } from "@main/apis/netease/core/crypto";
import type { RequestOptions } from "@main/apis/netease/core/request";
import { fetchWithProxy } from "./platform";

/** 只允许 NCM 网页会话向固定日志端点发送播放记录 */
export async function requestWithWebClient(
  uri: string,
  data: Record<string, unknown>,
  options: RequestOptions,
) {
  const cookies = options.cookie;
  if (
    uri !== "/api/feedback/weblog" ||
    options.domain !== WEB_LOG_DOMAIN ||
    typeof cookies !== "object" ||
    !cookies.MUSIC_U ||
    !cookies.__csrf
  )
    throw new Error("网页会话不可用");
  const csrf = cookies.__csrf;
  const response = await fetchWithProxy(
    WEB_LOG_DOMAIN + "/weapi/feedback/weblog?csrf_token=" + encodeURIComponent(csrf),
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
  if (!response.ok) throw new Error("网页上报失败");
  return { status: response.status, body: await response.json(), cookie: [] };
}
