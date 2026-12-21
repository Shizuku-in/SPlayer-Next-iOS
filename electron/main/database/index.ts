import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { libraryLog } from "@main/utils/logger";
import { databaseDir } from "@main/utils/paths";
import { store } from "@main/store";
import { initSchema } from "./schema";

/** 数据库文件路径 */
const dbPath = path.join(databaseDir, "library.db");

let db: Database.Database | null = null;

/** 获取数据库实例 */
export const getDb = (): Database.Database => {
  if (!db) throw new Error("Database not initialized");
  return db;
};

/** 数据库是否已打开 */
export const isDbOpen = (): boolean => db !== null;

/** 初始化数据库：打开连接、启用 WAL、建表建索引、执行迁移 */
export const initDatabase = (): void => {
  fs.mkdirSync(databaseDir, { recursive: true });
  db = new Database(dbPath);
  db.pragma("journal_mode = WAL");

  // 按目录边界匹配，避免隐藏 Music 时误伤 Music2。配置保存时会替换数组
  let previous: string[] | undefined;
  let hidden = new Set<string>();
  db.function("folder_visible", (file: string) => {
    const folders = store.store.library.hiddenFolders;
    if (previous !== folders) {
      hidden = new Set(folders);
      previous = folders;
    }
    let dir = path.dirname(file);
    while (!hidden.has(dir)) {
      const parent = path.dirname(dir);
      if (parent === dir) return 1;
      dir = parent;
    }
    return 0;
  });

  initSchema(db);
  libraryLog.info(`数据库已初始化: ${dbPath}`);
};

/** 关闭数据库连接 */
export const closeDatabase = (): void => {
  if (db) {
    db.close();
    db = null;
    libraryLog.info("数据库已关闭");
  }
};

export {
  getAllTracks,
  getLibraryTracks,
  getScannedFolders,
  getTrackCount,
  getFileRecords,
  getCueTrackPathsByDirs,
  upsertTracks,
  deleteTracksByPaths,
  searchTracks,
  quickSearchLibrary,
  deleteTracksByDir,
  getAlbumList,
  getArtistList,
  getAlbumTracks,
  getArtistTracks,
  getTracksByIds,
  getRandomTrack,
  getRandomTracks,
  getLibraryStats,
} from "./queries";
