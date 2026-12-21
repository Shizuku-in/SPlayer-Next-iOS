import { mount } from "@vue/test-utils";
import { parseLyric } from "lyric-kit";
import { describe, expect, it } from "vitest";
import PlayerBarLyric from "./PlayerBarLyric.vue";

describe("播放栏同步歌词", () => {
  it("背景声部沿用主行，切换显示模式和暂停时恢复各自内容", async () => {
    const { lines } = parseLyric("[00:01.00]主唱\n[00:02.00]和声\n[00:04.00]下一句");
    lines[0].translatedLyric = "翻译";
    lines[1].isBG = true;
    const wrapper = mount(PlayerBarLyric, {
      props: { lines, index: 1, active: true },
      slots: { default: "<span>歌手</span>" },
    });
    try {
      expect(wrapper.text()).toBe("主唱（翻译）");
      await wrapper.setProps({ mode: "lyric" });
      expect(wrapper.text()).toBe("主唱");
      await wrapper.setProps({ index: 2 });
      expect(wrapper.text()).toBe("下一句");
      await wrapper.setProps({ index: -1 });
      expect(wrapper.text()).toBe("歌手");
    } finally {
      wrapper.unmount();
    }
  });
});
