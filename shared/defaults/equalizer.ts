import type { EqualizerPreset } from "../types/settings";

export const EQ_PRESETS: Record<Exclude<EqualizerPreset, "custom">, number[]> = {
  flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  pop: [-1, 2, 4, 5, 3, 1, -1, -1, 0, 1],
  rock: [4, 3, -2, -3, -1, 2, 4, 5, 5, 5],
  classical: [4, 3, 2, 1, -1, -1, 0, 2, 3, 4],
  electronic: [4, 3, 1, -2, -2, 1, 2, 3, 4, 5],
  bass: [6, 5, 4, 2, 0, -1, -2, -3, -3, -3],
  vocal: [-2, -1, -1, 1, 3, 3, 2, 1, 0, -1],
  dance: [4, 5, 3, 0, 1, 3, 4, 4, 3, 0],
  soft: [3, 1, 0, 2, 3, 2, 1, 2, 3, 4],
};

export const EQ_PRESET_ORDER: EqualizerPreset[] = [
  "flat",
  "pop",
  "rock",
  "classical",
  "electronic",
  "bass",
  "vocal",
  "dance",
  "soft",
  "custom",
];

/** 从实际频段反查桌面预设，保留未匹配的自定义值 */
export const matchPreset = (bands: number[]): EqualizerPreset => {
  for (const [name, preset] of Object.entries(EQ_PRESETS)) {
    if (preset.length === bands.length && preset.every((v, i) => Math.abs(v - bands[i]) < 0.01)) {
      return name as EqualizerPreset;
    }
  }
  return "custom";
};

const FREQUENCIES = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
export const FREQ_LABELS = FREQUENCIES.map((f) => (f >= 1000 ? `${f / 1000}k` : `${f}`));

export const BAND_MIN = -15;
export const BAND_MAX = 15;
export const PREAMP_MIN = -12;
export const PREAMP_MAX = 12;
