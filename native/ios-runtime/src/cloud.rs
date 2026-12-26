//! 云盘只接收核心选定的本机音频，摘要和流式上传均在原生层完成
use std::time::{Duration, Instant, UNIX_EPOCH};

use anyhow::{ensure, Context, Result};
use futures_util::StreamExt;
use md5::{Digest, Md5};
use reqwest::Body;
use serde_json::{json, Value};
use tokio::io::AsyncReadExt;
use tokio_util::io::ReaderStream;
use url::Url;

use super::services::Services;

const BUCKET: &str = "jd-musicrep-privatecloud-audio-public";

/// 仅接受 NOS 调度返回的服务域名，令牌不能随重定向或对象名传到其他站点
fn destination(host: &str, object: &str) -> Result<Url> {
    let mut url = Url::parse(host)?;
    ensure!(
        matches!(url.scheme(), "http" | "https")
            && url.username().is_empty()
            && url.password().is_none()
            && url.port().is_none()
            && url.path() == "/"
            && url.query().is_none()
            && url.fragment().is_none()
            && url.host_str().is_some_and(|name| name.ends_with(".127.net")
                || name.ends_with(".126.net")
                || name.ends_with(".163.com"))
            && !matches!(object, "" | "." | ".."),
        "无效的上传地址"
    );
    url.set_scheme("https")
        .map_err(|_| anyhow::anyhow!("需要 HTTPS"))?;
    url.path_segments_mut().unwrap().push(BUCKET).push(object);
    url.set_query(Some("offset=0&complete=true&version=1.0"));
    Ok(url)
}

impl Services {
    /// 查重与上传各自获取目录授权，避免等待网络期间占用外部文件
    pub async fn cloud(&self, method: &str, data: Value) -> Result<Value> {
        let (path, _, _scope) = self.folders.resolve(&self.documents, &data)?;
        let name = path
            .file_name()
            .and_then(|n| n.to_str())
            .context("无效的文件名")?;
        let ext = path
            .extension()
            .and_then(|v| v.to_str())
            .unwrap_or_default()
            .to_ascii_lowercase();
        let mime = match ext.as_str() {
            "mp3" => "audio/mpeg",
            "flac" => "audio/flac",
            "wav" => "audio/wav",
            "aac" => "audio/aac",
            "m4a" | "mp4" => "audio/mp4",
            "ogg" | "opus" => "audio/ogg",
            "ape" => "audio/x-ape",
            "wma" => "audio/x-ms-wma",
            "aif" | "aiff" => "audio/aiff",
            _ => anyhow::bail!("不支持的云盘音频格式"),
        };
        let mut file = tokio::fs::File::open(&path).await?;
        let meta = file.metadata().await?;
        let size = meta.len();
        ensure!(size > 0, "文件为空");
        let modified = meta
            .modified()?
            .duration_since(UNIX_EPOCH)?
            .as_nanos()
            .to_string();
        if method == "cloudInfo" {
            let mut digest = Md5::new();
            let mut buf = vec![0; 65536];
            let mut read = 0;
            loop {
                let len = file.read(&mut buf).await?;
                if len == 0 {
                    break;
                }
                read += len as u64;
                digest.update(&buf[..len]);
            }
            ensure!(
                read == size && file.metadata().await?.modified()? == meta.modified()?,
                "文件已变更"
            );
            return Ok(
                json!({"filename":name,"ext":ext,"size":size,"modified":modified,"md5":format!("{:032x}",u128::from_be_bytes(digest.finalize().into()))}),
            );
        }
        ensure!(
            data["size"] == size && data["modified"] == modified,
            "文件已变更"
        );
        let object = data["objectKey"].as_str().context("缺少对象名")?;
        let token = data["token"].as_str().context("缺少令牌")?;
        let md5 = data["md5"].as_str().context("缺少文件摘要")?;
        let id = data["id"].as_str().context("缺少任务标识")?.to_owned();
        let lbs = format!("https://wanproxy.127.net/lbs?version=1.0&bucketname={BUCKET}");
        #[cfg(test)]
        let lbs = self
            .fixture
            .as_ref()
            .map_or(lbs, |origin| format!("{origin}/lbs"));
        let mut response = self.client.get(lbs).send().await?;
        ensure!(response.status().is_success(), "获取上传地址失败");
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await? {
            ensure!(bytes.len() + chunk.len() <= 65536, "调度响应过大");
            bytes.extend_from_slice(&chunk);
        }
        let servers: Value = serde_json::from_slice(&bytes)?;
        let url = destination(
            servers["upload"][0].as_str().context("缺少上传地址")?,
            object,
        )?;
        #[cfg(test)]
        let url = match &self.fixture {
            Some(origin) => Url::parse(origin)?.join(url.path())?,
            None => url,
        };

        let notify = self.notify.clone();
        let mut reported = Instant::now();
        let mut sent = 0;
        let stream = ReaderStream::with_capacity(file.take(size), 65536).inspect(move |part| {
            if let Ok(chunk) = part {
                sent += chunk.len() as u64;
                if sent == size || reported.elapsed() >= Duration::from_millis(500) {
                    reported = Instant::now();
                    notify(
                        &json!({"type":"transferProgress","id":id,"bytes":sent,"total":size})
                            .to_string(),
                    );
                }
            }
        });
        let response = self
            .client
            .post(url)
            .timeout(Duration::from_secs(300))
            .header("x-nos-token", token)
            .header("Content-MD5", md5)
            .header("Content-Type", mime)
            .header("Content-Length", size)
            .body(Body::wrap_stream(stream))
            .send()
            .await?;
        ensure!(response.status().is_success(), "云盘上传失败");
        Ok(Value::Null)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cloud_upload_restricts_destination_and_encodes_object() {
        let url = destination("http://nos.example.127.net", "audio/file").unwrap();
        assert_eq!(url.scheme(), "https");
        assert_eq!(url.path(), format!("/{BUCKET}/audio%2Ffile"));
        for host in [
            "https://127.net.example.org",
            "https://user@nos.127.net",
            "https://nos.127.net/path",
        ] {
            assert!(destination(host, "audio").is_err());
        }
    }
}
