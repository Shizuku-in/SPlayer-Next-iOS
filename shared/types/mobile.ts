import type { Platform } from "./platform";
import type { Track } from "./player";

export type MobileMode = "list" | "one" | "shuffle";
export type MobileQuality = "sq" | "hq" | "lossless" | "hi-res";
export type DiscoveryKind = "artist" | "album" | "playlist";
export type SearchKind = "song" | DiscoveryKind;
export interface MobileTarget {
  source: Platform;
  kind: DiscoveryKind;
  id: string;
  title: string;
}
export interface MobileCard extends MobileTarget {
  cover?: string;
  subtitle?: string;
  trackCount: number;
  description?: string;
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
}

export interface MobileState {
  type: "state";
  sequence: number;
  queueRevision: number;
  count: number;
  index: number;
  current: MobileTrack | null;
  mode: MobileMode;
  generation: number;
  playing: boolean;
  loading: boolean;
  position: number;
  duration: number;
  speed: number;
  rate: number;
  channels: number;
  favorite: boolean;
  playlists: string[];
  server: string;
  signedIn: Record<Platform, boolean>;
  cellular: boolean;
  quality: MobileQuality;
  folder: string;
  folderRevision: number;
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
  tracks: MobileTrack[];
  cards?: MobileCard[];
  header?: MobileCard;
  home?: MobileHome;
  pending?: boolean;
}

export type MobileEvent =
  | MobileState
  | MobilePage
  | { type: "notice"; message: string }
  | { type: "position"; generation: number; position: number }
  | { type: "lyric"; entryId: string; text: string }
  | { type: "cover"; entryId: string; url: string; sample: string }
  | { type: "error"; message: string; request?: string };

export type MobileCommand =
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
      target?: MobileTarget;
      restore?: number;
    }
  | {
      type: "select" | "append" | "playNext" | "appendAll" | "like" | "addTo" | "remove" | "move";
      index: number;
      revision: number;
      to?: number;
      name?: string;
      view: Collection;
    }
  | { type: "collect"; name: string };
