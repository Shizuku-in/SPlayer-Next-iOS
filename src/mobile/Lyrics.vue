<script setup lang="ts">
import { ref, onMounted, onUnmounted, watch } from "vue";
import { parseLyric } from "lyric-kit";
import { LyricPlayer, type LyricLineMouseEvent } from "@applemusic-like-lyrics/core";
import "@applemusic-like-lyrics/core/style.css";
import { getCurrentTime } from "@/services/playback";
import { useMobile, send } from "./store";

const store = useMobile();
const mount = ref<HTMLElement>();
const plain = ref("");
let player: LyricPlayer | undefined;
let frame = 0;
let last = 0;
const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");

/** 随系统设置切换逐行弹簧和缩放，保留歌词对时 */
function syncMotion() {
  player?.setEnableSpring(!reduced.matches);
  player?.setEnableScale(!reduced.matches);
}

/** 逐字高亮使用插值时钟，仅在歌词可见时逐帧更新 */
function tick(now: number) {
  if (!player) return;
  player.setCurrentTime(getCurrentTime());
  player.update(Math.min(64, now - last));
  last = now;
  frame = requestAnimationFrame(tick);
}

/** 后台停止动画和歌词更新 */
function sync() {
  cancelAnimationFrame(frame);
  if (!player) return;
  if (document.hidden || plain.value) {
    player.pause();
    return;
  }
  if (store.state?.playing) player.resume();
  else player.pause();
  player.setCurrentTime(getCurrentTime(), true);
  last = performance.now();
  frame = requestAnimationFrame(tick);
}

/** 歌词行点击交由核心执行实际跳转 */
function seek(e: Event) {
  const position = (e as LyricLineMouseEvent).line?.getLine().startTime;
  if (position !== undefined) send({ type: "seek", position });
}

/** 无时间轴时仍显示原文 */
function render() {
  if (!player) return;
  plain.value = "";
  try {
    const lines = parseLyric(store.lyric).lines;
    if (lines.length) player.setLyricLines(lines, getCurrentTime());
    else plain.value = store.lyric || "暂无歌词";
  } catch {
    plain.value = store.lyric || "暂无歌词";
  }
  sync();
}
onMounted(() => {
  player = new LyricPlayer();
  player.setEnableBlur(false);
  player.setAlignPosition(0.35);
  player.setAlignAnchor("top");
  player.setWordFadeWidth(0.5);
  player.setLinePosYSpringParams({ mass: 1, damping: 15, stiffness: 100, soft: false });
  player.setLineScaleSpringParams({ mass: 1, damping: 20, stiffness: 100, soft: false });
  syncMotion();
  reduced.addEventListener("change", syncMotion);
  player.getElement().style.cssText = "width:100%;height:100%";
  player.addEventListener("line-click", seek);
  mount.value?.append(player.getElement());
  document.addEventListener("visibilitychange", sync);
  // 与桌面端一致，等容器尺寸稳定再初始化逐字布局
  frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(render);
  });
});
watch(() => store.lyric, render);
watch(() => store.state?.playing, sync);
onUnmounted(() => {
  reduced.removeEventListener("change", syncMotion);
  document.removeEventListener("visibilitychange", sync);
  cancelAnimationFrame(frame);
  player?.removeEventListener("line-click", seek);
  player?.dispose();
  player = undefined;
});
</script>
<template>
  <div class="lyrics">
    <div v-show="!plain" ref="mount" class="lines"></div>
    <p v-if="plain">{{ plain }}</p>
  </div>
</template>
