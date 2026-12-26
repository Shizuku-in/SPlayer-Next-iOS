import { mobile } from "../../src/i18n/locales/zh-CN.json";
import type { MobileCommand, MobileEvent } from "@shared/types/mobile";
import { PlaybackController } from "../runtime/playback";
import { audio, tracks } from "./fixtures";

const player = new PlaybackController();
let session = "";
let lastCover: string | undefined;
const page = window as Window & { splayerReceive?: (session: string, event: MobileEvent) => void };

/** 仅在预览用户点击复制时调用浏览器剪贴板 */
async function copyLyrics(pageId: string, entryId: string, text: string) {
  let ok = false;
  try {
    await navigator.clipboard.writeText(text);
    ok = true;
  } catch {
    // 预览嵌入页或非安全源可能没有剪贴板权限
  }
  page.splayerReceive?.(pageId, { type: "lyricCopied", entryId, ok });
}

/** 替代 WKWebView 的消息端口，不加载原生凭据和在线服务 */
function postMessage(command: MobileCommand & { page: string }) {
  session = command.page;
  if (command.type === "snapshot") document.documentElement.dataset.preview = "";
  if (command.type === "copyLyrics") return void copyLyrics(session, command.entryId, command.text);
  if (command.type === "folder")
    return player.dispatch({ type: "directory", id: "preview", name: "示例目录" });
  if (["accounts", "plugins", "servers"].includes(command.type)) {
    page.splayerReceive?.(session, { type: "error", message: mobile.preferences.preview });
    return;
  }
  player.dispatch(command);
}

Object.assign(window, { webkit: { messageHandlers: { player: { postMessage } } } });
window.addEventListener("preview", (e) => {
  const event = (e as CustomEvent<MobileEvent>).detail;
  if (event.type === "state")
    for (const task of event.tasks)
      task.thumbnail = tracks.find((song) => song.title === task.title)?.cover;
  if (event.type === "comments" && event.data) {
    event.data.list.forEach((item, i) => {
      item.avatar = tracks[i + 1].cover;
    });
  }
  if (event.type === "page") {
    if (event.profile) event.profile.avatar = tracks[0].cover;
    for (const row of [...event.tracks, ...(event.home?.recent ?? [])])
      row.thumbnail = tracks[Number(row.id)]?.cover;
    for (const card of [...(event.cards ?? []), event.header])
      if (card) card.cover = tracks[Number(card.id.split("_").at(-1)) - 1]?.cover;
  }
  page.splayerReceive?.(session, event);
  if (event.type === "state" && event.current?.entryId !== lastCover) {
    lastCover = event.current?.entryId;
    if (!lastCover || !event.current) return;
    const url = tracks[Number(event.current.id)]?.cover;
    if (url)
      page.splayerReceive?.(session, {
        type: "cover",
        entryId: lastCover,
        url,
        sample: url,
      });
  }
});

let last = performance.now();
setInterval(() => {
  const now = performance.now();
  if (audio.playing) {
    audio.position += (now - last) * audio.speed;
    player.event(
      audio.position >= audio.duration ? "ended" : "position",
      audio.generation,
      audio.position,
    );
  }
  last = now;
}, 200);
