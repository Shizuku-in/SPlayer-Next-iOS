import { copyFile } from "node:fs/promises";
import path from "node:path";
import { build, createServer, normalizePath, type InlineConfig } from "vite";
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
const config: InlineConfig = {
  configFile: false,
  publicDir: false,
  plugins: [
    vue(),
    UnoCSS({
      /** 仅真实鼠标或触控板悬停时应用桌面组件的悬停样式 */
      postprocess(util) {
        if (util.selector.includes(":hover"))
          util.selector = ":where(html[data-input=mouse]) " + util.selector;
      },
    }),
    AutoImport({ imports: ["vue", "@vueuse/core"], dts: false }),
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
  resolve: {
    alias: {
      "/fonts": path.join(root, "public/fonts"),
      "@windows": path.join(root, "windows"),
      "@shared": path.join(root, "shared"),
      "@": path.join(root, "src"),
    },
  },
};

if (process.argv.includes("--dev")) {
  const server = await createServer({
    ...config,
    optimizeDeps: { entries: ["ios/preview/player.html"] },
    server: {
      host: "127.0.0.1",
      port: 5175,
      strictPort: true,
      watch: {
        ignored: [
          "**/target/**",
          "**/docs/.vitepress/dist/**",
          "**/ios/dist/**",
          "**/ios/build/**",
        ],
      },
    },
    plugins: [
      {
        name: "ios-preview",
        enforce: "pre",
        /** 仅在预览环境替换播放器依赖的原生宿主和在线音源 */
        resolveId(id, importer) {
          if (
            importer?.startsWith(normalizePath(path.join(root, "ios/runtime")) + "/") &&
            (id === "./host" ||
              id === "./sources" ||
              id === "./ttml" ||
              id === "./catalog" ||
              id === "./community" ||
              id === "./cloud" ||
              id === "./personal")
          )
            return normalizePath(path.join(root, "ios/preview/fixtures.ts"));
          return null;
        },
        /** 首页直接进入移动端预览 */
        configureServer(server) {
          server.middlewares.use((req, _res, next) => {
            if (req.url === "/") req.url = "/ios/preview/index.html";
            next();
          });
        },
      },
      ...config.plugins!,
    ],
  });
  await server.listen();
  server.printUrls();
} else {
  await build({
    ...config,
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
}
