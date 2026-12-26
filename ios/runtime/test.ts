import { spawn } from "node:child_process";
import { createCipheriv, createHash, generateKeyPairSync } from "node:crypto";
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
// 原生 HTTP 解码测试需要可按字节定位的 PCM 文件
const wave = Buffer.alloc(44 + 48000 * 4);
wave.write("RIFF");
wave.writeUInt32LE(wave.length - 8, 4);
wave.write("WAVEfmt ", 8);
wave.writeUInt32LE(16, 16);
wave.writeUInt16LE(1, 20);
wave.writeUInt16LE(2, 22);
wave.writeUInt32LE(48000, 24);
wave.writeUInt32LE(192000, 28);
wave.writeUInt16LE(4, 32);
wave.writeUInt16LE(16, 34);
wave.write("data", 36);
wave.writeUInt32LE(wave.length - 44, 40);
let webReports = 0;
const server = createServer(async (request, response) => {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk);
  const raw = Buffer.concat(chunks);
  const body = raw.toString();
  const params = new URLSearchParams(body);
  const remote = new URL(request.url ?? "/", "http://localhost");
  if (remote.pathname === "/lbs") {
    response.end(JSON.stringify({ upload: ["https://nos.example.127.net"] }));
  } else if (remote.pathname === "/jd-musicrep-privatecloud-audio-public/music%2Ftest") {
    const ok =
      request.method === "POST" &&
      !request.headers.cookie &&
      request.headers["x-nos-token"] === "fixture-only" &&
      request.headers["content-md5"] === createHash("md5").update(raw).digest("hex") &&
      Number(request.headers["content-length"]) === raw.length &&
      raw.subarray(0, 4).toString() === "RIFF";
    response.writeHead(ok ? 200 : 400).end();
  } else if (remote.pathname === "/eapi/cloud/upload/check") {
    const instant = request.headers.cookie?.includes("MUSIC_U=instant");
    response.end(JSON.stringify({ code: 200, needUpload: !instant, songId: 42 }));
  } else if (remote.pathname === "/eapi/cloud/upload/check/v2") {
    response.end(JSON.stringify({ code: 200, data: [{ upload: 0, songId: 42 }] }));
  } else if (
    ["/eapi/upload/cloud/info/v2", "/eapi/cloud/pub/v2", "/eapi/cloud/user/song/import"].includes(
      remote.pathname,
    )
  ) {
    response.end(JSON.stringify({ code: 200, songId: 42 }));
  } else if (["/rest/stream", "/Audio/a/stream", "/42"].includes(remote.pathname)) {
    const offset = Number(request.headers.range?.match(/^bytes=(\d+)-/)?.[1] ?? 0);
    response.setHeader("Content-Type", "audio/wav");
    response.setHeader("Accept-Ranges", "bytes");
    response.setHeader("Content-Length", wave.length - offset);
    if (request.headers.range) {
      response.statusCode = 206;
      response.setHeader("Content-Range", `bytes ${offset}-${wave.length - 1}/${wave.length}`);
    }
    response.end(wave.subarray(offset));
  } else if (
    remote.pathname === "/cgi-bin/musics.fcg" &&
    remote.searchParams.get("sign")?.startsWith("zzc")
  ) {
    if (JSON.parse(body).request?.param?.search_type === 3) {
      response.end(
        JSON.stringify({
          code: 0,
          request: {
            code: 0,
            data: { body: { item_songlist: [{ dissid: "89", dissname: "QM 歌单" }] } },
          },
        }),
      );
      return;
    }
    const song = {
      id: 42,
      mid: "qm42",
      name: "QM 单曲",
      interval: 1,
      file: { media_mid: "file42" },
    };
    response.setHeader("Content-Encoding", "gzip");
    response.end(
      gzipSync(
        JSON.stringify({ code: 0, request: { code: 0, data: { body: { item_song: [song] } } } }),
      ),
    );
  } else if (remote.pathname === "/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg") {
    response.end(
      JSON.stringify({
        cdlist: [
          { dissname: "QM 歌单", songlist: [{ songmid: "qm42", songname: "QM 单曲", songid: 42 }] },
        ],
      }),
    );
  } else if (remote.pathname === "/v1/search/album") {
    response.end(JSON.stringify({ data: { lists: [{ albumid: 89, albumname: "KG 专辑" }] } }));
  } else if (remote.pathname === "/kmr/v2/albums") {
    response.end(JSON.stringify({ data: [{ album_name: "KG 专辑" }] }));
  } else if (remote.pathname === "/v1/album_audio/lite") {
    response.end(
      JSON.stringify({
        data: [{ base: { audio_name: "KG 单曲", audio_id: 42 }, audio_info: { hash: "kg42" } }],
        total: 1,
      }),
    );
  } else if (remote.pathname === "/cgi-bin/musicu.fcg") {
    const query = JSON.parse(body);
    if (query.request?.method === "GetHotCommentList" && query.request.param.BizId === "42") {
      const CommentList = {
        HasMore: 1,
        Total: 21,
        Comments: [{ CmId: "7", Content: "QM 热评", SeqNo: "next" }],
      };
      response.end(JSON.stringify({ code: 0, request: { code: 0, data: { CommentList } } }));
    } else if (query.req_0) {
      const filename = query.req_0.param.filename[0];
      const ok =
        request.headers.cookie?.includes("qm_keyst=fresh") && filename === "M500file42.mp3";
      const midurlinfo = ok ? [{ filename, purl: "https://isure.stream.qqmusic.qq.com/42" }] : [];
      response.end(JSON.stringify({ code: 0, req_0: { code: 0, data: { midurlinfo } } }));
    } else {
      const data = query.request?.method === "Login" ? { musickey: "fresh" } : {};
      response.end(JSON.stringify({ code: 0, request: { code: 0, data } }));
    }
  } else if (
    remote.pathname === "/mcomment/v1/cmtlist" &&
    request.method === "POST" &&
    remote.searchParams.get("mixsongid") === "42"
  ) {
    response.end(JSON.stringify({ data: { count: 1, list: [{ id: 8, content: "KG 热评" }] } }));
  } else if (remote.pathname === "/api/v3/search/song") {
    const hash = remote.searchParams.get("keyword") === "试听" ? "trial" : "kg42";
    response.end(
      JSON.stringify({
        data: { info: [{ hash, audio_id: 42, songname: "KG 单曲", duration: 1 }] },
      }),
    );
  } else if (remote.pathname === "/v5/login_by_token" && JSON.parse(body).pk?.length === 256) {
    response.end(JSON.stringify({ status: 1, data: { token: "fresh" } }));
  } else if (remote.pathname === "/v2/get_res_privilege/lite") {
    response.end(JSON.stringify({ data: [] }));
  } else if (
    remote.pathname === "/v5/url" &&
    remote.searchParams.get("token") === "fresh" &&
    remote.searchParams.get("quality") === "128"
  ) {
    response.end(
      JSON.stringify({
        data: {
          url: "https://trackercdn.kugou.com/42",
          timelength: 1000,
          isFreePart: remote.searchParams.get("hash") === "trial",
        },
      }),
    );
  } else if (remote.pathname === "/search") {
    response.end(JSON.stringify({ candidates: [{ id: "42", accesskey: "lyrics" }] }));
  } else if (remote.pathname === "/download") {
    response.end(
      JSON.stringify({ fmt: "lrc", content: Buffer.from("[00:00.00]KG 歌词").toString("base64") }),
    );
  } else if (
    remote.pathname === "/weapi/feedback/weblog" &&
    request.headers.cookie?.includes("MUSIC_U=fixture-only") &&
    remote.searchParams.get("csrf_token") === "test" &&
    params.has("params") &&
    params.get("encSecKey")?.length === 256
  ) {
    webReports++;
    response.end(JSON.stringify({ code: 200 }));
  } else if (remote.pathname.endsWith("/Items/a")) {
    response.end(JSON.stringify({ Id: "a", MediaSources: [{ Id: "media-1" }] }));
  } else if (remote.pathname === "/eapi/song/lyric/v1") {
    response.end(
      JSON.stringify({
        code: 200,
        lrc: { lyric: "[00:00.00]在线歌词" },
        tlyric: { lyric: "[00:00.00]翻译" },
        romalrc: { lyric: "[00:00.00]音译" },
      }),
    );
  } else if (
    remote.pathname.startsWith("/v1/lyrics/") &&
    !request.headers.cookie &&
    !request.headers.authorization
  ) {
    const params = remote.searchParams;
    if (remote.pathname === "/v1/lyrics/search" && params.get("q") === "示例") {
      response.end(
        JSON.stringify({
          data: { items: [{ id: 17, musicNames: ["手动候选"], artistNames: ["歌手"] }] },
        }),
      );
    } else if (
      remote.pathname === "/v1/lyrics/get" &&
      (params.get("id") === "17" || params.get("ncmMusicId") === "42")
    ) {
      const label = params.has("id") ? "手动匹配" : "自动匹配";
      const lyrics = `<tt xmlns="http://www.w3.org/ns/ttml"><body><div><p begin="0s" end="1s">${label}</p></div></body></tt>`;
      response.end(JSON.stringify({ data: { lyrics } }));
    } else {
      response.statusCode = 404;
      response.end();
    }
  } else if (remote.pathname === "/rest/getAlbumList2") {
    const album =
      remote.searchParams.get("offset") === "0" ? [{ id: "private-id", name: "服务器专辑" }] : [];
    response.end(JSON.stringify({ "subsonic-response": { status: "ok", albumList2: { album } } }));
  } else if (
    remote.pathname === "/rest/getAlbum" &&
    remote.searchParams.get("id") === "private-id"
  ) {
    response.end(
      JSON.stringify({
        "subsonic-response": { status: "ok", album: { song: [{ id: "a", title: "专辑曲目" }] } },
      }),
    );
  } else if (remote.pathname === "/rest/ping") {
    response.end(JSON.stringify({ "subsonic-response": { status: "ok", openSubsonic: true } }));
  } else if (remote.pathname === "/rest/search3") {
    const first = remote.searchParams.get("songOffset") === "0";
    response.end(
      JSON.stringify({
        "subsonic-response": {
          status: "ok",
          searchResult3: { song: first ? [{ id: "a", title: "远端" }] : [] },
        },
      }),
    );
  } else if (request.url === "/Users/AuthenticateByName") {
    response.end(JSON.stringify({ AccessToken: "fixture-only", User: { Id: "test" } }));
  } else if (remote.pathname.endsWith("/Items")) {
    response.end(
      JSON.stringify({
        Items: remote.searchParams.get("StartIndex") === "0" ? [{ Id: "a", Name: "远端" }] : [],
      }),
    );
  } else if (remote.pathname.startsWith("/weapi/")) {
    const item = { id: 89, name: "专辑", picUrl: "https://p1.music.126.net/album.jpg" };
    const song = { id: 41, name: "第一首", al: item, ar: [{ id: 77, name: "歌手" }] };
    const routes: Record<string, unknown> = {
      "/weapi/search/suggest/web": {
        result: {
          songs: [{ ...song, artists: song.ar }],
          artists: song.ar,
          albums: [item],
          playlists: [item],
        },
      },
      "/weapi/nuser/account/get": {
        profile: { userId: 7, nickname: "测试用户", avatarUrl: item.picUrl },
      },
      "/weapi/user/playlist": {
        playlist: [
          { id: 88, userId: 7, name: "红心" },
          { id: 89, userId: 7, name: "自建" },
          { id: 90, userId: 8, subscribed: true, name: "收藏" },
        ],
      },
      "/weapi/v1/cloud/get": { data: [{ simpleSong: song }], size: 123, maxSize: 1024 },
      "/weapi/cloud/del": {},
      "/weapi/nos/token/alloc": {
        result: { token: "fixture-only", objectKey: "music/test", resourceId: 123 },
      },
      "/weapi/cloud/user/song/match": {},
      "/weapi/v1/radio/get": {
        data: [
          { ...song, id: 42, name: "FM 第一首" },
          { ...song, id: 42, name: "重复" },
          { ...song, id: 43, name: "FM 第二首" },
        ],
      },
      "/weapi/radio/trash/add": {},
      "/weapi/playmode/intelligence/list": {
        data: [{ songInfo: { ...song, id: 42, name: "心动推荐" } }],
      },
      "/weapi/v1/resource/hotcomments/R_SO_4_42": {
        total: 21,
        hotComments: [
          {
            commentId: 1,
            user: { nickname: "听众", avatarUrl: item.picUrl },
            content: "热门",
            beReplied: [{ commentId: 2, content: "回复" }],
          },
        ],
      },
      "/weapi/v1/resource/comments/R_SO_4_42": {
        total: 1,
        comments: [{ commentId: 3, content: "最新" }],
      },
      "/weapi/playlist/create": { id: 22 },
      "/weapi/playlist/remove": { code: 403 },
      "/weapi/song/like":
        request.headers.cookie?.includes("MUSIC_U=fixture-only") &&
        remote.searchParams.get("csrf_token") === "test" &&
        {},
      "/weapi/playlist/manipulate/tracks": params.has("params") && {},
      "/weapi/personalized/playlist": { result: [{ ...item, name: "歌单" }] },
      "/weapi/artist/top": { artists: song.ar },
      "/weapi/album/new": { albums: [item] },
      "/weapi/v1/discovery/recommend/resource": { recommend: [{ ...item, name: "专属歌单" }] },
      "/weapi/v3/discovery/recommend/songs": { data: { dailySongs: [song] } },
      "/weapi/v1/artist/77": { artist: song.ar[0], hotSongs: [song] },
      "/weapi/artist/albums/77": { hotAlbums: [item] },
      "/weapi/v1/album/89": { album: item, songs: [song] },
    };
    if (!routes[remote.pathname]) response.writeHead(404).end();
    else response.end(JSON.stringify({ code: 200, ...(routes[remote.pathname] as object) }));
  } else if (request.url === "/eapi/song/like/get") {
    response.end(JSON.stringify({ code: 200, ids: [42] }));
  } else if (request.url === "/eapi/playlist/update/name") {
    response.end(JSON.stringify({ code: 200 }));
  } else if (request.url === "/eapi/v6/playlist/detail") {
    const query = eapiReqDecrypt(params.get("params") ?? "")?.data as { id: string; n: number };
    if (query.n === 1) {
      response.end(JSON.stringify({ code: 200, playlist: { id: Number(query.id), name: "雷达" } }));
      return;
    }
    response.end(
      JSON.stringify({
        code: 200,
        playlist: {
          id: 89,
          name: "歌单",
          tracks: [{ id: 41, name: "第一首" }],
          trackIds: [{ id: 42 }, { id: 41 }],
        },
      }),
    );
  } else if (request.url === "/eapi/v3/song/detail") {
    response.end(JSON.stringify({ code: 200, songs: [{ id: 42, name: "第二首" }] }));
  } else if (request.url === "/eapi/cloudsearch/pc") {
    const search = eapiReqDecrypt(params.get("params") ?? "");
    const { s, type, offset } = search?.data as { s: string; type: number; offset: number };
    if (type === 10) {
      response.end(
        JSON.stringify({
          code: 200,
          result: {
            albumCount: 31,
            albums: Array.from({ length: offset === 0 ? 30 : 1 }, (_, i) => ({
              id: 89 + offset + i,
              name: "专辑" + (offset + i),
            })),
          },
        }),
      );
      return;
    }
    const reply = JSON.stringify({
      code: 200,
      result:
        s === "多页"
          ? {
              songCount: 55,
              songs: Array.from({ length: offset ? 25 : 30 }, (_, i) => ({
                id: offset + i + 1,
                name: "曲目" + String(offset + i).padStart(2, "0"),
              })),
            }
          : s === "接力"
            ? {
                songs: [
                  { id: 43, name: "不可用" },
                  { id: 42, name: "可播放" },
                ],
              }
            : { songs: [{ id: s === "插件" ? 43 : 42, name: s }] },
    });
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
    const body = { code: 200, data: [{ id: 42, url: "https://audio.music.126.net/42" }] };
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
      ...(process.argv.includes("--audio")
        ? ["pipewire_", "--test-threads=1"]
        : ["--skip", "pipewire_"]),
    ],
    {
      stdio: "inherit",
      env: { ...process.env, SPLAYER_IOS_FIXTURE: "http://127.0.0.1:" + address.port },
    },
  );
  const [code] = await once(test, "exit");
  if (code === 0 && process.argv.includes("--audio") && webReports !== 1)
    throw new Error("NCM 网页会话未按预期上报一次播放开始");
  process.exitCode = code ?? 1;
} finally {
  server.close();
}
