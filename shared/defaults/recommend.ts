import type { PersonalFmMode, PersonalFmSubMode } from "../types/platform/netease";

/** 雷达歌单固定 id（私人 / 会员 / 时光 / 乐迷 / 宝藏 / 新歌 / 神秘） */
export const RADAR_PLAYLIST_IDS = [
  "3136952023",
  "8402996200",
  "5320167908",
  "5327906368",
  "5362359247",
  "5300458264",
  "5341776086",
];

/** 主模式定义 */
interface ModeItem {
  key: PersonalFmMode;
  title: string;
  desc: string;
}

export const MODES: ModeItem[] = [
  {
    key: "DEFAULT",
    title: "默认模式",
    desc: "沿着目前喜好继续聆听",
  },
  {
    key: "FAMILIAR",
    title: "熟悉模式",
    desc: "喜欢过的歌曲与相似推荐",
  },
  {
    key: "EXPLORE",
    title: "探索模式",
    desc: "偏好曲风与潜力好歌",
  },
  {
    key: "SCENE_RCMD",
    title: "场景模式",
    desc: "根据特定场景与氛围推荐",
  },
];

/** 场景子模式分类与标签 */
interface SubModeCategory {
  category: string;
  items: Array<{ key: PersonalFmSubMode; label: string }>;
}

export const SUBMODE_CATEGORIES: SubModeCategory[] = [
  {
    category: "生活场景",
    items: [
      { key: "EXERCISE", label: "运动" },
      { key: "FOCUS", label: "专注" },
      { key: "SLEEP_HELP", label: "助眠" },
      { key: "COMMUTE", label: "出行" },
      { key: "COFFEE_SHOP", label: "咖啡馆" },
      { key: "TAKE_SHOWER", label: "洗澡" },
      { key: "GAMES", label: "游戏" },
    ],
  },
  {
    category: "心情氛围",
    items: [
      { key: "RELAX", label: "放松" },
      { key: "CHEERFUL", label: "欢快" },
      { key: "NIGHT_EMO", label: "伤感" },
      { key: "CURE", label: "治愈" },
      { key: "LYRICAL", label: "抒情" },
      { key: "SWEET", label: "情歌" },
      { key: "INSPIRATIONAL", label: "励志" },
      { key: "RAINY", label: "雨天" },
    ],
  },
  {
    category: "曲风流派",
    items: [
      { key: "GUOFENG", label: "国风" },
      { key: "CHINESE", label: "华语" },
      { key: "ENGLISH", label: "欧美" },
      { key: "YUEYU", label: "粤语" },
      { key: "JAPANESE", label: "日语" },
      { key: "K_POP", label: "K-Pop" },
      { key: "FRANCH", label: "法语" },
      { key: "GLOBAL", label: "全球" },
      { key: "ELECTRONIC", label: "电音" },
      { key: "RAP", label: "说唱" },
      { key: "ROCK", label: "摇滚" },
      { key: "FOLK", label: "民谣" },
      { key: "ACG", label: "二次元" },
      { key: "LIGHT", label: "轻音乐" },
      { key: "JAZZ", label: "爵士" },
      { key: "GUDIAN", label: "古典" },
      { key: "RHYTHM_BLUES", label: "R&B" },
      { key: "BLUE", label: "蓝调" },
      { key: "PUNK", label: "放克" },
      { key: "DANCE", label: "舞蹈" },
      { key: "LATIN", label: "拉丁" },
      { key: "COUNTRY", label: "乡村乐" },
      { key: "MANYAO", label: "慢摇DJ" },
      { key: "JINGDIAN", label: "经典" },
      { key: "ORIGINAL_MUSICIAL", label: "宝藏原创" },
      { key: "MUSICAL", label: "音乐剧" },
      { key: "YINGSHI", label: "影视" },
    ],
  },
];
