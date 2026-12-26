import {
  applyLyricLanguages,
  applyTimestampOffset,
  clampLastLineEnd,
  compareLyrics,
  detectFormat,
  hasWordTiming,
  normalizeLyricLines,
  pairTranslation,
  parseLyric,
  type LyricLine,
} from "lyric-kit";
import type { MobileLyric } from "@shared/types/mobile";

/** 解析主歌词及独立的翻译、音译，空时间轴留给下一种来源 */
function read(content: string, extra?: MobileLyric) {
  try {
    const format = detectFormat(content);
    const { lines } = parseLyric(
      { content, format, translation: extra?.translation, romaji: extra?.romaji },
      { detectBackground: true, preferredLang: "zh-CN", cleanKangxi: true },
    );
    if (lines.some((line) => line.words.some((w) => w.word.trim())))
      return { text: content, format, lines };
  } catch {
    // 本地文件和远端内容都可能格式损坏
  }
  return null;
}

/** 仅在逐字版缺少整轨翻译或音译时按时间补入原曲内容 */
function supplement(lines: LyricLine[], base: LyricLine[]) {
  for (const field of ["translatedLyric", "romanLyric"] as const) {
    if (lines.some((line) => line[field])) continue;
    const extra = base
      .filter((line) => line[field])
      .map((line) => ({
        ...line,
        words: [{ word: line[field], startTime: line.startTime, endTime: line.endTime }],
      }));
    if (extra.length) pairTranslation(lines, extra, field);
  }
}

/** 播放栏、播放页和匹配预览共用时间轴，自动替换沿用桌面的版本和偏移限制 */
export function parseMobileLyric(input?: MobileLyric, duration?: number) {
  const original = input?.text ?? "";
  let active =
    (original && read(original, input)) || (input?.fallback && read(input.fallback, input)) || null;
  const candidate = input?.ttml && read(input.ttml);
  if (candidate && candidate.format === "ttml") {
    if (!active && !original.trim()) active = candidate;
    else if (active) {
      const match = compareLyrics(active.lines, candidate.lines);
      // 少量重复短句即使时间完全一致，也不能代表整首曲目
      if (
        Math.min(match.baselineCoverage, match.candidateCoverage) >= 0.5 &&
        (match.verdict === "same" ||
          (match.verdict === "shifted" && Math.abs(match.offsetMs) <= 10000))
      ) {
        if (match.verdict === "shifted") applyTimestampOffset(candidate.lines, -match.offsetMs);
        supplement(candidate.lines, active.lines);
        active = candidate;
      }
    }
  }
  if (!active) {
    const plain = [original, input?.fallback].find(
      (value) => value?.trim() && !/^\s*</.test(value),
    );
    return { text: plain ?? "", parsed: null };
  }
  const { text, format, lines } = active;
  normalizeLyricLines(lines);
  applyLyricLanguages(lines);
  return {
    text,
    parsed: { lines: clampLastLineEnd(lines, duration), format, wordTimed: hasWordTiming(lines) },
  };
}
