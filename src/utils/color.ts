import { useSettingsStore } from "@/stores/settings";
import { useThemeStore } from "@/stores/theme";

import { extractColorFromImageElement } from "./palette";
export {
  DEFAULT_PRIMARY,
  SOLID_PALETTE_LIGHT,
  SOLID_PALETTE_DARK,
  hexToRgb,
  generatePalette,
  applyThemeToDOM,
} from "./palette";

/** 封面取色竞态 token */
let coverColorToken = 0;
/**
 * 从 HTMLImageElement 提取主色并应用
 * 缩放到 50×50 降低计算量，经 QuantizerCelebi 量化 + Score 评分
 * @param img 封面图片元素，无封面传 null
 */
export const extractColorFromImage = (img: HTMLImageElement | null): void => {
  const themeStore = useThemeStore();
  if (!img || !useSettingsStore().player.followCoverColor) {
    themeStore.coverColor = null;
    return;
  }
  themeStore.coverColor = extractColorFromImageElement(img);
};

/**
 * 从图片 URL 提取主色并应用（不依赖 DOM 渲染）
 * 适用于启动时组件还未挂载的场景
 * http(s) URL 走主进程取字节构造 blob URL，避免跨域 canvas tainted
 * @param url 封面图片 URL，传 null 清除颜色
 */
export const extractColorFromUrl = (url: string | null): void => {
  const themeStore = useThemeStore();
  const token = ++coverColorToken;
  if (!url || !useSettingsStore().player.followCoverColor) {
    themeStore.coverColor = null;
    return;
  }
  if (/^https?:\/\//i.test(url)) {
    void loadColorFromRemote(url, token);
    return;
  }
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.onload = () => {
    if (token !== coverColorToken || !useSettingsStore().player.followCoverColor) return;
    themeStore.coverColor = extractColorFromImageElement(img);
  };
  img.onerror = () => {
    if (token !== coverColorToken) return;
    themeStore.coverColor = null;
  };
  img.src = url;
};

/** 跨域封面：主进程拉字节 → blob URL → 同源 canvas 取色 */
const loadColorFromRemote = async (url: string, token: number): Promise<void> => {
  const settings = useSettingsStore();
  const themeStore = useThemeStore();
  try {
    const result = await window.api.system.fetchRemoteBytes(url);
    if (token !== coverColorToken || !settings.player.followCoverColor) return;
    if (!result.success || !result.data) {
      themeStore.coverColor = null;
      return;
    }
    const blob = new Blob([new Uint8Array(result.data)]);
    const blobUrl = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      if (token !== coverColorToken || !settings.player.followCoverColor) {
        URL.revokeObjectURL(blobUrl);
        return;
      }
      themeStore.coverColor = extractColorFromImageElement(img);
      URL.revokeObjectURL(blobUrl);
    };
    img.onerror = () => {
      if (token !== coverColorToken) {
        URL.revokeObjectURL(blobUrl);
        return;
      }
      themeStore.coverColor = null;
      URL.revokeObjectURL(blobUrl);
    };
    img.src = blobUrl;
  } catch {
    if (token !== coverColorToken) return;
    themeStore.coverColor = null;
  }
};

/**
 * 从图片 URL 提取主色
 * @returns 主色 HEX 或 null（图片加载失败 / 单调 / 低彩度）
 */
export const extractColorFromImageUrl = (url: string): Promise<string | null> => {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(extractColorFromImageElement(img));
    img.onerror = () => resolve(null);
    img.src = url;
  });
};
