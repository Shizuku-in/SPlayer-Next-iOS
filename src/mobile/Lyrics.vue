<script setup lang="ts">
import AMLLLyrics from "@/components/player/Lyrics/AMLLLyrics.vue";
import DefaultLyrics from "@/components/player/Lyrics/DefaultLyrics.vue";
import { usePlaybackTime } from "@/composables/usePlaybackTime";
import { getCurrentTime } from "@/services/playback";
import { amllDefaults } from "@/utils/lyric/amll";
import { send, useMobile } from "./store";

const m = useMobile();
const renderer =
  shallowRef<Pick<InstanceType<typeof DefaultLyrics>, "setCurrentTime" | "freeze" | "resume">>();
const visibility = useDocumentVisibility();
const reduced = usePreferredReducedMotion();
// 跨横屏高度断点后重新测量，避免物理引擎沿用旧的行高与锚点
const short = useMediaQuery("(max-height: 560px)");
const still = ref<HTMLElement>();
const spring = { mass: 0.9, damping: 15, stiffness: 90 };
const prefs = computed(() => m.state!.preferences);
const offset = computed(() => m.state?.offsetMs ?? 0);
const display = computed(() => {
  const {
    showTranslation,
    showRomanization,
    showWordRomanization,
    showRuby,
    enableBlur,
    hidePassedLines,
  } = prefs.value;
  return {
    showTranslation,
    showRomanization,
    showWordRomanization,
    showRuby,
    enableBlur,
    hidePassedLines,
    playing: m.state?.playing,
  };
});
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
  renderer.value.resume();
  renderer.value.setCurrentTime(getCurrentTime() + offset.value, true);
  if (m.state?.playing) clock.start();
  else clock.stop();
}

watch(
  [renderer, offset, visibility, () => m.player, () => m.state?.playing, () => m.state?.generation],
  sync,
  {
    flush: "post",
  },
);
watch(
  () => m.position,
  (time, old) => {
    if (
      (!m.state?.playing || Math.abs(time - old) > 1000) &&
      m.player &&
      visibility.value === "visible"
    )
      renderer.value?.setCurrentTime(getCurrentTime() + offset.value, true);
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
        :style="{
          textAlign:
            prefs.lyricAlignment === 'auto'
              ? line.isDuet
                ? 'right'
                : 'left'
              : prefs.lyricAlignment,
          visibility: prefs.hidePassedLines && i < m.lyricIndex ? 'hidden' : undefined,
        }"
        @click="jump(line.startTime)"
      >
        <template v-for="(word, j) in line.words" :key="j">
          <ruby v-if="prefs.showRuby && word.ruby?.length">
            {{ word.word }}
            <rt>{{ word.ruby.map((r) => r.word).join("") }}</rt>
          </ruby>
          <ruby v-else-if="prefs.showWordRomanization && word.romanWord">
            {{ word.word }}
            <rt>{{ word.romanWord }}</rt>
          </ruby>
          <template v-else>{{ word.word }}</template>
        </template>
        <span v-if="prefs.showTranslation && line.translatedLyric">{{ line.translatedLyric }}</span>
        <span
          v-if="
            prefs.showRomanization &&
            line.romanLyric &&
            !(prefs.showWordRomanization && line.words.some((w) => w.romanWord))
          "
        >
          {{ line.romanLyric }}
        </span>
      </button>
    </div>
    <AMLLLyrics
      v-else-if="prefs.lyricEngine === 'amll'"
      :key="short ? 'amll-short' : 'amll'"
      ref="renderer"
      :lyric-lines="m.parsed.lines"
      :initial-time="getCurrentTime() + offset"
      :tuning="amllDefaults"
      :offset-ms="offset"
      v-bind="display"
      @seek="jump"
      @ready="sync"
    />
    <DefaultLyrics
      v-else
      :key="Number(short)"
      ref="renderer"
      class="lines"
      :lyric-lines="m.parsed.lines"
      :initial-time="getCurrentTime() + offset"
      :alignment="prefs.lyricAlignment"
      :spring-config="spring"
      v-bind="display"
      @seek="jump"
      @ready="sync"
    />
  </div>
</template>
