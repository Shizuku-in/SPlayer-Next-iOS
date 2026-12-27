import type { AbLoopState, AbLoopAction } from "./abLoop";
import type { CommentTab, MusicCommentPage } from "./comment";
import type { PersonalFmOptions } from "./platform/netease";
import type { MobilePreferences } from "../defaults/mobile";
import type { Platform } from "./platform";
import type { AudioStreamInfo, Track } from "./player";
import type { LyricMatchSource } from "./lyrics";

export type MobileLayoutMode = "classic" | "fullCover" | "fullLyric" | "apple";
export interface MobileEffects {
  enabled: boolean;
  bands: number[];
  preamp: number;
  normalization: boolean;
  pitch: number;
  pitchSync: boolean;
}
export interface MobileSleep {
  minutes: number;
  deadline: number;
  waitEnd: boolean;
}
/** 核心只传原始文本，歌词与逐字时间在页面统一解析 */
export interface MobileLyric {
  text: string;
  translation?: string;
  romaji?: string;
  fallback?: string;
  ttml?: string;
}

export type LyricChoice = Partial<MobileLyric> & {
  type: "lyricChoice";
  entryId: string;
  request: string;
  items?: Pick<MobileTrack, "id" | "title" | "artist" | "duration">[];
  error?: string;
};
export type Recommendation = "luck" | "heart" | "fm";
export type MobileMode = "list" | "one" | "shuffle";
export type MobileQuality = "sq" | "hq" | "lossless" | "hi-res";
export type DiscoveryKind = "artist" | "album" | "playlist";
export type SearchKind = "song" | DiscoveryKind;
export interface MobileTarget {
  source: Platform | "local" | "streaming";
  kind: DiscoveryKind;
  id: string;
  title: string;
}
export interface MobileCard extends MobileTarget {
  radar?: boolean;
  cover?: string;
  subtitle?: string;
  trackCount: number;
  description?: string;
}
export interface ListOrder {
  field: "none" | "title" | "artist" | "album" | "duration";
  desc: boolean;
  word: string;
}
export interface MobileSuggestion {
  kind: SearchKind;
  title: string;
  subtitle?: string;
  id?: string;
}
export interface MobileHome {
  featured: "daily" | "local" | "favorites";
  favorites: number;
  history: number;
  recent: MobileTrack[];
  incomplete: boolean;
}

export type Collection =
  | "home"
  | "daily"
  | "detail"
  | "personal"
  | "stats"
  | "local"
  | "external"
  | "downloads"
  | Platform
  | "streaming"
  | "favorites"
  | "history"
  | "queue"
  | "playlist";

/** 页面只能引用核心已经发布的曲目，无法提交路径、取链地址和鉴权信息 */
export interface MobileTrack extends Pick<Track, "id" | "title" | "duration" | "source"> {
  artist: string;
  album: string;
  entryId?: string;
  thumbnail?: string;
  links?: MobileTarget[];
  favorite?: boolean;
  plays?: number;
}

export interface MobileTransfer {
  thumbnail?: string;
  artist: string;
  id: string;
  title: string;
  cache: boolean;
  status: "queued" | "downloading" | "paused" | "failed" | "waiting";
}
export interface MobileStorage {
  cacheBytes: number;
  downloadBytes: number;
}
export interface MobileAudioFormat {
  codec: string;
  bitRate: number;
  sourceChannels: number;
}
export interface MobileState {
  type: "state";
  sequence: number;
  queueRevision: number;
  count: number;
  index: number;
  current: MobileTrack | null;
  mode: MobileMode;
  fm?: PersonalFmOptions;
  heartMode?: boolean;
  recommending?: Recommendation;
  generation: number;
  playing: boolean;
  loading: boolean;
  position: number;
  duration: number;
  speed: number;
  rate: number;
  channels: number;
  audio?: AudioStreamInfo & MobileAudioFormat;
  abLoop: AbLoopState;
  favorite: boolean;
  playlists: string[];
  searchHistory: string[];
  server: string;
  signedIn: Record<Platform, boolean>;
  cellular: boolean;
  quality: MobileQuality;
  requestedQuality?: MobileQuality;
  trial?: boolean;
  switching?: boolean;
  layout: MobileLayoutMode;
  effects: MobileEffects;
  offsetMs: number;
  match?: string;
  sleep?: MobileSleep;
  folders?: { id: string; name: string }[];
  folder: string;
  folderRevision: number;
  preferences: MobilePreferences;
  pluginEnabled: boolean;
  tasks: MobileTransfer[];
  storage?: MobileStorage;
  transfer?: string;
  downloaded: boolean;
  cached: boolean;
  offlineRevision: number;
  accountRevision: number;
  error: string;
}

export interface MobilePage {
  type: "page";
  request: string;
  revision: number;
  view: Collection;
  offset: number;
  total: number;
  order?: ListOrder;
  loaded?: number;
  tracks: MobileTrack[];
  cards?: MobileCard[];
  header?: MobileCard;
  home?: MobileHome;
  pending?: boolean;
  profile?: { name: string; avatar?: string; used?: number; capacity?: number };
  filter?: string;
  stats?: { plays: number; duration: number; daily: Record<string, number> };
}

export type CloudAction = "cloudUpload" | "cloudSearch" | "cloudMatch" | "cloudReset";
export type LibraryAction =
  | "inspect"
  | "create"
  | "rename"
  | "delete"
  | "add"
  | "removeSong"
  | "deleteCloud"
  | "likeSong"
  | "unlikeSong"
  | "subscribe"
  | "unsubscribe"
  | "clearHistory";
export interface LibraryOptions {
  queued?: number;
  candidates?: MobileTrack[];
  instant?: boolean;
  owned?: boolean;
  removable?: boolean;
  subscribed?: boolean;
  liked?: boolean;
  playlists?: { id: string; title: string }[];
}

export type MobileEvent =
  | { type: "comments"; request: string; data?: MusicCommentPage }
  | { type: "cloudStage"; request: string; stage: "uploading" | "finishing" }
  | { type: "suggestions"; request: string; items: MobileSuggestion[] }
  | { type: "transferProgress"; id: string; bytes: number; total?: number }
  | LyricChoice
  | {
      type: "managed";
      request: string;
      cancelled?: boolean;
      error?: string;
      options?: LibraryOptions;
    }
  | MobileState
  | MobilePage
  | { type: "notice"; message: string }
  | { type: "fftData"; generation: number; data: string }
  | { type: "visibility"; active: boolean }
  | { type: "position"; generation: number; position: number }
  | ({ type: "lyric"; entryId: string } & MobileLyric)
  | { type: "lyricCopied"; entryId: string; ok: boolean }
  | { type: "cover"; entryId: string; url: string; sample: string }
  | { type: "error"; message: string; request?: string };

export type CommentTarget =
  { entryId: string } | { view: Collection; revision: number; row: number };
export type MobileCommand =
  | { type: "fft"; enabled: boolean }
  | { type: "abLoop"; entryId: string; action: AbLoopAction; value?: number }
  | {
      type: "recommend";
      accountRevision: number;
      kind: Recommendation;
      options?: PersonalFmOptions;
    }
  | { type: "fmExit" | "fmDislike" | "heartExit"; entryId: string; accountRevision: number }
  | ({
      type: "comments";
      request: string;
      accountRevision: number;
      source: Platform;
      tab: CommentTab;
      pageNumber: number;
      cursor?: string;
    } & CommentTarget)
  | { type: "cancelComments"; request: string }
  | { type: "cancelCloud"; request: string }
  | { type: "routePicker"; x?: number; y?: number }
  | { type: "suggest"; request: string; source: Platform; query: string }
  | { type: "searchHistory"; action: "add" | "remove" | "clear"; word: string }
  | { type: "clearQueue"; revision: number }
  | {
      type: "batch";
      action: "favorite" | "append" | "download" | "playlist";
      request: string;
      view: Collection;
      revision: number;
      all: boolean;
      indices: number[];
      name?: string;
    }
  | {
      type: "preference";
      key: keyof MobilePreferences;
      value: MobilePreferences[keyof MobilePreferences];
    }
  | { type: "transfer"; id: string; action: "pause" | "resume" | "cancel" }
  | { type: "storage" | "plugins" | "servers" }
  | { type: "layout"; layout: MobileLayoutMode }
  | { type: "effects"; effects: MobileEffects }
  | { type: "sleep"; minutes: number; waitEnd: boolean }
  | { type: "quality"; entryId: string; quality: MobileQuality }
  | { type: "offset"; entryId: string; offsetMs: number }
  | { type: "copyLyrics"; entryId: string; text: string }
  | {
      type: "lyricSearch";
      entryId: string;
      request: string;
      query: string;
      source: LyricMatchSource;
    }
  | {
      type: "lyricPreview" | "lyricApply";
      entryId: string;
      request: string;
      index: number;
      search: string;
    }
  | { type: "lyricRestore" | "lyricCancel"; entryId: string }
  | {
      type:
        | "snapshot"
        | "play"
        | "pause"
        | "previous"
        | "next"
        | "favorite"
        | "accounts"
        | "folder"
        | "cancelDownload"
        | "clearCache";
    }
  | { type: "download" | "cache" | "deleteDownload"; entryId: string }
  | { type: "mode"; mode: MobileMode }
  | { type: "seek"; position: number }
  | { type: "speed"; speed: number }
  | {
      type: "browse";
      view: Collection;
      request: string;
      offset: number;
      query: string;
      revision?: number;
      category?: SearchKind;
      filter?: string;
      target?: MobileTarget;
      restore?: number;
      order?: ListOrder;
    }
  | {
      type:
        | "downloadRow"
        | "deleteRow"
        | "select"
        | "append"
        | "playNext"
        | "appendAll"
        | "like"
        | "addTo"
        | "remove"
        | "move";
      index: number;
      revision: number;
      to?: number;
      name?: string;
      view: Collection;
    }
  | {
      type: "manage";
      request: string;
      action: LibraryAction | CloudAction;
      view: Collection;
      revision: number;
      accountRevision: number;
      row?: number;
      value?: string;
      search?: string;
      candidate?: number;
    }
  | { type: "activateFolder"; id: string }
  | { type: "collect"; name: string };
