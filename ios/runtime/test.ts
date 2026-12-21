import { spawn } from "node:child_process";
import { createCipheriv, generateKeyPairSync } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { gzipSync } from "node:zlib";
import { eapiReqDecrypt, xeapiSign } from "../../electron/main/apis/netease/core/crypto";
import { EAPI_KEY } from "../../electron/main/apis/netease/core/config";

/** 用桌面协议生成本地测试响应，不依赖在线账号和外部服务 */
function encrypt(key: Buffer, body: Buffer) {
  const cipher = createCipheriv("aes-" + key.length * 8 + "-ecb", key, null);
  return Buffer.concat([cipher.update(body), cipher.final()]);
}

const { publicKey } = generateKeyPairSync("x25519");
const key = {
  version: "test",
  publicKey: publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("base64"),
  sk: "fixture",
};
const server = createServer(async (request, response) => {
  let body = "";
  for await (const chunk of request) body += chunk;
  const params = new URLSearchParams(body);
  if (request.url === "/eapi/search/get") {
    const search = eapiReqDecrypt(params.get("params") ?? "");
    const { s } = search?.data as { s: string };
    const reply = JSON.stringify({ code: 200, result: { songs: [{ id: 42, name: s }] } });
    if (s === "延迟") setTimeout(() => response.end(reply), 300);
    else response.end(reply);
  } else if (request.url === "/api/bsr/sk/get") {
    const timestamp = "1000";
    const signature = xeapiSign(timestamp, params.get("nonce") ?? "");
    const encryptedData = encrypt(
      Buffer.from("ab1d5a430f6bb04a3f01e81ddd72bd916d5ce591248ac128714806d7f8fb1b84", "hex"),
      Buffer.from(JSON.stringify(key)),
    ).toString("base64");
    response.end(JSON.stringify({ code: 200, data: { timestamp, signature, encryptedData } }));
  } else if (
    request.url === "/xeapi/song/enhance/player/url/v1" &&
    ["C", "S", "R"].every((k) => params.get(k))
  ) {
    const body = { code: 200, data: [{ id: 42, url: "https://example.invalid/42" }] };
    response.end(encrypt(Buffer.from(EAPI_KEY), gzipSync(JSON.stringify(body))));
  } else response.writeHead(400).end();
});

server.listen(0, "127.0.0.1");
await once(server, "listening");
try {
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("本地测试服务启动失败");
  const test = spawn(
    "cargo",
    [
      "test",
      "--locked",
      "-p",
      "ios-runtime",
      "--lib",
      "--",
      "--include-ignored",
      "--skip",
      "pipewire_",
    ],
    {
      stdio: "inherit",
      env: { ...process.env, SPLAYER_IOS_FIXTURE: "http://127.0.0.1:" + address.port },
    },
  );
  const [code] = await once(test, "exit");
  process.exitCode = code ?? 1;
} finally {
  server.close();
}
