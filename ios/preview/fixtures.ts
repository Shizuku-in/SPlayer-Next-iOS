import { parseLyric, toTTML } from "lyric-kit";
import type {
  MobileEffects,
  MobileCard,
  MobileTarget,
  DiscoveryKind,
  SearchKind,
} from "@shared/types/mobile";
import type { CommentTab, MusicCommentPage } from "@shared/types/comment";
import type { PersonalFmOptions } from "@shared/types/platform/netease";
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
  format: { codec: "flac", bitRate: 916000, sourceChannels: 2 },
  stream: {
    deviceName: "iPhone",
    outputSampleRate: 48000,
    outputBits: 32,
    outputChannels: 2,
    sourceSampleRate: 44100,
    sourceBits: 16,
    isExclusive: false,
    isResampling: true,
    isTempoActive: false,
    speed: 1,
    isEqualizerActive: false,
    isNormalizationActive: false,
    isLimiterActive: false,
  },
};
let pitch = 0;
let frameTimer: number | undefined;

/** 页面刷新后重新开始，预览不写入用户资料库 */
export const host = {
  notify: (json: string) =>
    window.dispatchEvent(new CustomEvent("preview", { detail: JSON.parse(json) })),
  now: () => performance.now(),
  random: () => crypto.randomUUID(),
  sql: () => "[]",
  save: () => undefined,
  discard: () => undefined,
  /** 离线预览只模拟可视化幅度，真机由引擎的 FFT 回调供数 */
  fft(enabled: boolean) {
    clearInterval(frameTimer);
    if (!enabled) return;
    frameTimer = window.setInterval(() => {
      if (!audio.playing || document.hidden) return;
      const time = performance.now() / 340;
      const bins = Array.from({ length: 256 }, (_, i) => {
        const freq = (i % 128) / 128;
        const wave = Math.sin(time + i * 0.13) + Math.sin(1.4 * time - i * 0.39);
        return Math.round((96 + 46 * wave) * (1 - freq * 0.75));
      });
      host.notify(
        JSON.stringify({
          type: "fftData",
          generation: audio.generation,
          data: btoa(String.fromCharCode(...bins)),
        }),
      );
    }, 50);
  },
  stop: () => {
    audio.playing = false;
  },
  pause: () => {
    audio.playing = false;
  },
};

const sample = [
  [0, "远方的风", "Distant wind", "yuǎn fāng de fēng"],
  [4, "山间微光", "Light in the mountains", "shān jiān wēi guāng"],
  [8, "夜空的回声", "An echo in the night sky", "yè kōng de huí shēng"],
  [12, "从窗边轻轻落下", "Settling gently by the window", "cóng chuāng biān qīng qīng luò xià"],
  [16, "再听一遍", "Listen again", "zài tīng yí biàn"],
  [20, "等天亮的时候", "When day breaks", "děng tiān liàng de shí hou"],
  [26, "我们再出发", "We will set off again", "wǒ men zài chū fā"],
] as const;

/** 同一组离线示例同时提供逐行和逐字时间，方便切换引擎对照 */
function lrc(column: 1 | 2 | 3) {
  return sample
    .map((row) => "[00:" + String(row[0]).padStart(2, "0") + ".00]" + row[column])
    .join("\n");
}
const lyric = { text: lrc(1), translation: lrc(2), romaji: lrc(3) };
const ttml = toTTML(
  parseLyric({
    content: lyric.text,
    translation: lyric.translation,
    romaji: lyric.romaji,
  }).lines.map((line) => {
    const chars = Array.from(line.words[0].word);
    const step = (line.endTime - line.startTime) / chars.length;
    return {
      ...line,
      words: chars.map((word, i) => ({
        word,
        startTime: Math.round(line.startTime + i * step),
        endTime: Math.round(line.startTime + (i + 1) * step),
      })),
    };
  }),
);

// 仅包含离线示例曲库中的固定媒体键，刷新页面后清空
const files = new Set<string>();
const bytes = 4194304;
/** 用静音时钟代替原生音频设备，队列和进度仍走正式控制器 */
export async function call(method: string, value: unknown, signal?: AbortSignal) {
  if (method === "loopBoundary") {
    const [generation, end] = value as [number, number];
    return new Promise<boolean>((resolve) => {
      const token = setTimeout(
        () => resolve(audio.playing && audio.generation === generation),
        Math.max(0, end - audio.position) / audio.speed,
      );
      signal?.addEventListener(
        "abort",
        () => {
          clearTimeout(token);
          resolve(false);
        },
        { once: true },
      );
    });
  }
  if (method === "delay")
    return new Promise((resolve) => window.setTimeout(() => resolve(null), Number(value)));
  if (method === "lookup") return (value as string[]).filter((k) => files.has(k));
  if (method === "download") {
    const { id, key } = value as { id: string; key: string };
    for (let i = 1; i <= 16; i++) {
      await new Promise((resolve) => setTimeout(resolve, 400));
      signal?.throwIfAborted();
      host.notify(
        JSON.stringify({ type: "transferProgress", id, bytes: (bytes * i) / 16, total: bytes }),
      );
    }
    files.add(key);
    return;
  }
  if (method === "deleteDownload") return files.delete(String(value));
  if (method === "clearCache" || method === "storage") {
    const cache = [...files].filter((k) => k.startsWith("cache:"));
    if (method === "storage")
      return {
        cacheBytes: cache.length * bytes,
        downloadBytes: (files.size - cache.length) * bytes,
      };
    for (const key of cache.slice(0, Math.max(0, cache.length - Number(value) / bytes)))
      files.delete(key);
    return;
  }
  if (method === "scan") return [...tracks];
  if (method === "prepare") return true;
  if (method === "load") {
    const { position, path, offline } = value as {
      position: number;
      path?: string;
      offline?: string;
    };
    audio.generation++;
    audio.position = position;
    const track = tracks[Number(path ?? offline?.split(":").at(-1))];
    audio.duration = track.duration;
    audio.stream.speed = audio.speed = 1;
    audio.stream.isTempoActive = !!pitch;
    audio.playing = false;
    return {
      ...audio,
      lyric: !track.cover ? undefined : track === tracks[1] ? { text: ttml } : lyric,
    };
  }
  if (method === "play") audio.playing = true;
  if (method === "seek") {
    audio.generation++;
    audio.position = Number(value);
  }
  if (method === "effects") {
    const effects = value as MobileEffects;
    audio.stream.isEqualizerActive = effects.enabled;
    audio.stream.isNormalizationActive = effects.normalization;
    pitch = effects.pitch;
  }
  if (method === "speed") audio.stream.speed = audio.speed = Number(value);
  audio.stream.isTempoActive = !!pitch || audio.speed !== 1;
  audio.stream.isLimiterActive =
    audio.stream.isTempoActive ||
    audio.stream.isEqualizerActive ||
    audio.stream.isNormalizationActive;
  return { ...audio };
}

export const accountStatus = () => ({
  server: "示例曲库",
  pluginEnabled: false,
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

/** 离线联想也按分类匹配，避免预览时请求在线服务 */
export async function suggestions(source: Platform, keyword: string) {
  const items = [
    ...tracks.map((t) => ({ kind: "song" as const, title: t.title, subtitle: t.artists[0].name })),
    ...covers(source, "artist"),
    ...covers(source, "album"),
    ...covers(source, "playlist"),
  ];
  return items.filter((t) =>
    (t.title + " " + (t.subtitle ?? "")).toLowerCase().includes(keyword.toLowerCase()),
  );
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
    const songs = tracks.filter(
      (t) =>
        matches(t.title + t.artists[0].name + t.album?.name) ||
        matches(t.title + " " + t.artists[0].name),
    );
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
const radar = ["私人雷达", "时光雷达", "宝藏雷达"].map((title, i): MobileCard => ({
  ...covers("netease", "playlist")[i + 2],
  title,
  id: "radar_" + (i + 3),
  radar: true,
}));
export const discover = async () => ({
  cards: [
    ...covers("netease", "playlist"),
    ...radar,
    ...covers("netease", "artist"),
    ...covers("netease", "album"),
  ],
  daily: await dailySongs(),
  incomplete: false,
});

/** 预览详情保留歌手、专辑与歌曲之间的真实关联 */
export async function loadDetail(target: MobileTarget) {
  const { source, kind, id, title } = target;
  if (source === "local" || source === "streaming") throw new Error();
  const list = kind === "playlist" && source === "netease" && myLists.get(id);
  if (list)
    return {
      tracks: list.songs,
      header: { ...list.card, trackCount: list.songs.length },
      cards: [],
    };
  const item = [...covers(source, kind), ...radar].find((c) => c.id === id)!;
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
/** 在线与本地预览沿用同一时间轴，方便对照不同布局 */
export const fetchLyrics = async () => lyric;
/** 模拟按 ID 取回的逐字歌词，无需真实网络 */
export const fetchTTML = async () => ttml;
/** 只匹配预览曲库的标题和歌手 */
export const searchTTML = async (query: string) =>
  tracks
    .filter((track) => track.title.includes(query) || track.artists[0].name.includes(query))
    .map((track) => ({
      id: track.id,
      title: track.title,
      artist: track.artists[0].name,
      duration: 0,
      source: "ttml",
    }));
export const configure = () => accountStatus();
export const mediaKey = (t: Track) => (t.source === "local" ? undefined : t.source + ":" + t.id);
export const folderId = () => undefined;
const noop = () => {};
export const setNetwork = noop;
export const setPlugin = noop;
export const scrobble = { onTrackLoaded: noop, onStopped: noop, onState: noop };

const myLists = new Map<string, { card: MobileCard; songs: Track[] }>();
let nextList = 100;
for (const item of covers("netease", "playlist").slice(1, 3)) {
  myLists.set(item.id, { card: item, songs: tracks.slice(1, 4).map((t) => online(t, "netease")) });
}
let cloudTracks = tracks.slice(1, 6);
const matches = new Map<string, Track>();
const hearts = new Set(["1", "2", "5"]);
const saved = new Set(["album1", "artist2", "playlist4"]);

/** 用当前页面内存模拟个人资料和写入，刷新预览即可复原 */
export async function personal(section: string) {
  const profile = {
    name: "聆听者",
    avatar: "preview",
    ...(section === "cloud" ? { used: 10737418240, capacity: 68719476736 } : {}),
  };
  const kind = section === "artist" || section === "album" ? section : "playlist";
  const cards =
    section === "created"
      ? [...myLists.values()].map(({ card, songs }) => ({ ...card, trackCount: songs.length }))
      : ["artist", "album", "saved"].includes(section)
        ? covers("netease", kind).filter((c) => saved.has(kind + c.id))
        : [];
  const songs =
    section === "liked"
      ? tracks.filter((t) => hearts.has(t.id))
      : section === "cloud"
        ? cloudTracks.map((t) => matches.get(t.id) ?? t)
        : [];
  return { profile, cards, tracks: songs.map((t) => online(t, "netease")) };
}

/** 预览同样核对歌单和操作目标 */
export async function manageOnline(
  action: string,
  value: string,
  song?: Track,
  header?: MobileCard,
) {
  const id = header?.id ?? "";
  const list = header?.kind === "playlist" ? myLists.get(id) : undefined;
  const key = header?.kind + id;
  if (action === "inspect")
    return song
      ? {
          liked: hearts.has(song.id),
          removable: !!list,
          playlists: [...myLists.values()].map(({ card }) => card),
        }
      : { owned: !!list, subscribed: saved.has(key) };
  if (action === "deleteCloud" && song) cloudTracks = cloudTracks.filter((t) => t.id !== song.id);
  else if (action === "create") {
    const id = String(++nextList);
    myLists.set(id, {
      card: { kind: "playlist", source: "netease", id, title: value, trackCount: 0 },
      songs: [],
    });
  } else if (action === "delete") myLists.delete(id);
  else if (action === "rename" && list) list.card.title = value;
  else if (action === "add" && song) {
    const target = myLists.get(value);
    if (!target || target.songs.some((t) => t.id === song.id)) throw new Error();
    target.songs.push(song);
  } else if (action === "removeSong" && list && song)
    list.songs = list.songs.filter((t) => t.id !== song.id);
  else if (action === "likeSong" && song) hearts.add(song.id);
  else if (action === "unlikeSong" && song) hearts.delete(song.id);
  else if (action === "subscribe") saved.add(key);
  else if (action === "unsubscribe") saved.delete(key);
  else throw new Error();
  return undefined;
}

export const serverCover = fetchCover;
/** 提供与真机同一层级的服务器分类 */
export async function serverGroups(kind: DiscoveryKind) {
  return covers("netease", kind).map((card) => ({ card: { ...card, source: "streaming" } }));
}
/** 将分类关联到原始预览曲目 */
export async function serverSongs(card: MobileCard) {
  return (await syncServer()).filter((t) =>
    card.kind === "artist"
      ? t.artists[0].name === card.title
      : card.kind === "album"
        ? t.album?.name === card.title
        : true,
  );
}

let station = 0;
/** 模拟每批三首续推，切换场景时选用不同的起点 */
export async function radioSongs(options: PersonalFmOptions) {
  const start = station + (options.submode ? 2 : 0);
  station = (station + 3) % 6;
  return [0, 1, 2].map((i) => online(tracks[1 + ((i + start) % 6)], "netease"));
}
/** 反馈只在预览中生效 */
export const dislikeRadio = async () => undefined;
/** 从当前预览的红心歌曲中随机选取 */
export async function randomLiked() {
  const items = tracks.filter((t) => hearts.has(t.id));
  if (items.length) return online(items[Math.floor(Math.random() * items.length)], "netease");
  return undefined;
}
/** 模拟从红心列表挑选推荐 */
export async function heartSongs() {
  return [1, 4, 2, 6].map((i) => online(tracks[i], "netease"));
}

/** 用两页离线评论验证热门、最新、回复与分页 */
export async function fetchComments(
  source: Platform,
  id: string,
  tab: CommentTab,
  page: number,
): Promise<MusicCommentPage> {
  const recent = tab === "new";
  const rows = [
    ["青屿", "今天又走过了那条靠海的路，刚好听到这首歌。"],
    ["远山", "前奏一响，就想起了夏天。"],
    ["山海之间", "喜欢这里轻轻落下的鼓点，戴耳机听很清楚。"],
    ["晴天", "放学路上听到的，终于找到歌名了。"],
    ["空谷", "适合坐在慢车上看窗外。"],
    ["南风", "听了好多次，每次都能听到新的细节。"],
  ];
  const list = (recent ? [...rows].reverse() : rows)
    .slice((page - 1) * 3, page * 3)
    .map(([userName, text], i) => ({
      id: source + id + page + i,
      userName,
      text,
      time: Date.now() - (i + 1) * 86400000,
      likedCount: recent ? i + 1 : 256 - 71 * i,
      location: ["上海", "浙江", "福建"][i],
      reply: i === 0 ? [{ id: "reply", userName: "木棉", text: "我也想去海边走走。" }] : undefined,
    }));
  return { list, limit: 3, total: rows.length, page };
}

/** 预览只在内存曲库中按 ID 或关键词查找 */
export async function cloudCandidates(value: string) {
  const item = tracks.find((t) => t.id === value);
  return item
    ? [online(item, "netease")]
    : (await searchCatalog("netease", value, "song", 0)).tracks;
}

/** 映射只保留在预览会话内，可随时恢复原始信息 */
export async function matchCloud(song: Track, target?: Track) {
  if (target) matches.set(song.id, { ...target, id: song.id, path: song.path });
  else matches.delete(song.id);
}

/** 分阶段报告进度，取消后不再修改示例云盘 */
export async function uploadCloud(track: Track, request: string, signal: AbortSignal) {
  const instant = cloudTracks.some((t) => t.id === track.id);
  if (!instant) {
    host.notify(JSON.stringify({ type: "cloudStage", request, stage: "uploading" }));
    for (let i = 1; i <= 5; i++) {
      await call("delay", 280);
      signal.throwIfAborted();
      host.notify(JSON.stringify({ type: "transferProgress", id: request, bytes: i, total: 5 }));
    }
    cloudTracks = [track, ...cloudTracks];
  }
  return { instant };
}
