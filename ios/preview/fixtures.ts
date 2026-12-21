import type { MobileCard, MobileTarget, DiscoveryKind, SearchKind } from "@shared/types/mobile";
import type { Platform } from "@shared/types/platform";
import type { Track } from "@shared/types/player";

/** 仅预览使用的离线曲库，保留一首无封面曲目 */
export const tracks: Track[] = [
  ["夜空的回声", "晨光", "留声机", "#352556", "#ee937b"],
  ["醒来的海", "南岛", "潮汐", "#13405b", "#71d8c5"],
  ["纸飞机", "木禾", "日落之前", "#b25233", "#fae5a5"],
  ["City of Lights", "Lumen", "Neon", "#282044", "#6e78dd"],
  ["春天的风", "林间", "四季", "#294046", "#bdd98d"],
  ["光阴", "晨光", "留声机", "#352556", "#ee937b"],
  ["山谷来信", "南岛", "山谷来信", "#34534f", "#ffbd87"],
  ["未命名录音", "本地音乐", ""],
].map(([title, artist, album, sky, sun], i) => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="${sky}"/><stop offset="1" stop-color="${sun}"/></linearGradient></defs><rect width="300" height="300" fill="url(#sky)"/><circle cx="184" cy="134" r="69" fill="${sun}"/><path fill="${sky}" opacity=".6" d="M0 154Q130 252 300 133V300H0"/><path fill="${sky}" d="M0 230Q112 153 300 250V300H0"/></svg>`;
  return {
    id: String(i),
    source: "local",
    path: String(i),
    title,
    artists: [{ name: artist }],
    album: { name: album },
    duration: 178000 + i * 7000,
    cover: sky ? "data:image/svg+xml," + encodeURIComponent(svg) : undefined,
  };
});

export const audio = {
  generation: 0,
  playing: false,
  position: 0,
  duration: 0,
  rate: 48000,
  channels: 2,
  speed: 1,
};

/** 页面刷新后重新开始，预览不写入用户资料库 */
export const host = {
  notify: (json: string) =>
    window.dispatchEvent(new CustomEvent("preview", { detail: JSON.parse(json) })),
  now: () => performance.now(),
  random: () => crypto.randomUUID(),
  sql: () => "[]",
  save: () => undefined,
  discard: () => undefined,
  stop: () => {
    audio.playing = false;
  },
  pause: () => {
    audio.playing = false;
  },
};

/** 用静音时钟代替原生音频设备，队列和进度仍走正式控制器 */
export async function call(method: string, value: number | { path: string; position: number }) {
  if (method === "lookup") return [];
  if (["download", "deleteDownload", "clearCache"].includes(method)) return;
  if (method === "scan") return [...tracks];
  if (method === "prepare") return true;
  if (method === "load" && typeof value === "object") {
    audio.generation++;
    audio.position = value.position;
    audio.duration = tracks[Number(value.path)].duration;
    audio.speed = 1;
    audio.playing = false;
  }
  if (method === "play") audio.playing = true;
  if (method === "seek") audio.position = Number(value);
  if (method === "speed") audio.speed = Number(value);
  return {
    ...audio,
    lyric:
      "[00:00.00]远方的风\n[00:04.00]山间微光\n[00:08.00]夜空的回声\n[00:12.00]从窗边轻轻落下\n[00:16.00]再听一遍\n[00:20.00]等天亮的时候\n[00:26.00]我们再出发",
  };
}

export const accountStatus = () => ({
  server: "示例曲库",
  signedIn: { netease: true, qqmusic: false, kugou: false },
  accountRevision: 0,
  quality: "hq",
  cellular: false,
});
export const syncServer = async () => tracks.map((t) => ({ ...t, source: "streaming" }));
export const pageSize = 3;
/** 保留预览曲目的本地时钟身份，补上平台详情跳转 */
function online(t: Track, source: Platform): Track {
  return {
    ...t,
    source,
    artists: t.artists.map((a) => ({
      ...a,
      id: String(tracks.findIndex((song) => song.artists[0].name === a.name) + 1),
    })),
    album: t.album?.name
      ? {
          ...t.album,
          id: String(tracks.findIndex((song) => song.album?.name === t.album?.name) + 1),
        }
      : undefined,
  };
}

const playlists = ["晚风里的旋律", "海边散步", "日落时分", "城市夜航", "春日来信", "山野回响"];
/** 分类卡片与歌曲使用同一套离线封面 */
function covers(source: Platform, kind: DiscoveryKind): MobileCard[] {
  const items = new Map<string, MobileCard>();
  for (const [i, t] of tracks.entries()) {
    const title =
      kind === "playlist" ? playlists[i] : kind === "artist" ? t.artists[0].name : t.album?.name;
    if (!title || items.has(title) || !t.cover) continue;
    items.set(title, {
      kind,
      source,
      title,
      id: String(i + 1),
      cover: t.cover,
      subtitle: kind === "album" ? t.artists[0].name : "",
      trackCount: 0,
    });
  }
  return [...items.values()];
}

/** 缩短单页以便离线验证翻页和返回定位 */
export async function searchCatalog(
  source: Platform,
  keyword: string,
  kind: SearchKind,
  offset: number,
) {
  const word = keyword.toLowerCase();
  const matches = (s: string) => !!word && s.toLowerCase().includes(word);
  if (kind === "song") {
    const songs = tracks.filter((t) => matches(t.title + t.artists[0].name + t.album?.name));
    return {
      tracks: songs.slice(offset, offset + pageSize).map((t) => online(t, source)),
      cards: [],
      total: songs.length,
    };
  }
  const cards = covers(source, kind).filter((t) => matches(t.title + t.subtitle));
  return { tracks: [], cards: cards.slice(offset, offset + pageSize), total: cards.length };
}

export const dailySongs = async () => tracks.slice(0, 5).map((t) => online(t, "netease"));
export const discover = async () => ({
  cards: [
    ...covers("netease", "playlist"),
    ...covers("netease", "artist"),
    ...covers("netease", "album"),
  ],
  daily: await dailySongs(),
  incomplete: false,
});

/** 预览详情保留歌手、专辑与歌曲之间的真实关联 */
export async function loadDetail(target: MobileTarget) {
  const { source, kind, id, title } = target;
  const item = covers(source, kind).find((c) => c.id === id)!;
  const songs = tracks.filter((t) =>
    kind === "artist"
      ? t.artists[0].name === title
      : kind === "album"
        ? t.album?.name === title
        : !!t.cover,
  );
  return {
    tracks: songs.map((t) => online(t, source)),
    header: { ...item, trackCount: songs.length },
    cards: kind === "artist" ? covers(source, "album").filter((c) => c.subtitle === title) : [],
  };
}
export const resolveSource = async (t: Track) => ({
  path: t.path,
  url: t.source === "local" ? undefined : "preview",
});
export const fetchCover = async () => undefined;
export const fetchLyrics = async () => "[00:00.00]远方的风\n[00:04.00]山间微光";
export const configure = () => accountStatus();
export const mediaKey = (t: Track) => (t.source === "local" ? undefined : t.source + ":" + t.id);
export const folderId = () => undefined;
const noop = () => {};
export const setNetwork = noop;
export const setPlugin = noop;
export const scrobble = { onTrackLoaded: noop, onStopped: noop, onState: noop };
