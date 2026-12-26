import { getTTMLSearchText, normalize } from "@main/apis/common/lyric/utils";
import type { Track } from "@shared/types/player";
import { fetchWithProxy } from "../shims/platform";

export interface TTMLChoice {
  source: "ttml";
  id: string;
  title: string;
  artist: string;
  duration: 0;
}

/** 仅向固定的歌词接口发送公开歌曲标识或用户主动输入的关键词 */
async function request(
  path: "search" | "get",
  params: Record<string, string>,
  signal: AbortSignal,
) {
  const url = "https://api.amll.dev/v1/lyrics/" + path + "?" + new URLSearchParams(params);
  const res = await fetchWithProxy(url, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
    headers: { "User-Agent": "SPlayer-Next (https://github.com/SPlayer-Dev/SPlayer-Next)" },
  });
  if (res.status === 404) return;
  if (!res.ok) throw new Error("TTML 请求失败");
  const { data } = (await res.json()) as { data?: { items?: unknown[]; lyrics?: unknown } };
  return data;
}

/** 搜索结果只保留确认匹配所需的元数据，使用平台原有的标题归一化规则 */
export async function searchTTML(
  query: string,
  track: Track,
  signal: AbortSignal,
): Promise<TTMLChoice[]> {
  const data = await request(
    "search",
    { q: getTTMLSearchText(query, track), pageSize: "50" },
    signal,
  );
  if (!Array.isArray(data?.items)) return [];
  const title = normalize(track.title);
  return data.items.slice(0, 50).flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const { id, musicNames, artistNames } = item as Record<string, unknown>;
    if (!Number.isSafeInteger(id) || !Array.isArray(musicNames)) return [];
    const names = musicNames.filter(
      (name): name is string => typeof name === "string" && !!name.trim(),
    );
    if (!names.length) return [];
    return [
      {
        source: "ttml",
        id: String(id),
        duration: 0,
        title: names.find((name) => normalize(name) === title) ?? names[0],
        artist: Array.isArray(artistNames)
          ? artistNames.filter((a) => typeof a === "string").join(" / ")
          : "",
      },
    ];
  });
}

/** 自动匹配只使用本曲的平台 ID，手动匹配只使用已选条目 ID */
export async function fetchTTML(track: Track | TTMLChoice, signal: AbortSignal) {
  const key =
    track.source === "ttml" ? "id" : track.source === "netease" ? "ncmMusicId" : "qqMusicId";
  const ids = track.source === "qqmusic" ? [track.id, track.extId] : [track.id];
  for (const id of new Set(ids)) {
    if (!id) continue;
    const text = (await request("get", { [key]: id }, signal))?.lyrics;
    if (typeof text === "string" && Buffer.byteLength(text) <= 512 * 1024 && /<tt[\s>]/i.test(text))
      return text;
  }
  return undefined;
}
