import { isBuiltin } from "node:module";
import path from "node:path";
import { build, normalizePath, type Plugin } from "vite";

const root = path.resolve(import.meta.dirname, "../..");
const main = path.join(root, "electron/main");
/** 解析平台替代模块 */
const shim = (name: string) => path.join(root, "ios/shims", name + ".ts");
const adapters = new Map([
  ["crypto", shim("crypto")],
  ["zlib", shim("platform")],
  ["util", shim("platform")],
  ["os", shim("platform")],
  ["timers/promises", shim("platform")],
  [normalizePath(path.join(main, "apis/netease/core/webClient")), shim("webClient")],
  ...["device", "checktoken"].map((name): [string, string] => [
    normalizePath(path.join(main, "apis/netease/core", name)),
    shim("platform"),
  ]),
]);

/** 限定核心的运行时依赖，报错时输出从入口到违规模块的引入链 */
const boundary: Plugin = {
  name: "ios-runtime-boundary",
  enforce: "pre",
  /** 先匹配原生替代项，再检查未适配的桌面依赖 */
  resolveId(id, importer) {
    if (importer?.endsWith("/plugins/lx-shim.ts") && id === "node:zlib") return shim("compression");
    if (id === normalizePath(path.join(main, "apis/netease"))) return shim("sessions");
    const key =
      importer && id.startsWith(".")
        ? normalizePath(path.resolve(path.dirname(importer), id)).replace(/\.ts$/, "")
        : id.replace(/^node:/, "");
    const adapter = adapters.get(key);
    if (adapter) return adapter;
    if (
      isBuiltin(id) ||
      /^electron(?:\/|$)/.test(id) ||
      /\.node$|[?&]worker\b|\.worker\./.test(id)
    ) {
      const chain = [id];
      while (importer && !chain.includes(importer)) {
        chain.unshift(importer);
        importer = this.getModuleInfo(importer)?.importers[0];
      }
      this.error("iOS 核心未适配的依赖 " + chain.join(" → "));
    }
    return null;
  },

  /** 阻止拆包与运行时加载外部模块 */
  generateBundle(_, output) {
    for (const chunk of Object.values(output)) {
      if (
        chunk.type !== "chunk" ||
        chunk.imports.length ||
        chunk.dynamicImports.length ||
        /\b(?:require|import|new Worker)\s*\(/.test(chunk.code)
      ) {
        this.error("业务包必须是单个无外部依赖的脚本 " + chunk.fileName);
      }
    }
  },
};

// 只在隔离运行时执行 LX 兼容层，插件脚本不进入业务包
const built = await build({
  configFile: false,
  publicDir: false,
  plugins: [boundary],
  resolve: { alias: { "@main": main } },
  build: {
    target: "es2022",
    write: false,
    lib: { entry: "ios/runtime/plugin.ts", formats: ["iife"], name: "SPlayerPlugin" },
  },
});
const plugin = Array.isArray(built) ? built[0] : built;
if (!("output" in plugin) || plugin.output[0].type !== "chunk") throw new Error("插件兼容层未构建");

await build({
  configFile: false,
  publicDir: false,
  plugins: [boundary],
  define: { __LX_SHIM__: JSON.stringify(plugin.output[0].code), "process.platform": '"ios"' },
  resolve: {
    alias: {
      "@main/database/sessions": shim("sessions"),
      "@main/store": shim("sessions"),
      "@main/utils/logger": shim("sessions"),
      "@main/utils/proxy": shim("platform"),
      "@main": main,
      "@shared": path.join(root, "shared"),
    },
  },
  build: {
    target: "es2022",
    outDir: "ios/dist",
    emptyOutDir: false,
    lib: {
      name: "SPlayerCore",
      entry: "ios/runtime/index.ts",
      formats: ["iife"],
      fileName: () => "ios-core.bundle.js",
    },
  },
});
