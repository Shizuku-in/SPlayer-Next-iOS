<script setup lang="ts">
import {
  abLoop,
  autoClose,
  quality as qualityText,
  comments,
  common,
  equalizer,
  mobile,
  player,
  settings,
  speed,
} from "@/i18n/locales/zh-CN.json";
import type { MobileEffects, MobileLayoutMode, MobileQuality } from "@shared/types/mobile";
import { isPlatform } from "@shared/types/platform";
import {
  EQ_PRESETS,
  EQ_PRESET_ORDER,
  matchPreset,
  FREQ_LABELS,
  BAND_MIN,
  BAND_MAX,
  PREAMP_MIN,
  PREAMP_MAX,
} from "@shared/defaults/equalizer";
import { send, time, useMobile } from "./store";
import FmModeChoices from "@/components/modals/FmModeChoices.vue";
import type { PersonalFmMode, PersonalFmSubMode } from "@shared/types/platform/netease";
import { getCurrentTime } from "@/services/playback";
import { formatTimeWithDeci } from "@/utils/time";
import type { AbLoopAction } from "@shared/types/abLoop";
import AbLoopPanel from "@/components/modals/AbLoopPanel.vue";
import AudioInfo from "./AudioInfo.vue";
import PlaybackProgress from "./PlaybackProgress.vue";
import VisualPreferences from "./VisualPreferences.vue";
import CopyLyrics from "./CopyLyrics.vue";
import LyricPreferences from "./LyricPreferences.vue";
import LyricPicker from "./LyricPicker.vue";
const m = useMobile();
const emit = defineEmits<{ close: []; comments: [] }>();
const t = mobile.playback;
const titles = {
  main: t.title,
  fm: player.fm.modeSettings,
  layout: settings.playerLayout.label,
  visuals: mobile.visuals.title,
  loop: abLoop.title,
  audio: qualityText.outputInfo,
  lyrics: t.lyrics,
  display: settings.group.lyric,
  copy: player.copyLyric.title,
  quality: t.quality,
  effects: equalizer.title,
  sleep: autoClose.title,
};
const props = defineProps<{ initial: "main" | "fm" | "audio" | "loop" }>();
const panel = ref<keyof typeof titles>(props.initial);
const radioMode = ref<PersonalFmMode>(m.state?.fm?.mode ?? "DEFAULT");
const scene = ref<PersonalFmSubMode>(m.state?.fm?.submode ?? "EXERCISE");
/** 沿用桌面选择逻辑，场景模式选中具体标签后生效 */
function changeMode(value: PersonalFmMode, submode?: PersonalFmSubMode) {
  const state = m.state;
  if (!state?.fm || state.recommending) return;
  radioMode.value = value;
  if (value === "SCENE_RCMD" && !submode) return;
  if (submode) scene.value = submode;
  send({
    type: "recommend",
    kind: "fm",
    options: submode ? { mode: value, submode } : { mode: value },
    accountRevision: state.accountRevision,
  });
}
const sheet = ref<HTMLElement>();
const modes: MobileLayoutMode[] = ["classic", "fullCover", "fullLyric", "apple"];
const qualities: Record<MobileQuality, string> = t.qualityNames;
const entryId = m.current!.entryId!;
const online = isPlatform(m.current?.source);
const range = computed(() => {
  const loop = m.state?.abLoop;
  if (!loop?.enable || loop.pointA === null || loop.pointB === null) return "";
  return formatTimeWithDeci(loop.pointA) + " – " + formatTimeWithDeci(loop.pointB);
});

/** 取落指时的播放时钟，微调交给核心按已确认的标记累加 */
function editLoop(action: AbLoopAction, delta?: number) {
  const value =
    action === "setA" || action === "setB" ? Math.min(m.state!.duration, getCurrentTime()) : delta;
  send({ type: "abLoop", entryId, action, ...(value === undefined ? {} : { value }) });
}
const minutes = ref(m.state?.sleep?.minutes ?? 30);
const waitEnd = ref(m.state?.sleep?.waitEnd ?? false);
const now = ref(Date.now());
let interval: number | undefined;
const sleep = computed(() => m.state?.sleep);
const remaining = computed(() => (sleep.value ? Math.max(0, sleep.value.deadline - now.value) : 0));
const countdown = computed(() => (remaining.value ? time(remaining.value) : t.waiting));
const visibility = useDocumentVisibility();
watch(
  [sleep, visibility],
  ([timer, visible]) => {
    clearInterval(interval);
    now.value = Date.now();
    if (timer && visible === "visible")
      interval = window.setInterval(() => (now.value = Date.now()), 1000);
  },
  { immediate: true },
);
onUnmounted(() => clearInterval(interval));
watch(panel, () => sheet.value?.scrollTo(0, 0));
const effect = ref<MobileEffects>({ ...m.state!.effects, bands: [...m.state!.effects.bands] });
const preset = computed(() => matchPreset(effect.value.bands));
/** 松手时一次提交完整参数，不让滑块拖动向核心逐帧发消息 */
function apply(changes: Partial<MobileEffects> = {}) {
  Object.assign(effect.value, changes);
  send({ type: "effects", effects: { ...effect.value, bands: [...effect.value.bands] } });
}
/** 选择布局后立即回到播放器预览 */
function switchMode(layout: MobileLayoutMode) {
  send({ type: "layout", layout });
  emit("close");
}
/** 每次更新替换原有计时，零分钟表示取消 */
function setTimer(duration: number) {
  if (!Number.isInteger(duration) || duration < 0 || duration > 1440) return;
  send({ type: "sleep", minutes: duration, waitEnd: waitEnd.value });
  emit("close");
}
</script>

<template>
  <div v-if="m.state" class="shade tools" @click.self="emit('close')">
    <section
      ref="sheet"
      class="sheet"
      :class="{ copying: panel === 'copy' }"
      role="dialog"
      :aria-label="titles[panel]"
    >
      <div class="heading">
        <button v-if="panel !== 'main'" aria-label="返回" @click="panel = 'main'">
          <IconLucideChevronLeft />
        </button>
        <h2>{{ titles[panel] }}</h2>
        <button :aria-label="common.close" @click="emit('close')"><IconLucideX /></button>
      </div>
      <template v-if="panel === 'main'">
        <button v-if="m.state.fm" @click="panel = 'fm'">
          <IconLucideRadio />
          {{ titles.fm }}
          <IconLucideChevronRight class="ml-auto" />
        </button>
        <button @click="emit('comments')">
          <IconLucideMessageCircle />
          {{ comments.name }}
          <IconLucideChevronRight class="ml-auto" />
        </button>
        <button @click="panel = 'layout'">
          <IconLucidePanelsTopLeft />
          {{ titles.layout }}
          <small>{{ settings.playerLayout[m.state.layout] }}</small>
          <IconLucideChevronRight />
        </button>
        <button @click="panel = 'visuals'">
          <IconLucideActivity />
          {{ titles.visuals }}
          <small>{{ settings.playerBgType[m.state.preferences.playerBgType] }}</small>
          <IconLucideChevronRight />
        </button>
        <button :disabled="!m.state.duration || m.state.loading" @click="panel = 'loop'">
          <IconLucideRepeat2 />
          {{ titles.loop }}
          <small>{{ range }}</small>
          <IconLucideChevronRight />
        </button>
        <button @click="panel = 'lyrics'">
          <IconLucideTextQuote />
          {{ titles.lyrics }}
          <small>{{ m.state.offsetMs }} ms</small>
          <IconLucideChevronRight />
        </button>
        <button @click="panel = 'display'">
          <IconLucideCaptions />
          {{ titles.display }}
          <small>{{ settings.lyricEngine[m.state.preferences.lyricEngine] }}</small>
          <IconLucideChevronRight />
        </button>
        <button v-if="m.lyric" @click="panel = 'copy'">
          <IconLucideCopy />
          {{ titles.copy }}
          <IconLucideChevronRight class="ml-auto" />
        </button>
        <button v-if="online" @click="panel = 'quality'">
          <IconLucideAudioLines />
          {{ titles.quality }}
          <small>
            {{
              m.state.switching
                ? t.switching
                : qualities[m.state.requestedQuality ?? m.state.quality]
            }}
          </small>
          <IconLucideChevronRight />
        </button>
        <button :disabled="!m.state.audio" @click="panel = 'audio'">
          <IconLucideInfo />
          {{ titles.audio }}
          <small>{{ m.state.audio?.codec.toUpperCase() }}</small>
          <IconLucideChevronRight />
        </button>
        <button @click="panel = 'effects'">
          <IconLucideSlidersVertical />
          {{ titles.effects }}
          <small>{{ effect.enabled ? equalizer.preset[preset] : "" }}</small>
          <IconLucideChevronRight />
        </button>
        <button @click="panel = 'sleep'">
          <IconLucideTimer />
          {{ titles.sleep }}
          <small>{{ sleep ? countdown : "" }}</small>
          <IconLucideChevronRight />
        </button>
      </template>
      <template v-else-if="panel === 'fm'">
        <FmModeChoices
          :active-mode="radioMode"
          :active-sub-mode="scene"
          :switching="!!m.state.recommending"
          @mode="changeMode"
          @scene="changeMode('SCENE_RCMD', $event)"
        />
        <button
          class="mt-2"
          @click="
            send({ type: 'fmExit', entryId, accountRevision: m.state.accountRevision });
            emit('close');
          "
        >
          <IconLucideLogOut />
          {{ mobile.online.exit }}
        </button>
      </template>
      <template v-else-if="panel === 'layout'">
        <button
          v-for="mode in modes"
          :key="mode"
          :aria-pressed="m.state.layout === mode"
          @click="switchMode(mode)"
        >
          <IconLucideColumns2 v-if="mode === 'classic'" />
          <IconLucideDisc3 v-else-if="mode === 'fullCover'" />
          <IconLucideTextQuote v-else-if="mode === 'fullLyric'" />
          <IconSpAmLyrics v-else />
          {{ settings.playerLayout[mode] }}
          <IconLucideCheck v-if="m.state.layout === mode" class="ml-auto" />
        </button>
      </template>
      <VisualPreferences v-else-if="panel === 'visuals'" />
      <AudioInfo v-else-if="panel === 'audio'" />
      <div v-else-if="panel === 'loop'" class="loop">
        <PlaybackProgress />
        <AbLoopPanel
          :loop="m.state.abLoop"
          :label="(key) => abLoop[key].replace('{n}', '0.1')"
          @action="editLoop"
        />
      </div>
      <LyricPreferences v-else-if="panel === 'display'" />
      <CopyLyrics v-else-if="panel === 'copy'" @close="emit('close')" />
      <LyricPicker v-else-if="panel === 'lyrics'" @close="emit('close')" />
      <template v-else-if="panel === 'quality'">
        <p>{{ t.qualityHint }}</p>
        <button
          v-for="(label, quality) in qualities"
          :key="quality"
          :disabled="m.state.loading || m.state.switching"
          @click="
            send({ type: 'quality', entryId, quality });
            emit('close');
          "
        >
          {{ label }}
          <small>{{ m.state.quality === quality ? t.defaultQuality : "" }}</small>
          <IconLucideCheck v-if="m.state.requestedQuality === quality" />
        </button>
      </template>
      <template v-else-if="panel === 'sleep'">
        <div v-if="sleep" class="line">
          {{ autoClose.remaining }}
          <b>{{ countdown }}</b>
        </div>
        <div class="flex justify-between my-2">
          <SButton
            v-for="n in [15, 30, 45, 60, 90]"
            :key="n"
            round
            type="cover"
            :variant="n === minutes ? 'secondary' : 'ghost'"
            @click="minutes = n"
          >
            {{ n }}
          </SButton>
        </div>
        <label class="line">
          {{ autoClose.duration }}
          <input
            v-model.number="minutes"
            type="number"
            inputmode="numeric"
            min="1"
            max="1440"
            :aria-label="autoClose.duration"
          />
          {{ autoClose.minute.replace("{n}", "") }}
        </label>
        <label class="line">
          {{ autoClose.waitSongEnd }}
          <input v-model="waitEnd" type="checkbox" />
        </label>
        <div class="flex gap-2 mt-3 justify-end">
          <SButton v-if="sleep" round type="cover" variant="ghost" @click="setTimer(0)">
            {{ autoClose.stop }}
          </SButton>
          <SButton
            round
            type="cover"
            variant="secondary"
            :disabled="!Number.isInteger(minutes) || minutes < 1 || minutes > 1440"
            @click="setTimer(minutes)"
          >
            {{ sleep ? autoClose.update : autoClose.start }}
          </SButton>
        </div>
      </template>
      <template v-else>
        <label class="line">
          {{ equalizer.title }}
          <input v-model="effect.enabled" type="checkbox" @change="apply()" />
        </label>
        <template v-if="effect.enabled">
          <div class="line">
            <select
              :value="preset"
              :aria-label="equalizer.preset.label"
              @change="
                apply({
                  bands: [
                    ...EQ_PRESETS[
                      ($event.target as HTMLSelectElement).value as keyof typeof EQ_PRESETS
                    ],
                  ],
                })
              "
            >
              <option
                v-for="key in EQ_PRESET_ORDER"
                :key="key"
                :value="key"
                :disabled="key === 'custom'"
              >
                {{ equalizer.preset[key] }}
              </option>
            </select>
            <button @click="apply({ bands: [...EQ_PRESETS.flat], preamp: 0 })">
              {{ common.reset }}
            </button>
          </div>
          <div class="bands">
            <label v-for="(freq, i) in FREQ_LABELS" :key="freq">
              <span>{{ effect.bands[i] }}</span>
              <div class="band">
                <SSlider
                  :model-value="effect.bands[i]"
                  :min="BAND_MIN"
                  :max="BAND_MAX"
                  :step="1"
                  :show-popover="false"
                  vertical
                  center-fill
                  cover
                  always-show-thumb
                  :thumb-size="16"
                  :track-height="5"
                  aria-hidden="true"
                />
                <input
                  v-model.number="effect.bands[i]"
                  type="range"
                  :aria-label="freq + ' Hz'"
                  :min="BAND_MIN"
                  :max="BAND_MAX"
                  step="1"
                  @change="apply()"
                />
              </div>
              <span>{{ freq }}</span>
            </label>
          </div>
          <label class="line">
            {{ equalizer.preamp }}
            <input
              v-model.number="effect.preamp"
              type="range"
              :min="PREAMP_MIN"
              :max="PREAMP_MAX"
              step="0.5"
              @change="apply()"
            />
            <small>{{ effect.preamp }} dB</small>
          </label>
        </template>
        <label class="line">
          {{ settings.loudnessNormalization.label }}
          <input v-model="effect.normalization" type="checkbox" @change="apply()" />
        </label>
        <label class="line">
          {{ speed.pitchSync }}
          <input v-model="effect.pitchSync" type="checkbox" @change="apply()" />
        </label>
        <label v-if="effect.pitchSync" class="line">
          {{ speed.pitch }}
          <input
            v-model.number="effect.pitch"
            type="range"
            min="-12"
            max="12"
            step="1"
            @change="apply()"
          />
          <small>{{ speed.semitone.replace("{n}", String(effect.pitch)) }}</small>
        </label>
      </template>
    </section>
  </div>
</template>
<style scoped>
.tools {
  z-index: 4;
}
.tools .sheet {
  --s-primary: var(--s-cover);
  --s-on-primary: 32 32 36;
  --s-surface-bright: 72 72 78;
  --s-surface-panel: 48 48 52;
  --s-outline-variant: 145 145 154;
  color-scheme: dark;
  --s-on-surface: 255 255 255;
  --s-on-surface-variant: 213 213 220;
  max-height: calc(88dvh - var(--top));
  padding-inline: max(20px, env(safe-area-inset-left)) max(20px, env(safe-area-inset-right));
  overscroll-behavior: contain;
}
.loop {
  --s-surface-panel: 24 24 28;
}
.loop :deep(.timeline) {
  width: 100%;
  margin: 0 0 12px;
}
.loop :deep([role="group"]) {
  display: grid;
  grid-template-columns: 1.5fr 1fr 1fr 1fr;
}
.loop :deep(.s-button) {
  min-width: 0;
  min-height: 44px;
  padding-inline: 2px;
}
.loop :deep([role="switch"]) {
  min-width: 40px;
  min-height: 22px;
  justify-content: flex-start;
}
.copying {
  display: flex;
  flex-direction: column;
}
@media (orientation: landscape) and (max-height: 420px) {
  .tools .copying {
    max-height: calc(100dvh - var(--top) - 6px);
  }
  .copying .heading {
    margin-bottom: 0;
    padding-block: 4px;
  }
}
.copying .heading {
  flex: none;
}
.heading {
  position: sticky;
  top: -22px;
  padding: 12px 0;
  background: var(--surface);
  margin-top: -12px;
  z-index: 2;
  gap: 10px;
}
.heading h2 {
  flex: 1;
  font-size: clamp(17px, 5.5vw, 22px);
  font-weight: 600;
}
.sheet > button {
  gap: 12px;
}
.sheet > button small {
  margin-left: auto;
}
.sheet > button svg:last-child:not(:first-child) {
  width: 17px;
}
small,
.sheet > p {
  color: #fff9;
  font-size: 14px;
}
.line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 48px;
}
.line select,
.line input[type="number"] {
  padding: 0 16px;
  border-radius: 24px;
  background: var(--soft);
}
.line input[type="number"] {
  height: 44px;
  max-width: 7em;
  text-align: center;
  margin-left: auto;
}
input[type="checkbox"] {
  width: 40px;
  height: 22px;
  border-radius: 20px;
  background: #ffffff30;
  position: relative;
  transition: background 300ms;
}
input[type="checkbox"]::after {
  content: "";
  position: absolute;
  left: 3px;
  top: 3px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: #fff;
  transition: transform 300ms;
}
input[type="checkbox"]:checked {
  background: rgb(var(--s-cover) / 0.7);
}
input[type="checkbox"]:checked::after {
  transform: translateX(18px);
  background: var(--surface);
}
@media (prefers-reduced-motion: reduce) {
  input[type="checkbox"],
  input[type="checkbox"]::after {
    transition: none;
  }
}
input[type="range"] {
  appearance: auto;
  accent-color: white;
  min-width: 0;
  flex: 1;
  touch-action: none;
}
.bands {
  display: grid;
  grid-template-columns: repeat(10, minmax(0, 1fr));
  gap: 2px;
  margin: 16px 0;
}
.bands label {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  font-size: 11px;
  color: #fffc;
  font-variant-numeric: tabular-nums;
}
.band {
  width: 100%;
  height: 144px;
  position: relative;
  display: grid;
  justify-items: center;
  grid-template-rows: minmax(0, 1fr);
}
.bands input {
  position: absolute;
  opacity: 0;
  top: 50%;
  left: 50%;
  width: 160px;
  height: 28px;
  transform: translate(-50%, -50%) rotate(-90deg);
  margin: 0;
  cursor: pointer;
}
</style>
