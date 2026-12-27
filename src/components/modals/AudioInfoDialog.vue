<script setup lang="ts">
import { formatSampleRate, formatBitDepth, formatBitRate, formatChannels } from "@/utils/audioInfo";
import type { AudioStreamInfo } from "@shared/types/player";
import { useMediaStore } from "@/stores/media";
import { useStatusStore } from "@/stores/status";
import { useSettingsStore } from "@/stores/settings";

const { t } = useI18n();
const media = useMediaStore();
const status = useStatusStore();
const settings = useSettingsStore();

/** 从原生音频引擎读取的真实流与硬件参数 */
const streamInfo = ref<AudioStreamInfo | null>(null);

/** 获取底层真实流信息 */
const fetchStreamInfo = async () => {
  try {
    const res = await window.api.player.getStreamInfo();
    if (res?.success && res.data) {
      streamInfo.value = res.data;
    }
  } catch {
    streamInfo.value = null;
  }
};

// 弹窗打开或播放状态变化时刷新真实底层数据
watch(
  () => [status.audioInfoOpen, status.state, media.track?.id],
  ([open]) => {
    if (open) {
      void fetchStreamInfo();
    }
  },
  { immediate: true },
);

/** 音频元数据规格 */
const quality = computed(() => media.detail?.quality ?? media.track?.quality);

/** 编码格式 */
const codecText = computed(() => quality.value?.codec?.toUpperCase() || "--");

/** 核心参数小卡片数据 */
const coreCards = computed(() => {
  const currentQuality = quality.value;
  const currentStream = streamInfo.value;

  const outputSampleRate = currentStream?.outputSampleRate || currentQuality?.sampleRate;
  const outputBitDepth =
    currentStream?.outputBits ||
    (currentQuality?.bitsPerSample && currentQuality.bitsPerSample > 0
      ? currentQuality.bitsPerSample
      : 0);
  const outputChannels = currentStream?.outputChannels || currentQuality?.channels;

  return [
    { label: t("quality.sampleRate"), value: formatSampleRate(outputSampleRate) },
    { label: t("quality.bitDepth"), value: formatBitDepth(outputBitDepth) },
    { label: t("quality.bitRate"), value: formatBitRate(currentQuality?.bitRate) },
    {
      label: t("quality.channels"),
      value: formatChannels(outputChannels, {
        mono: t("quality.mono"),
        stereo: t("quality.stereo"),
        multiChannel: t("quality.multiChannel"),
      }),
    },
  ];
});

/** 当前生效的物理输出设备名称 */
const currentDeviceName = computed(() => {
  if (streamInfo.value?.deviceName) {
    return streamInfo.value.deviceName;
  }
  const selectedDeviceId = settings.player.outputDevice;
  if (!selectedDeviceId) {
    const defaultDevice = status.outputDevices.find((device) => device.isDefault);
    return defaultDevice?.name
      ? `${t("settings.outputDevice.default")} (${defaultDevice.name})`
      : t("settings.outputDevice.default");
  }
  const matchedDevice = status.outputDevices.find((device) => device.id === selectedDeviceId);
  return matchedDevice?.name || t("settings.outputDevice.default");
});

/** 当前音频输出模式 */
const isExclusive = computed(() => {
  if (streamInfo.value != null) {
    return streamInfo.value.isExclusive;
  }
  return settings.system.player.audioOutputMode === "exclusive";
});
const outputModeText = computed(() => {
  return isExclusive.value
    ? t("settings.audioOutputMode.exclusive")
    : t("settings.audioOutputMode.shared");
});

/** 重采样状态 */
const isResampling = computed(() => {
  if (streamInfo.value != null) {
    return streamInfo.value.isResampling;
  }
  return !isExclusive.value;
});
const resamplingStatusText = computed(() => {
  return isResampling.value ? t("common.enabled") : t("common.disabled");
});

/** 均衡器状态 */
const isEqualizerEnabled = computed(() => {
  if (streamInfo.value != null) {
    return streamInfo.value.isEqualizerActive;
  }
  return settings.system.player.equalizer?.enabled ?? false;
});
const equalizerStatusText = computed(() => {
  return isEqualizerEnabled.value ? t("common.enabled") : t("common.disabled");
});

/** 变速变调状态 */
const isTempoActive = computed(() => {
  if (streamInfo.value != null) {
    return streamInfo.value.isTempoActive;
  }
  return (status.speed ?? 1.0) !== 1.0;
});
const tempoPitchStatusText = computed(() => {
  if (streamInfo.value != null) {
    return streamInfo.value.isTempoActive ? `${streamInfo.value.speed}x` : t("common.disabled");
  }
  return isTempoActive.value ? `${status.speed}x` : t("common.disabled");
});

/** 音量均衡状态 */
const isNormalizationEnabled = computed(() => {
  if (streamInfo.value != null) {
    return streamInfo.value.isNormalizationActive;
  }
  return settings.system.player.loudnessNormalization ?? false;
});
const loudnessNormalizationText = computed(() => {
  return isNormalizationEnabled.value ? t("common.enabled") : t("common.disabled");
});

/** 输出限幅器状态 */
const isLimiterActive = computed(() => {
  if (streamInfo.value != null) {
    return streamInfo.value.isLimiterActive;
  }
  return isEqualizerEnabled.value || isTempoActive.value || isNormalizationEnabled.value;
});
const limiterStatusText = computed(() => {
  return isLimiterActive.value ? t("common.enabled") : t("common.disabled");
});

/** 分类参数列表 */
const sections = computed(() => [
  {
    title: t("quality.outputSection"),
    items: [
      { label: t("quality.codec"), value: codecText.value },
      { label: t("quality.outputMode"), value: outputModeText.value },
      { label: t("quality.resampling"), value: resamplingStatusText.value },
      { label: t("settings.outputDevice.label"), value: currentDeviceName.value, colSpan: true },
    ],
  },
  {
    title: t("quality.dspSection"),
    items: [
      { label: t("equalizer.title"), value: equalizerStatusText.value },
      { label: t("quality.tempoPitch"), value: tempoPitchStatusText.value },
      { label: t("settings.loudnessNormalization.label"), value: loudnessNormalizationText.value },
      { label: t("quality.limiter"), value: limiterStatusText.value },
    ],
  },
]);
</script>

<template>
  <SDialog
    v-model:open="status.audioInfoOpen"
    :title="t('quality.outputInfo')"
    width="460px"
    destroy-on-close
  >
    <AudioInfoPanel :core-cards="coreCards" :sections="sections" />

    <template #footer="{ close }">
      <SButton variant="secondary" @click="close">{{ t("common.close") }}</SButton>
    </template>
  </SDialog>
</template>
