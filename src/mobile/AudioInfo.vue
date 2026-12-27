<script setup lang="ts">
import AudioInfoPanel from "@/components/modals/AudioInfoPanel.vue";
import { formatBitDepth, formatBitRate, formatSampleRate, formatChannels } from "@/utils/audioInfo";
import { common, equalizer, mobile, quality, settings } from "@/i18n/locales/zh-CN.json";
import { useMobile } from "./store";

const m = useMobile();
const audio = computed(() => m.state?.audio);

/** 缺失的状态不能按关闭处理 */
function status(active?: boolean) {
  return active === undefined ? "--" : active ? common.enabled : common.disabled;
}

const coreCards = computed(() => [
  { label: quality.sampleRate, value: formatSampleRate(audio.value?.outputSampleRate) },
  { label: quality.bitDepth, value: formatBitDepth(audio.value?.outputBits) },
  { label: quality.bitRate, value: formatBitRate(audio.value?.bitRate) },
  { label: quality.channels, value: formatChannels(audio.value?.outputChannels, quality) },
]);
const sections = computed(() => {
  const info = audio.value;
  return [
    {
      title: mobile.visuals.source,
      items: [
        { label: quality.codec, value: info?.codec.toUpperCase() || "--" },
        { label: quality.sampleRate, value: formatSampleRate(info?.sourceSampleRate) },
        { label: quality.bitDepth, value: formatBitDepth(info?.sourceBits) },
        { label: quality.channels, value: formatChannels(info?.sourceChannels, quality) },
      ],
    },
    {
      title: quality.outputSection,
      items: [
        { label: quality.outputMode, value: info ? settings.audioOutputMode.shared : "--" },
        { label: quality.resampling, value: status(info?.isResampling) },
        { label: settings.outputDevice.label, value: info?.deviceName || "--", colSpan: true },
      ],
    },
    {
      title: quality.dspSection,
      items: [
        { label: equalizer.title, value: status(info?.isEqualizerActive) },
        {
          label: quality.tempoPitch,
          value: info?.isTempoActive ? info.speed + "x" : status(info?.isTempoActive),
        },
        { label: settings.loudnessNormalization.label, value: status(info?.isNormalizationActive) },
        { label: quality.limiter, value: status(info?.isLimiterActive) },
      ],
    },
  ];
});
</script>

<template>
  <AudioInfoPanel class="audio-info" :core-cards="coreCards" :sections="sections" />
</template>

<style scoped>
.audio-info :deep(h4) {
  margin: 0;
}
@media (max-width: 459px) {
  .audio-info :deep(.grid-cols-4) {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
.audio-info :deep(.grid-cols-2 > div) {
  flex-wrap: wrap;
  row-gap: 2px;
}
.audio-info :deep(.grid-cols-2 .truncate) {
  white-space: normal;
  overflow-wrap: anywhere;
}
</style>
