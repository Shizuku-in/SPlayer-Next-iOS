import { call, host } from "./host";

interface Track {
  path: string;
  title: string;
}
interface Status {
  generation: number;
  playing: boolean;
  position: number;
  duration: number;
  rate: number;
  channels: number;
}

export interface AudioCommand {
  type: "scan" | "select" | "next" | "pause" | "play" | "seek" | "route" | "interrupt" | "resume";
  index?: number;
  position?: number;
  allowed?: boolean;
}

/** 0B 本地顺序播放，命令和曲终事件始终在同一运行时处理 */
export class PlaybackController {
  private tracks: Track[] = [];
  private index = -1;
  private intent = false;
  private interrupted = false;
  private resumeAfterInterruption = false;
  private generation = 0;
  private revision = 0;
  private pending = Promise.resolve();
  private playing = false;
  private loaded = false;

  /** 只发布已确认的输出状态 */
  private update(status: Status) {
    this.generation = status.generation;
    this.playing = status.playing;
    host.notify(JSON.stringify({ type: "status", index: this.index, ...status }));
  }

  /** 立即静音，阻止在途操作自动恢复 */
  private pause() {
    this.intent = false;
    this.playing = false;
    host.pause();
    host.notify(JSON.stringify({ type: "paused" }));
  }

  /** 按顺序重建设备和切歌，过期加载始终以暂停状态提交 */
  dispatch(command: AudioCommand) {
    const { type } = command;
    if (type === "interrupt") {
      if (!this.interrupted) this.resumeAfterInterruption = this.intent && this.playing;
      this.interrupted = true;
      this.pause();
      return;
    }
    if (type === "resume") {
      if (!this.interrupted) return;
      this.interrupted = false;
      this.intent = !!command.allowed && this.resumeAfterInterruption;
      this.resumeAfterInterruption = false;
      if (!this.intent) return;
    } else if (type === "pause") {
      this.resumeAfterInterruption = false;
      this.pause();
      return;
    } else if (type === "select" || type === "next" || type === "play") {
      this.resumeAfterInterruption = false;
      if (this.interrupted || !this.tracks.length) return;
      if (
        type === "select" &&
        (command.index === undefined ||
          !Number.isInteger(command.index) ||
          !this.tracks[command.index])
      )
        return;
      this.intent = true;
    } else if (this.interrupted || !["seek", "route", "scan"].includes(type)) return;
    const selection = type === "select" || type === "next" || (type === "play" && this.index < 0);
    if (selection) {
      const index = type === "select" ? command.index : (this.index + 1) % this.tracks.length;
      if (index == null || !this.tracks[index]) return;
      this.index = index;
      this.revision++;
      this.loaded = false;
      this.playing = false;
      host.pause();
    }
    const revision = this.revision;
    this.pending = this.pending
      .then(async () => {
        if (revision !== this.revision) return;
        if (type === "scan") {
          const tracks = await call<Track[]>("scan", null);
          if (this.index >= 0) return;
          this.tracks = tracks;
          host.notify(
            JSON.stringify({ type: "library", titles: tracks.map((track) => track.title) }),
          );
          return;
        }
        if (this.index < 0) return;
        let status: Status | undefined;
        if (!this.loaded) {
          status = await call<Status>("load", this.tracks[this.index].path);
          if (revision !== this.revision) return;
          this.loaded = true;
        } else if (type === "seek") status = await call<Status>("seek", command.position);
        else if (type === "route" || type === "resume")
          status = await call<Status>("rebuild", null);
        if (revision !== this.revision) return;
        if (this.intent && !status?.playing) status = await call<Status>("play", null);
        if (revision !== this.revision) return;
        if (!this.intent && status?.playing) {
          this.pause();
          status.playing = false;
        }
        if (status) this.update(status);
      })
      .catch(() => {
        if (revision !== this.revision) return;
        this.pause();
        host.notify(JSON.stringify({ type: "error", message: "音频操作失败" }));
      });
  }

  /** 忽略旧曲和暂停后迟到的事件 */
  event(type: string, generation: number, position: number) {
    if (generation !== this.generation || !this.playing) return;
    if (type === "ended" && this.intent) this.dispatch({ type: "next" });
    if (type === "position") host.notify(JSON.stringify({ type, position }));
    if (type === "failure") {
      this.pause();
      host.notify(JSON.stringify({ type: "error", message: "输出或音源失效" }));
    }
  }
}
