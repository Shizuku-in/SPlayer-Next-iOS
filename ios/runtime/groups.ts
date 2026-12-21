import type { MobileCard } from "@shared/types/mobile";
import type { Track } from "@shared/types/player";

export interface Group {
  card: MobileCard;
  tracks?: Track[];
}

/** 文件夹只展示末级名称，分组仍使用完整相对目录，避免同名子目录串歌 */
export function localGroups(tracks: Track[], category: string) {
  const groups = new Map<string, Group>();
  for (const track of tracks) {
    const folder = track.path?.split("/").slice(0, -1).join("/") ?? "";
    const artist = track.artists.map((a) => a.name).join(" / ");
    const entries =
      category === "artist"
        ? track.artists.map((a) => [a.name, a.name])
        : category === "album"
          ? [
              [
                JSON.stringify([track.album?.name, track.album?.artist ?? artist]),
                track.album?.name,
              ],
            ]
          : [[folder, folder.split("/").at(-1) || "根目录"]];
    for (const [key, title] of entries) {
      if (key === undefined || !title) continue;
      let group = groups.get(key);
      if (!group) {
        group = {
          card: {
            id: String(groups.size),
            source: "local",
            kind: category === "album" || category === "artist" ? category : "playlist",
            title,
            subtitle: category === "album" ? artist : undefined,
            trackCount: 0,
          },
          tracks: [],
        };
        groups.set(key, group);
      }
      group.tracks!.push(track);
      group.card.trackCount++;
    }
  }
  return [...groups.values()];
}
