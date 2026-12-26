<script setup lang="ts">
import type { LyricLine } from "lyric-kit";
import { usePlaybackTime } from "@/composables/usePlaybackTime";
import { getCurrentTime } from "@/services/playback";

const props = defineProps<{
  lines: LyricLine[];
  offsetMs: number;
  position: number;
  playing: boolean;
  showTranslation?: boolean;
  showRomanization?: boolean;
  showWordRomanization?: boolean;
}>();
const panel = ref<HTMLElement>();
const visibility = useDocumentVisibility();
const motion = usePreferredReducedMotion();
const active = ref(-1);
const rows = computed(() =>
  props.lines.map((line) => ({
    ...line,
    text: line.words
      .map((w) => w.word)
      .join("")
      .trim(),
    roman:
      (props.showWordRomanization && line.words.map((w) => w.romanWord).join("")) ||
      (props.showRomanization && line.romanLyric),
  })),
);
let words: HTMLElement[] = [];

/** 逐字进度走播放时钟，只更新当前行里正在变化的遮罩 */
function highlight(time: number) {
  const line = props.lines[active.value];
  if (!line || line.words.length !== words.length) return;
  for (let i = 0; i < words.length; i++) {
    const word = line.words[i];
    const progress = (time - word.startTime) / Math.max(word.endTime - word.startTime, 1);
    const fill = Math.min(Math.max(progress, 0), 1) * 100 + "%";
    if (words[i].style.getPropertyValue("--fill") !== fill)
      words[i].style.setProperty("--fill", fill);
  }
}

/** 预览只读当前进度，确认应用前不改变播放页的时间轴 */
function sync(time: number) {
  const ms = time + props.offsetMs;
  const index = props.lines.findLastIndex((line) => line.startTime <= ms);
  if (active.value !== index) {
    words = [];
    active.value = index;
  } else highlight(ms);
}
const clock = usePlaybackTime(sync);

watchEffect(() => {
  if (visibility.value !== "visible") return clock.stop();
  if (props.playing && motion.value !== "reduce") {
    sync(getCurrentTime());
    clock.start();
  } else {
    clock.stop();
    sync(props.position);
  }
});

watchPostEffect(() => {
  const container = panel.value;
  const line = container?.children[active.value] as HTMLElement | undefined;
  words = [];
  if (!container || !line || visibility.value !== "visible") return;
  const reduced = motion.value === "reduce";
  container.scrollTo({
    top: line.offsetTop - (container.clientHeight - line.clientHeight) / 2,
    behavior: reduced ? "auto" : "smooth",
  });
  if (!reduced) {
    words = Array.from(line.querySelectorAll<HTMLElement>(".preview-word"));
    highlight(getCurrentTime() + props.offsetMs);
  }
});
</script>

<template>
  <div
    ref="panel"
    class="relative flex-1 flex flex-col min-h-0 overflow-y-auto rounded-md bg-on-surface/4 px-3 py-2.5 gap-1"
  >
    <p
      v-for="(line, index) in rows"
      :key="index"
      :aria-current="index === active"
      class="m-0 shrink-0 text-sm leading-relaxed transition-colors duration-200"
      :class="[
        line.isDuet && 'text-right',
        index === active ? 'text-primary' : 'text-on-surface/45',
      ]"
    >
      <template v-if="index === active && line.words.length > 1 && motion !== 'reduce'">
        <span v-for="(word, wordIndex) in line.words" :key="wordIndex" class="preview-word">
          {{ word.word }}
        </span>
      </template>
      <template v-else>{{ line.text }}</template>
      <span v-if="showTranslation && line.translatedLyric" class="block text-xs">
        {{ line.translatedLyric }}
      </span>
      <span v-if="line.roman" class="block text-xs italic">{{ line.roman }}</span>
    </p>
  </div>
</template>

<style scoped>
.preview-word {
  background-image: linear-gradient(
    90deg,
    rgb(var(--s-primary)) var(--fill, 0%),
    rgb(var(--s-on-surface) / 0.45) var(--fill, 0%)
  );
  background-clip: text;
  color: transparent;
}
</style>
