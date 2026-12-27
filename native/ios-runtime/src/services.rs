//! 原生任务只接收拥有所有权的数据，不能跨线程持有 QuickJS 对象
use std::cell::RefCell;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, RwLock};
use std::time::Duration;

use anyhow::{ensure, Context, Result};
use audio_engine::playback::{Playback, PlayerState};
use audio_engine::scanner::{scan_directories, ScanEvent};
use base64::{engine::general_purpose::STANDARD, Engine};
use lofty::file::TaggedFileExt;
use reqwest::Client;
use serde::Deserialize;
use serde_json::{json, Value};
use url::Url;

#[derive(Clone)]
pub(crate) struct Services {
    pub notify: super::Notify,
    pub player: Playback,
    pub documents: PathBuf,
    pub plugin_gate: Arc<tokio::sync::Semaphore>,
    pub folders: super::files::Folders,
    pub cache: PathBuf,
    pub downloads: PathBuf,
    pub client: Client,
    pub server: Arc<RwLock<Option<Url>>>,
    #[cfg(test)]
    pub fixture: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Effects {
    enabled: bool,
    bands: [f32; 10],
    preamp: f32,
    normalization: bool,
    pitch: i8,
    pitch_sync: bool,
}

#[derive(Deserialize)]
struct Request {
    url: Url,
    method: String,
    headers: HashMap<String, String>,
    body: String,
    #[serde(default)]
    streaming: bool,
}

impl Services {
    /// 地址只能由原生设置页写入，旧地址的异步请求不再获得授权
    pub fn set_server(&self, value: &str) -> Result<()> {
        let mut server = self
            .server
            .write()
            .map_err(|_| anyhow::anyhow!("配置不可用"))?;
        *server = None;
        if !value.is_empty() {
            let url = Url::parse(value)?;
            ensure!(
                matches!(url.scheme(), "http" | "https")
                    && url.host().is_some()
                    && url.username().is_empty()
                    && url.password().is_none()
                    && url.query().is_none()
                    && url.fragment().is_none(),
                "无效服务器"
            );
            *server = Some(url);
        }
        Ok(())
    }

    /// 同源且在配置的服务路径内才允许发送流媒体凭据
    pub(crate) fn allowed(&self, url: &Url, streaming: bool) -> bool {
        if !url.username().is_empty() || url.password().is_some() {
            return false;
        }
        if !streaming {
            return url.scheme() == "https"
                && url.port().is_none()
                && url.host_str().is_some_and(|host| {
                    host.ends_with(".music.126.net")
                        || host.ends_with(".music.163.com")
                        || host.ends_with(".qqmusic.qq.com")
                        || host == "y.gtimg.cn"
                        || host.ends_with(".kgimg.com")
                        || host.ends_with(".kugou.com")
                });
        }
        self.server.read().ok().is_some_and(|server| {
            server.as_ref().is_some_and(|base| {
                base.origin() == url.origin()
                    && url
                        .path()
                        .starts_with(&format!("{}/", base.path().trim_end_matches('/')))
            })
        })
    }

    /// 仅允许核心使用已注册的协议端点，禁止携带会话跨域跳转
    async fn http(&self, request: Request) -> Result<Value> {
        let url = request.url;
        if request.streaming {
            ensure!(
                matches!(request.method.as_str(), "GET" | "POST") && self.allowed(&url, true),
                "未授权的服务器"
            );
        } else {
            ensure!(
                url.scheme() == "https"
                    && url.username().is_empty()
                    && url.password().is_none()
                    && url.port().is_none()
                    && (matches!(
                        (request.method.as_str(), url.host_str(), url.path()),
                        (
                            "GET",
                            Some("api.amll.dev"),
                            "/v1/lyrics/get" | "/v1/lyrics/search"
                        ) | (
                            "POST",
                            Some("interfacepc.music.163.com"),
                            "/eapi/cloudsearch/pc"
                                | "/eapi/cloud/upload/check"
                                | "/eapi/cloud/upload/check/v2"
                                | "/eapi/cloud/user/song/import"
                                | "/eapi/upload/cloud/info/v2"
                                | "/eapi/cloud/pub/v2"
                                | "/eapi/v6/playlist/detail"
                                | "/eapi/song/like/get"
                                | "/eapi/playlist/update/name"
                                | "/eapi/playlist/subscribe"
                                | "/eapi/playlist/unsubscribe"
                        ) | (
                            "POST",
                            Some("interfacepc.music.163.com"),
                            "/eapi/song/lyric/v1"
                        ) | (
                            "POST",
                            Some("interfacepc.music.163.com"),
                            "/eapi/v3/song/detail"
                        ) | ("POST", Some("interface.music.163.com"), "/api/bsr/sk/get")
                            | (
                                "POST",
                                Some("interface3.music.163.com"),
                                "/xeapi/song/enhance/player/url/v1"
                            )
                            | (
                                "POST",
                                Some("clientlogusf.music.163.com"),
                                "/weapi/feedback/weblog"
                            )
                            | (
                                "POST",
                                Some("u.y.qq.com"),
                                "/cgi-bin/musicu.fcg" | "/cgi-bin/musics.fcg"
                            )
                            | (
                                "POST",
                                Some("music.163.com"),
                                "/weapi/personalized/playlist"
                                    | "/weapi/search/suggest/web"
                                    | "/weapi/v1/discovery/recommend/resource"
                                    | "/weapi/v3/discovery/recommend/songs"
                                    | "/weapi/artist/top"
                                    | "/weapi/album/new"
                                    | "/weapi/nuser/account/get"
                                    | "/weapi/user/playlist"
                                    | "/weapi/v1/cloud/get"
                                    | "/weapi/cloud/del"
                                    | "/weapi/cloud/user/song/match"
                                    | "/weapi/nos/token/alloc"
                                    | "/weapi/v1/radio/get"
                                    | "/weapi/radio/trash/add"
                                    | "/weapi/playmode/intelligence/list"
                                    | "/weapi/album/sublist"
                                    | "/weapi/artist/sublist"
                                    | "/weapi/playlist/create"
                                    | "/weapi/playlist/remove"
                                    | "/weapi/playlist/manipulate/tracks"
                                    | "/weapi/song/like"
                                    | "/weapi/album/sub"
                                    | "/weapi/album/unsub"
                                    | "/weapi/artist/sub"
                                    | "/weapi/artist/unsub"
                            )
                            | (
                                "GET",
                                Some("c.y.qq.com"),
                                "/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg"
                            )
                            | (
                                "GET",
                                Some("mobilecdn.kugou.com"),
                                "/api/v3/search/song" | "/api/v3/special/info"
                            )
                            | (
                                "POST",
                                Some("openapi.kugou.com"),
                                "/kmr/v1/audio_group/author"
                            )
                            | ("GET", Some("songsearch.kugou.com"), "/song_search_v2")
                            | ("GET", Some("lyrics.kugou.com"), "/search" | "/download")
                            | (
                                "POST",
                                Some("userservice.kugou.com"),
                                "/risk/v2/r_register_dev"
                            )
                            | (
                                "POST",
                                Some("gateway.kugou.com"),
                                "/v5/login_by_token"
                                    | "/v2/get_res_privilege/lite"
                                    | "/kmr/v2/albums"
                                    | "/v1/album_audio/lite"
                                    | "/mcomment/v1/cmtlist"
                                    | "/kmr/v3/author"
                                    | "/kmr/v1/author/albums"
                            )
                            | (
                                "GET",
                                Some("gateway.kugou.com"),
                                "/v5/url"
                                    | "/v1/search/album"
                                    | "/v1/search/author"
                                    | "/v1/search/special"
                                    | "/pubsongs/v2/get_other_list_file_nofilt"
                            )
                    ) || (request.method == "POST"
                        && url.host_str() == Some("music.163.com")
                        && [
                            "/weapi/v1/album/",
                            "/weapi/v1/artist/",
                            "/weapi/artist/albums/",
                            "/weapi/v1/resource/hotcomments/R_SO_4_",
                            "/weapi/v1/resource/comments/R_SO_4_",
                        ]
                        .iter()
                        .any(|prefix| url
                            .path()
                            .strip_prefix(prefix)
                            .is_some_and(
                                |id| !id.is_empty() && id.bytes().all(|byte| byte.is_ascii_digit())
                            )))),
                "未注册的地址"
            );
        }
        #[cfg(test)]
        let url = match &self.fixture {
            Some(origin) if request.streaming && url.origin() == Url::parse(origin)?.origin() => {
                url
            }
            Some(origin) => {
                let mut target = Url::parse(origin)?.join(url.path())?;
                target.set_query(url.query());
                target
            }
            None => url,
        };
        let mut builder = if request.method == "POST" {
            self.client.post(url).body(request.body)
        } else {
            self.client.get(url)
        };
        for (name, value) in request.headers {
            builder = builder.header(name, value);
        }
        let mut response = builder.send().await?;
        let status = response.status().as_u16();
        let headers: HashMap<_, _> = response
            .headers()
            .iter()
            .filter_map(|(k, v)| Some((k.to_string(), v.to_str().ok()?.to_owned())))
            .collect();
        let cookies: Vec<_> = response
            .headers()
            .get_all("set-cookie")
            .iter()
            .filter_map(|v| v.to_str().ok().map(str::to_owned))
            .collect();
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await? {
            ensure!(bytes.len() + chunk.len() <= 4 * 1024 * 1024, "响应过大");
            bytes.extend_from_slice(&chunk);
        }
        Ok(
            json!({"status":status, "headers":headers, "cookies":cookies, "body":STANDARD.encode(bytes)}),
        )
    }

    /// 封面只交付受限的 JPEG 缩略图，不传递鉴权地址
    async fn artwork(&self, data: Value) -> Result<Value> {
        let bytes = if let Some(link) = data["url"].as_str() {
            let url = Url::parse(link)?;
            ensure!(self.allowed(&url, data["streaming"] == true), "无效的封面");
            let mut response = self.client.get(url).send().await?.error_for_status()?;
            let mut bytes = Vec::new();
            while let Some(chunk) = response.chunk().await? {
                ensure!(bytes.len() + chunk.len() <= 8 * 1024 * 1024, "封面过大");
                bytes.extend_from_slice(&chunk);
            }
            bytes
        } else if data["path"].is_string() {
            let (path, _, scope) = self.folders.resolve(&self.documents, &data)?;
            tokio::task::spawn_blocking(move || -> Result<Vec<u8>> {
                let _scope = scope;
                let file = lofty::read_from_path(path)?;
                let cover = file
                    .tags()
                    .iter()
                    .find_map(|tag| tag.pictures().first())
                    .context("无封面")?;
                ensure!(cover.data().len() <= 8 * 1024 * 1024, "封面过大");
                Ok(cover.data().to_vec())
            })
            .await??
        } else {
            self.player.cover_raw().context("无封面")?
        };
        let jpeg = tokio::task::spawn_blocking(move || {
            audio_engine::metadata::make_thumbnail_jpeg(&bytes, 300)
        })
        .await??;
        Ok(STANDARD.encode(jpeg).into())
    }

    /// 按实际消费进度等待 B 点，避免依赖页面计时或 200 毫秒的进度推送
    async fn loop_boundary(&self, input: &str) -> Result<Value> {
        let (generation, end_ms): (u64, f64) = serde_json::from_str(input)?;
        ensure!(end_ms.is_finite() && end_ms > 0.0, "无效的循环终点");
        loop {
            let status = self.player.status();
            if status.generation != generation || status.state != PlayerState::Playing {
                return Ok(Value::Bool(false));
            }
            let remaining = end_ms - status.position * 1000.0;
            if remaining <= 0.0 {
                return Ok(Value::Bool(true));
            }
            let delay = (remaining / self.player.speed() as f64).clamp(8.0, 2000.0);
            tokio::time::sleep(Duration::from_millis(delay as u64)).await;
        }
    }

    /// 解码、开流和扫描都由工作线程执行，位置只在这里转换单位
    pub async fn run(&self, method: &str, input: &str) -> Result<Value> {
        let mut lyric = None;
        let mut format = None;
        match method {
            "loopBoundary" => return self.loop_boundary(input).await,
            "plugin" => return self.plugin(serde_json::from_str(input)?).await,
            "delay" => {
                let ms: u32 = serde_json::from_str(input)?;
                tokio::time::sleep(Duration::from_millis(ms.into())).await;
                return Ok(Value::Null);
            }
            "http" => return self.http(serde_json::from_str(input)?).await,
            "artwork" => return self.artwork(serde_json::from_str(input)?).await,
            "scan" => {
                let data: Value = serde_json::from_str(input)?;
                let folders = self.folders.clone();
                let root = self.documents.clone();
                return tokio::task::spawn_blocking(move || {
                    if let Some(id) = data["folder"].as_str() {
                        let (root, _scope) = folders.open(id)?;
                        std::fs::read_dir(&root)?;
                        scan(&root, &format!("external:{id}"))
                    } else {
                        scan(&root, "documents")
                    }
                })
                .await?;
            }
            "cloudInfo" | "cloudUpload" => {
                return self.cloud(method, serde_json::from_str(input)?).await
            }
            "download" => return self.transfer(serde_json::from_str(input)?).await,
            "lookup" => {
                let keys: Vec<String> = serde_json::from_str(input)?;
                return Ok(json!(keys
                    .into_iter()
                    .filter(|k| self.offline_path(k).is_file())
                    .collect::<Vec<_>>()));
            }
            "storage" => {
                let services = self.clone();
                return tokio::task::spawn_blocking(move || services.storage()).await?;
            }
            "clearCache" => {
                let limit: u64 = serde_json::from_str(input)?;
                self.trim_cache(limit)?;
                return Ok(Value::Null);
            }
            "deleteDownload" => {
                let path = self.offline_path(&serde_json::from_str::<String>(input)?);
                if path.exists() {
                    std::fs::remove_file(path)?;
                }
                return Ok(Value::Null);
            }
            "load" | "prepare" => {
                let data: Value = serde_json::from_str(input)?;
                let mut scope = None;
                let mut root = self.documents.clone();
                let source = if let Some(key) = data["offline"].as_str() {
                    let path = self.offline_path(key);
                    ensure!(path.is_file(), "离线文件已失效");
                    path.to_string_lossy().into_owned()
                } else if data["path"].is_string() {
                    let resolved = self.folders.resolve(&self.documents, &data)?;
                    root = resolved.1;
                    scope = resolved.2;
                    resolved.0.to_string_lossy().into_owned()
                } else {
                    let url = Url::parse(data["url"].as_str().context("缺少地址")?)?;
                    ensure!(self.allowed(&url, data["streaming"] == true), "无效的音源");
                    #[cfg(test)]
                    let url = match &self.fixture {
                        Some(origin) if data["streaming"] != true => {
                            Url::parse(origin)?.join(url.path())?
                        }
                        _ => url,
                    };
                    url.into()
                };
                let prepared = data["prepared"].as_str().map(String::from);
                if method == "prepare" {
                    let id = prepared.context("缺少预载 ID")?;
                    let task = self.player.prepare_next(id.clone(), source, None, None)?;
                    let (ready, scope) =
                        tokio::task::spawn_blocking(move || (task.run(), scope)).await?;
                    let ready = ready?;
                    if ready {
                        self.folders.prepare(id, scope);
                    }
                    return Ok(ready.into());
                }
                let start = data["position"]
                    .as_f64()
                    .filter(|v| *v > 0.0)
                    .map(|v| v / 1000.0);
                let prepared_id = prepared.clone();
                let meta = self
                    .player
                    .load(source, false, prepared, start)
                    .await?
                    .metadata;
                format = Some(
                    json!({"codec":meta.codec, "bitRate":meta.bit_rate, "sourceChannels":meta.channels}),
                );
                self.folders.replace(scope);
                if let Some(id) = prepared_id {
                    self.folders.discard(&id);
                }
                if data["path"].is_string() {
                    // 高优先级的外部歌词无法解析时，页面仍可回退到下一份或内嵌歌词
                    let mut candidates = meta
                        .external_lyrics
                        .iter()
                        .filter_map(|item| {
                            let path = Path::new(&item.path).canonicalize().ok()?;
                            if !path.starts_with(&root)
                                || !path.is_file()
                                || path.metadata().ok()?.len() > 512 * 1024
                            {
                                return None;
                            }
                            std::fs::read_to_string(path).ok()
                        })
                        .chain(meta.embedded_lyric)
                        .filter(|s| s.len() <= 512 * 1024 && !s.trim().is_empty());
                    if let Some(text) = candidates.next() {
                        lyric = Some(json!({"text": text, "fallback": candidates.next()}));
                    }
                }
            }
            "play" => self.player.play().await?,
            "seek" => {
                self.player
                    .seek(serde_json::from_str::<f64>(input)? / 1000.0)
                    .await?
            }
            "rebuild" => self.player.reinit_output().await?,
            "effects" => {
                let effects: Effects = serde_json::from_str(input)?;
                ensure!(
                    effects.bands.iter().all(|v| v.abs() <= 15.0)
                        && effects.preamp.abs() <= 12.0
                        && (-12..=12).contains(&effects.pitch),
                    "音效参数越界"
                );
                self.player.set_equalizer_bands(&effects.bands);
                self.player.set_preamp_gain(effects.preamp);
                self.player.set_equalizer_enabled(effects.enabled);
                self.player.set_normalization_enabled(effects.normalization);
                self.player.set_pitch_sync(effects.pitch_sync);
                self.player.set_pitch(effects.pitch);
            }
            "speed" => self.player.set_speed(serde_json::from_str(input)?),
            _ => anyhow::bail!("未注册的宿主方法"),
        }
        let status = self.player.status();
        let stream = self.player.stream_info();
        Ok(json!({
            "generation": status.generation, "playing": status.state == PlayerState::Playing,
            "position": status.position * 1000.0, "duration": status.duration * 1000.0,
            "rate":stream.output_sample_rate, "channels":stream.output_channels,"lyric":lyric, "format":format,
            "stream":{
                "outputSampleRate":stream.output_sample_rate, "outputChannels":stream.output_channels,
                "outputBits":stream.output_bits, "deviceName":stream.device_name,
                "sourceSampleRate":stream.source_sample_rate, "sourceBits":stream.source_bits,
                "isResampling":stream.is_resampling, "isExclusive":stream.is_exclusive,
                "isEqualizerActive":stream.is_equalizer_active, "isNormalizationActive":stream.is_normalization_active,
                "isTempoActive":stream.is_tempo_active, "isLimiterActive":stream.is_limiter_active, "speed":stream.speed
            }
        }))
    }
}

/// 以目录和相对路径作为身份，覆盖安装后不依赖旧沙盒根路径
fn scan(root: &Path, prefix: &str) -> Result<Value> {
    let tracks = RefCell::new(Vec::new());
    let directory = root.to_str().context("无效的目录")?.to_owned();
    scan_directories(
        &[directory],
        None,
        None,
        &AtomicBool::new(false),
        &|event| {
            if let ScanEvent::Progress { tracks: batch, .. } = event {
                for track in batch {
                    let Ok(path) = Path::new(&track.path).strip_prefix(root) else {
                        continue;
                    };
                    let name = path.to_string_lossy().into_owned();
                    tracks
                        .borrow_mut()
                        .push(json!({"source":"local","id":format!("{prefix}:{name}"),"path":name,
                           "title":track.title.as_deref().or_else(||path.file_stem()?.to_str()).unwrap_or(&name),
                           "artists":track.artist.map(|artist|vec![json!({"name":artist})]).unwrap_or_default(),
                           "album":track.album.map(|album|json!({"name":album})), "duration": (track.duration*1000.0).round()}));
                }
            }
        },
    );
    let mut tracks = tracks.into_inner();
    tracks.sort_by(|a, b| a["path"].as_str().cmp(&b["path"].as_str()));
    Ok(Value::Array(tracks))
}
