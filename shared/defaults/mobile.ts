/** iOS 核心和设置表单共用可选值，首项为新安装及升级时的默认值 */
export const mobileSettings = {
  themeMode: ["system", "light", "dark"],
  playerBgType: ["blur", "solid", "animation"],
  playerBgRenderer: ["mesh", "isolation", "titanium"],
  playerBgFps: [30, 15, 24, 60],
  playerBgFlowSpeed: [4, 1, 2, 3, 5, 6, 8],
  playerBgRenderScale: [0.5, 0.25, 0.75, 1],
  playerBgFreezeOnPause: [true, false],
  playerBgBeat: [false, true],
  enableSpectrum: [false, true],
  reverseSpectrum: [false, true],
  spectrumBarWidth: [4, 1, 2, 3, 5, 6, 8],
  showLyricInBar: [true, false],
  lyricSize: [100, 85, 115, 130],
  lyricEngine: ["physics", "amll"],
  enableOnlineTTMLLyric: [false, true],
  showTranslation: [true, false],
  showRomanization: [true, false],
  showWordRomanization: [true, false],
  showRuby: [true, false],
  enableBlur: [false, true],
  hidePassedLines: [false, true],
  lyricAlignment: ["auto", "left", "center", "right"],
  barLyricMode: ["translation", "lyric", "word"],
  preloadNextTrack: [false, true],
  allowTrialPlay: [false, true],
  skipUnavailable: [true, false],
  haptics: [true, false],
  downloadQuality: ["network", "sq", "hq", "lossless", "hi-res"],
  wifiOnly: [false, true],
  cacheLimit: [256, 64, 512, 1024],
} as const;
export type MobilePreferences = {
  -readonly [K in keyof typeof mobileSettings]: (typeof mobileSettings)[K][number];
};

/** 旧版偏好缺项时补默认值，未知字段不进入状态包 */
export function preferences(input: Partial<MobilePreferences>): MobilePreferences {
  return Object.fromEntries(
    Object.entries(mobileSettings).map(([key, values]) => {
      const value = input[key as keyof MobilePreferences];
      return [key, values.find((v) => v === value) ?? values[0]];
    }),
  ) as MobilePreferences;
}
