<script setup lang="ts">
import DefaultLyrics from "@/components/player/Lyrics/DefaultLyrics.vue";
import { usePlaybackTime } from "@/composables/usePlaybackTime";
import { getCurrentTime } from "@/services/playback";
import { send, useMobile } from "./store";

const m = useMobile();
const renderer = ref<InstanceType<typeof DefaultLyrics>>();
const visibility = useDocumentVisibility();
const reduced = usePreferredReducedMotion();
// 跨横屏高度断点后重新测量，避免物理引擎沿用旧的行高与锚点
const short = useMediaQuery("(max-height: 560px)");
const still = ref<HTMLElement>();
const spring = { mass: 0.9, damping: 15, stiffness: 90 };
const offset = computed(() => m.state?.offsetMs ?? 0);
const clock = usePlaybackTime((ms) => renderer.value?.setCurrentTime(ms + offset.value));
/** 行时间已含显示偏移，点击时逆向换算到音频时间 */
function jump(ms: number) {
  send({
    type: "seek",
    position: Math.max(0, Math.min(m.state?.duration || Infinity, ms - offset.value)),
  });
}

/** 播放页退出和后台冻结渲染，恢复时直接对齐音频时间 */
function sync() {
  if (!renderer.value || !m.player || visibility.value !== "visible") {
    clock.stop();
    renderer.value?.freeze();
    return;
  }
  renderer.value.setCurrentTime(getCurrentTime() + offset.value);
  renderer.value.resume();
  if (m.state?.playing) clock.start();
  else clock.stop();
}

watch([renderer, offset, visibility, () => m.player, () => m.state?.playing], sync, {
  flush: "post",
});
watch(
  () => m.position,
  () => {
    if (!m.state?.playing) renderer.value?.setCurrentTime(getCurrentTime() + offset.value);
  },
);

// 减弱动态效果时只定位当前行，不启用物理滚动与缩放
watchPostEffect(() => {
  const panel = still.value;
  const line = panel?.children[m.lyricIndex] as HTMLElement | undefined;
  if (panel && line && m.player) panel.scrollTop = line.offsetTop - panel.clientHeight * 0.35;
});
</script>

<template>
  <div class="lyrics">
    <p v-if="!m.parsed">{{ m.lyric || "暂无歌词" }}</p>
    <div v-else-if="reduced === 'reduce'" ref="still" class="lines still">
      <button
        v-for="(line, i) in m.parsed.lines"
        :key="i"
        :aria-current="i === m.lyricIndex"
        @click="jump(line.startTime)"
      >
        {{ line.words.map((word) => word.word).join("") }}
        <span v-if="line.translatedLyric">{{ line.translatedLyric }}</span>
      </button>
    </div>
    <DefaultLyrics
      v-else
      :key="Number(short)"
      ref="renderer"
      class="lines"
      :lyric-lines="m.parsed.lines"
      :initial-time="getCurrentTime() + offset"
      :playing="m.state?.playing"
      :spring-config="spring"
      show-ruby
      @seek="jump"
      @ready="sync"
    />
  </div>
</template>
