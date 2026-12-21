import { copyFile } from "node:fs/promises";
import path from "node:path";
import { build } from "vite";
import vue from "@vitejs/plugin-vue";
import UnoCSS from "unocss/vite";
import AutoImport from "unplugin-auto-import/vite";
import Components from "unplugin-vue-components/vite";
import IconsResolver from "unplugin-icons/resolver";
import Icons from "unplugin-icons/vite";
import { FileSystemIconLoader } from "unplugin-icons/loaders";

/** 独立构建 WKWebView 资源，使用普通脚本以便从 App 包的 file URL 加载 */
const root = path.resolve(import.meta.dirname, "../..");
const outDir = path.join(root, "ios/dist/web");
await build({
  configFile: false,
  publicDir: false,
  plugins: [
    vue(),
    UnoCSS(),
    AutoImport({ imports: ["vue"], dts: false }),
    Components({
      dirs: ["src/components/ui"],
      dts: false,
      resolvers: [IconsResolver({ prefix: "icon", customCollections: ["sp"] })],
    }),
    Icons({
      compiler: "vue3",
      scale: 1,
      customCollections: { sp: FileSystemIconLoader("./src/assets/icons") },
    }),
  ],
  resolve: { alias: { "@shared": path.join(root, "shared"), "@": path.join(root, "src") } },
  define: { "process.env.NODE_ENV": '"production"' },
  build: {
    target: "safari16",
    outDir,
    cssTarget: "safari16",
    lib: {
      entry: "src/mobile/main.ts",
      name: "SPlayer",
      formats: ["iife"],
      fileName: () => "app.js",
      cssFileName: "app",
    },
  },
});
await copyFile("src/mobile/index.html", path.join(outDir, "index.html"));
