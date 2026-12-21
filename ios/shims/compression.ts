import { unzlibSync, zlibSync } from "fflate";

type Callback = (error: Error | null, data?: Buffer) => void;

/** 只向独立运行时提供脚本所需的压缩接口 */
function wrap(fn: (input: Uint8Array) => Uint8Array) {
  return (data: Uint8Array, callback: Callback) => {
    try {
      callback(null, Buffer.from(fn(data)));
    } catch {
      callback(new Error("压缩数据无效"));
    }
  };
}
export default { inflate: wrap(unzlibSync), deflate: wrap(zlibSync) };
