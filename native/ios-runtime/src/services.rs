//! 原生任务只接收拥有所有权的数据，不能跨线程持有 QuickJS 对象
use std::cell::RefCell;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::time::Duration;

use anyhow::{ensure, Context, Result};
use audio_engine::playback::{Playback, PlayerState};
use audio_engine::scanner::{scan_directories, ScanEvent};
use base64::{engine::general_purpose::STANDARD, Engine};
use reqwest::Client;
use serde::Deserialize;
use serde_json::{json, Value};
use url::Url;

#[derive(Clone)]
pub(crate) struct Services {
    pub player: Playback,
    pub documents: PathBuf,
    pub client: Client,
    #[cfg(test)]
    pub fixture: Option<String>,
}

#[derive(Deserialize)]
struct Request {
    url: Url,
    method: String,
    headers: HashMap<String, String>,
    body: String,
}

impl Services {
    /// 仅允许核心使用已注册的 NCM 端点，禁止携带会话跨域跳转
    async fn http(&self, request: Request) -> Result<Value> {
        let url = request.url;
        ensure!(
            request.method == "POST"
                && url.scheme() == "https"
                && url.port().is_none()
                && matches!(
                    (url.host_str(), url.path()),
                    (Some("interfacepc.music.163.com"), "/eapi/search/get")
                        | (Some("interface.music.163.com"), "/api/bsr/sk/get")
                        | (
                            Some("interface3.music.163.com"),
                            "/xeapi/song/enhance/player/url/v1"
                        )
                ),
            "未注册的地址"
        );
        #[cfg(test)]
        let url = match &self.fixture {
            Some(origin) => Url::parse(origin)?.join(url.path())?,
            None => url,
        };
        let mut builder = self.client.post(url).body(request.body);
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

    /// 解码、开流和扫描都由工作线程执行，位置只在这里转换单位
    pub async fn run(&self, method: &str, input: &str) -> Result<Value> {
        match method {
            "delay" => {
                let ms: u32 = serde_json::from_str(input)?;
                tokio::time::sleep(Duration::from_millis(ms.into())).await;
                return Ok(Value::Null);
            }
            "http" => return self.http(serde_json::from_str(input)?).await,
            "scan" => {
                let root = self.documents.clone();
                return tokio::task::spawn_blocking(move || scan(&root)).await?;
            }
            "load" => {
                let name: String = serde_json::from_str(input)?;
                let path = self.documents.join(name).canonicalize()?;
                ensure!(
                    path.starts_with(&self.documents) && path.is_file(),
                    "无效的曲目路径"
                );
                self.player
                    .load(path.to_string_lossy().into_owned(), false, None, None)
                    .await?;
            }
            "play" => self.player.play().await?,
            "seek" => {
                self.player
                    .seek(serde_json::from_str::<f64>(input)? / 1000.0)
                    .await?
            }
            "rebuild" => self.player.reinit_output().await?,
            _ => anyhow::bail!("未注册的宿主方法"),
        }
        let status = self.player.status();
        let stream = self.player.stream_info();
        Ok(json!({
            "generation": status.generation, "playing": status.state == PlayerState::Playing,
            "position": status.position * 1000.0, "duration": status.duration * 1000.0,
            "rate":stream.output_sample_rate, "channels":stream.output_channels
        }))
    }
}

/// 只向脚本返回 Documents 内的相对路径与标题
fn scan(root: &Path) -> Result<Value> {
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
                        .push(json!({"path":name,"title":track.title.as_deref().unwrap_or(&name)}));
                }
            }
        },
    );
    let mut tracks = tracks.into_inner();
    tracks.sort_by(|a, b| a["path"].as_str().cmp(&b["path"].as_str()));
    Ok(Value::Array(tracks))
}
