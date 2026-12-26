import { describe, expect, it } from "vitest";
import { useLyricSelection } from "@/composables/useLyricSelection";
import { parseMobileLyric } from "./lyric";

const rows = Array.from({ length: 8 }, (_, i) => ({
  time: 2 + i * 4,
  text: "测试段落" + i,
}));
const text = rows
  .map(({ time, text }) => "[00:" + String(time).padStart(2, "0") + ".00]" + text)
  .join("\n");
const payload = {
  text,
  translation: text.replaceAll("测试段落", "翻译"),
  romaji: text.replaceAll("测试段落", "音译"),
};

/** 用两段计时验证逐字偏移和末行时长 */
function ttml(offset = 0) {
  const lines = rows.map(({ time, text }) => {
    const start = time + offset;
    return `<p begin="${start}s" end="${start + 3}s"><span begin="${start}s" end="${start + 1}s">${text.slice(0, 2)}</span><span begin="${start + 1}s" end="${start + 3}s">${text.slice(2)}</span></p>`;
  });
  return (
    '<tt xmlns="http://www.w3.org/ns/ttml"><body><div>' + lines.join("") + "</div></body></tt>"
  );
}

describe("移动端歌词时间轴", () => {
  it("逐字版本按基准纠偏并补齐独立翻译和音译", () => {
    const { parsed } = parseMobileLyric({ ...payload, ttml: ttml(2) }, 32000);
    expect(parsed?.format).toBe("ttml");
    expect(parsed?.wordTimed).toBe(true);
    expect(parsed?.lines[1]).toMatchObject({
      startTime: 6000,
      translatedLyric: "翻译1",
      romanLyric: "音译1",
      words: [
        { startTime: 6000, endTime: 7000 },
        { startTime: 7000, endTime: 9000 },
      ],
    });
    expect(parsed?.lines.at(-1)?.endTime).toBe(32000);
  });

  it("自动匹配拒绝错版、偏移过大和损坏的候选，手动及本地 TTML 不依赖基准", () => {
    for (const candidate of [ttml().replaceAll("段落", "不同内容"), ttml(12), "<tt>"]) {
      expect(parseMobileLyric({ ...payload, ttml: candidate }).text).toBe(text);
    }
    expect(parseMobileLyric({ text: ttml() }).parsed?.wordTimed).toBe(true);
    expect(parseMobileLyric({ text: "", ttml: ttml() }).parsed?.format).toBe("ttml");
  });

  it("异常文件回退，只有纯文本时不伪造时间", () => {
    expect(parseMobileLyric({ text: "<tt><body>", fallback: text }).parsed?.format).toBe("lrc");
    expect(parseMobileLyric({ text: "<tt><body>" })).toEqual({ text: "", parsed: null });
    expect(parseMobileLyric({ text: "无时间标记" })).toEqual({ text: "无时间标记", parsed: null });
  });
});

it("复制只包含选中主声部，按原始顺序附加勾选的副行和署名", () => {
  const lines = parseMobileLyric(payload).parsed!.lines;
  lines[1].isBG = true;
  const selection = useLyricSelection(
    () => lines,
    () => ({ title: "示例", artist: "歌手" }),
  );
  selection.selectedFilters.value = ["translation", "songName", "emptyLine"];
  selection.toggleLine(1, true);
  selection.toggleLine(0, true);
  expect(selection.formatSelection()).toBe("测试段落0\n翻译0\n\n测试段落2\n翻译2\n\n——《示例》");
  selection.selectAll(true);
  selection.invertSelection();
  expect(selection.formatSelection()).toBe("");
});
