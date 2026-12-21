//! 离线音频与可驱逐缓存分开保存，下载地址和凭据不落盘
use std::fs;
use std::io::Write;
use std::path::PathBuf;
use std::time::{Duration, Instant};

use anyhow::{ensure, Context, Result};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use url::Url;

use super::services::Services;

/// 只统计已提交的媒体，临时文件不计入可用缓存
fn usage(dir: &std::path::Path) -> Result<u64> {
    if !dir.exists() {
        return Ok(0);
    }
    let mut bytes = 0;
    for file in fs::read_dir(dir)? {
        let file = file?;
        if file.file_name().len() == 64 && file.file_type()?.is_file() {
            bytes += file.metadata()?.len();
        }
    }
    Ok(bytes)
}

impl Services {
    /// 两类目录分别统计，不向页面返回路径或账号信息
    pub fn storage(&self) -> Result<Value> {
        Ok(json!({"cacheBytes":usage(&self.cache)?,"downloadBytes":usage(&self.downloads)?}))
    }

    /// 文件名只由核心的媒体身份生成
    pub fn offline_path(&self, key: &str) -> PathBuf {
        let root = if key.starts_with("cache:") {
            &self.cache
        } else {
            &self.downloads
        };
        root.join(format!("{:x}", Sha256::digest(key.as_bytes())))
    }

    /// 单次只允许一条下载，临时文件随取消或错误自动清理
    pub async fn transfer(&self, data: Value) -> Result<Value> {
        let key = data["key"].as_str().context("缺少文件标识")?;
        let path = self.offline_path(key);
        let url = Url::parse(data["url"].as_str().context("缺少音源")?)?;
        let streaming = data["streaming"] == true;
        ensure!(self.allowed(&url, streaming), "不允许的音源");
        #[cfg(test)]
        let url = match &self.fixture {
            Some(origin) if !streaming => Url::parse(origin)?.join(url.path())?,
            _ => url,
        };
        let mut response = self
            .client
            .get(url)
            .timeout(Duration::from_secs(180))
            .send()
            .await?;
        ensure!(response.status() == 200, "下载未完成");
        let expected = response.content_length();
        let limit = if key.starts_with("cache:") {
            let mib = data["limit"].as_u64().context("缺少缓存上限")?;
            ensure!(matches!(mib, 64 | 256 | 512 | 1024), "无效的缓存上限");
            mib << 20
        } else {
            1 << 30
        };
        ensure!(expected.unwrap_or_default() <= limit, "文件过大");
        let dir = path.parent().context("无效的下载目录")?;
        fs::create_dir_all(dir)?;
        let mut file = tempfile::Builder::new()
            .prefix(".partial-")
            .tempfile_in(dir)?;
        let mut size = 0;
        let mut reported = None;
        let id = data["id"].as_str().context("缺少任务标识")?;
        while let Some(chunk) = response.chunk().await? {
            size += chunk.len() as u64;
            ensure!(size <= limit, "文件过大");
            file.write_all(&chunk)?;
            if reported.is_none_or(|last: Instant| last.elapsed() >= Duration::from_millis(500)) {
                reported = Some(Instant::now());
                (self.notify)(
                    &json!({"type":"transferProgress","id":id,"bytes":size,"total":expected})
                        .to_string(),
                );
            }
        }
        ensure!(size > 0 && expected.is_none_or(|n| n == size), "文件不完整");
        let file = tokio::task::spawn_blocking(move || -> Result<_> {
            file.as_file().sync_all()?;
            lofty::probe::Probe::open(file.path())?
                .guess_file_type()?
                .read()?;
            Ok(file)
        })
        .await??;
        if key.starts_with("cache:") {
            self.trim_cache(limit - size)?;
        }
        file.persist(path)?;
        Ok(Value::Null)
    }

    /// 优先驱逐最早写入的缓存，清空缓存不触碰用户下载
    pub fn trim_cache(&self, limit: u64) -> Result<()> {
        if !self.cache.exists() {
            return Ok(());
        }
        let mut entries = Vec::new();
        let mut total = 0;
        for item in fs::read_dir(&self.cache)? {
            let item = item?;
            if item.file_name().len() != 64 || !item.file_type()?.is_file() {
                continue;
            }
            let meta = item.metadata()?;
            total += meta.len();
            entries.push((meta.modified()?, item.path(), meta.len()));
        }
        entries.sort_unstable();
        for (_, path, size) in entries {
            if total <= limit {
                break;
            }
            fs::remove_file(path)?;
            total -= size;
        }
        Ok(())
    }
}
