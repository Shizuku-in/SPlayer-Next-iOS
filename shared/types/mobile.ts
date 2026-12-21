import type { Track } from "./player";

export type MobileMode = "list" | "one" | "shuffle";
export type Collection =
  "local" | "netease" | "streaming" | "favorites" | "history" | "queue" | "playlist";

/** 页面只能引用核心已经发布的曲目，无法提交路径、取链地址和鉴权信息 */
export interface MobileTrack extends Pick<Track, "id" | "title" | "duration" | "source"> {
  artist: string;
  album: string;
  entryId?: string;
  thumbnail?: string;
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
  ncm: boolean;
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
}

export type MobileEvent =
  | MobileState
  | MobilePage
  | { type: "position"; generation: number; position: number }
  | { type: "lyric"; entryId: string; text: string }
  | { type: "cover"; entryId: string; url: string; sample: string }
  | { type: "error"; message: string; request?: string };

export type MobileCommand =
  | { type: "snapshot" | "play" | "pause" | "previous" | "next" | "favorite" | "accounts" }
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
    }
  | {
      type: "select" | "append" | "remove" | "move";
      index: number;
      revision: number;
      to?: number;
      view: Collection;
    }
  | { type: "collect"; name: string };
