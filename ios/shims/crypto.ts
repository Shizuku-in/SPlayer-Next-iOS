import { cbc, ecb, gcm } from "@noble/ciphers/aes.js";
import { x25519 } from "@noble/curves/ed25519.js";
import { hmac } from "@noble/hashes/hmac.js";
import { md5, sha1 } from "@noble/hashes/legacy.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { host } from "../runtime/host";

/** 使用系统随机源，不依赖 QuickJS 的 Math.random */
export const randomBytes = (size: number) => Buffer.from(host.random(size), "base64");

/** 复用桌面协议的单次 update 和 digest 调用约定 */
function digest(hash: (data: Uint8Array) => Uint8Array) {
  return {
    update: (input: string | Uint8Array) => {
      const bytes = Buffer.from(hash(typeof input === "string" ? Buffer.from(input) : input));
      return { digest: (format?: BufferEncoding) => (format ? bytes.toString(format) : bytes) };
    },
  };
}

/** 复用平台协议使用的摘要 */
export function createHash(name: string) {
  if (name === "sha1") return digest(sha1);
  if (name !== "md5") throw new Error("未支持的摘要算法");
  return digest(md5);
}

/** 生成请求签名 */
export function createHmac(name: string, key: string | Uint8Array) {
  if (name !== "sha256") throw new Error("未支持的签名算法");
  return digest((data) => hmac(sha256, typeof key === "string" ? Buffer.from(key) : key, data));
}

/** 桌面协议一次提交完整消息，GCM 标签单独返回 */
export function createCipheriv(name: string, key: Uint8Array, iv: Uint8Array) {
  let tag: Buffer | undefined;
  return {
    update(input: Uint8Array | string) {
      const data = typeof input === "string" ? Buffer.from(input) : input;
      if (name === "aes-" + key.length * 8 + "-cbc")
        return Buffer.from(cbc(Buffer.from(key), Buffer.from(iv)).encrypt(data));
      if (name === "aes-128-gcm") {
        const bytes = Buffer.from(gcm(key, iv).encrypt(data));
        tag = bytes.subarray(-16);
        return bytes.subarray(0, -16);
      }
      if (name !== "aes-" + key.length * 8 + "-ecb") throw new Error("未支持的加密算法");
      return Buffer.from(ecb(key).encrypt(data));
    },
    final: () => Buffer.alloc(0),
    getAuthTag: () => tag,
  };
}

/** 对应 NCM 响应的解码接口 */
export function createDecipheriv(name: string, key: Uint8Array, iv: Uint8Array) {
  if (name === "aes-" + key.length * 8 + "-cbc")
    return {
      update: (data: Uint8Array) =>
        Buffer.from(cbc(Buffer.from(key), Buffer.from(iv)).decrypt(data)),
      final: () => Buffer.alloc(0),
    };
  if (name !== "aes-" + key.length * 8 + "-ecb") throw new Error("未支持的解密算法");
  return {
    update: (data: Uint8Array) => Buffer.from(ecb(key).decrypt(data)),
    final: () => Buffer.alloc(0),
  };
}

/** 读取桌面协议封装的 X25519 公钥 */
export function createPublicKey({ key }: { key: Buffer }) {
  if (key.length !== 44) throw new Error("无效的 X25519 公钥");
  return key.subarray(-32);
}

/** 生成一次性密钥对，调用方取导出数据的末尾 32 字节 */
export function generateKeyPairSync(type: string) {
  if (type !== "x25519") throw new Error("未支持的密钥类型");
  const privateKey = randomBytes(32);
  return { privateKey, publicKey: { export: () => x25519.getPublicKey(privateKey) } };
}

/** 通过现有库完成密钥协商 */
export function diffieHellman({
  privateKey,
  publicKey,
}: {
  privateKey: Uint8Array;
  publicKey: Uint8Array;
}) {
  return Buffer.from(x25519.getSharedSecret(privateKey, publicKey));
}

export const constants = { RSA_NO_PADDING: 3, RSA_PKCS1_PADDING: 1 };

/** 使用宿主的公钥库兼容桌面协议 */
export function publicEncrypt(options: { key: string; padding: number }, data: Buffer) {
  return Buffer.from(
    host.publicEncrypt(
      options.key,
      data.toString("base64"),
      options.padding === constants.RSA_PKCS1_PADDING,
    ),
    "base64",
  );
}

/** 返回协议所需的均匀随机字符索引 */
export function randomInt(min: number, max: number) {
  const size = max - min;
  if (!Number.isInteger(size) || size < 1 || size > 256) throw new RangeError();
  let n;
  do {
    n = randomBytes(1)[0];
  } while (n >= 256 - (256 % size));
  return min + (n % size);
}

/** 创建独立请求标识 */
export function randomUUID() {
  const b = randomBytes(16);
  b[6] = (b[6] & 15) | 64;
  b[8] = (b[8] & 63) | 128;
  return b.toString("hex").replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, "$1-$2-$3-$4-$5");
}
export default { createCipheriv, createHash, publicEncrypt, constants, randomBytes };
