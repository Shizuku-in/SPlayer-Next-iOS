/**
 * 格式化采样率显示文本
 * @param sampleRateHz - 采样率（Hz）
 * @returns 格式化后的采样率文本
 */
export const formatSampleRate = (sampleRateHz?: number): string => {
  if (!sampleRateHz) {
    return "--";
  }
  return `${(sampleRateHz / 1000).toFixed(1)} kHz`;
};

/**
 * 格式化位深显示文本
 * @param bits - 位深
 * @returns 格式化后的位深文本
 */
export const formatBitDepth = (bits?: number): string => {
  if (!bits || bits <= 0) {
    return "--";
  }
  return `${bits} bit`;
};

/**
 * 格式化比特率显示文本
 * @param rawBitRate - 原始比特率数值
 * @returns 格式化后的比特率文本
 */
export const formatBitRate = (rawBitRate?: number): string => {
  if (!rawBitRate) {
    return "--";
  }
  const bitRateKbps = rawBitRate > 10000 ? Math.round(rawBitRate / 1000) : Math.round(rawBitRate);
  return `${bitRateKbps} kbps`;
};

/**
 * 格式化声道数显示文本
 * @param channelCount - 声道数量
 * @param labels - 本地化声道名称
 * @returns 格式化后的声道文本
 */
export const formatChannels = (
  channelCount: number | undefined,
  labels: { mono: string; stereo: string; multiChannel: string },
): string => {
  if (!channelCount) {
    return "--";
  }
  if (channelCount === 1) {
    return `${labels.mono} · 1`;
  }
  if (channelCount === 2) {
    return `${labels.stereo} · 2`;
  }
  return `${labels.multiChannel} · ${channelCount}`;
};
