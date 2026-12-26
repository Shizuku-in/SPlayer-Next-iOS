import type { LyricLine } from "lyric-kit";
import { computed, ref } from "vue";

type CopyFilter = "translation" | "romaji" | "emptyLine" | "songName" | "artist";

/**
 * 两端共用歌词勾选、音译回退和文本格式，按原曲顺序复制主声部
 * @param lines - 当前歌曲的时间轴
 * @param track - 用于署名的曲目信息
 * @param plain - 无时间轴时的纯文本
 */
export function useLyricSelection(
  lines: () => LyricLine[],
  track: () => { title: string; artist?: string } | undefined,
  plain?: () => string,
) {
  const selectedFilters = ref<CopyFilter[]>(["translation", "romaji", "songName", "artist"]);
  const selectedLines = ref<number[]>([]);
  const displayLyrics = computed(() => {
    const main = lines().filter((line) => !line.isBG);
    if (!main.length && plain) {
      return plain()
        .split(/\r?\n/)
        .filter((text) => text.trim())
        .map((text, index) => ({
          index,
          text,
          translation: "",
          romaji: "",
          language: undefined,
          duet: false,
        }));
    }
    return main.map((line, index) => ({
      index,
      language: line.language,
      text: line.words.map((word) => word.word).join(""),
      translation: line.translatedLyric,
      romaji: line.romanLyric || line.words.map((word) => word.romanWord ?? "").join(""),
      duet: line.isDuet,
    }));
  });
  const showTranslation = computed(() => selectedFilters.value.includes("translation"));
  const showRomaji = computed(() => selectedFilters.value.includes("romaji"));
  const suffix = computed(() => {
    const song = track();
    const title = selectedFilters.value.includes("songName") && song?.title;
    const artist = selectedFilters.value.includes("artist") && song?.artist;
    if (title && artist) return `——《${title}》 - ${artist}`;
    if (title) return `——《${title}》`;
    return artist ? `—— ${artist}` : "";
  });
  const pickedSet = computed(() => new Set(selectedLines.value));
  const isAllSelected = computed(
    () =>
      displayLyrics.value.length > 0 && selectedLines.value.length === displayLyrics.value.length,
  );

  /** 勾选或取消单行，保持选中索引唯一 */
  function toggleLine(index: number, checked: boolean) {
    if (!checked) selectedLines.value = selectedLines.value.filter((item) => item !== index);
    else if (!pickedSet.value.has(index)) selectedLines.value.push(index);
  }

  /** 全选或清空当前歌词 */
  function selectAll(checked: boolean) {
    selectedLines.value = checked ? displayLyrics.value.map((line) => line.index) : [];
  }

  /** 在当前可见主声部内反选 */
  function invertSelection() {
    const picked = pickedSet.value;
    selectedLines.value = displayLyrics.value
      .map((line) => line.index)
      .filter((index) => !picked.has(index));
  }

  /** 仅在有选中的正文时附加歌名和歌手 */
  function formatSelection() {
    const separator = selectedFilters.value.includes("emptyLine") ? "\n\n" : "\n";
    const content = displayLyrics.value
      .filter((line) => pickedSet.value.has(line.index))
      .map((line) =>
        [line.text, showTranslation.value && line.translation, showRomaji.value && line.romaji]
          .filter(Boolean)
          .join("\n"),
      )
      .filter(Boolean)
      .join(separator);
    return content && suffix.value ? content + separator + suffix.value : content;
  }

  return {
    displayLyrics,
    selectedFilters,
    selectedLines,
    showTranslation,
    showRomaji,
    suffix,
    pickedSet,
    isAllSelected,
    toggleLine,
    selectAll,
    invertSelection,
    formatSelection,
  };
}
