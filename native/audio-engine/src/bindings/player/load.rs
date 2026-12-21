use super::*;

#[napi]
impl AudioPlayer {
    /// 加载音频源并返回完整元信息
    /// 文件读取和开流在工作线程完成，提交时校验代次以防过期任务恢复播放
    /// @param source - 音频文件路径或网络地址
    /// @param autoPlay - 是否自动播放，false 时加载后立即暂停
    /// @param preparedId - 待消费的预载任务标识，未命中或不兼容时执行普通加载
    /// @param startPosition - 指定解码起点，单位为秒
    /// @returns 音频元信息，复用预载时额外返回预载起点
    #[napi]
    pub async fn load(
        &self,
        source: String,
        #[napi(ts_arg_type = "boolean")] auto_play: Option<bool>,
        prepared_id: Option<String>,
        start_position: Option<f64>,
    ) -> Result<JsMusicMetadata> {
        let result = self
            .core
            .load(
                source,
                auto_play.unwrap_or(true),
                prepared_id,
                start_position,
            )
            .await
            .into_napi()?;
        let mut meta = Self::meta_to_js(result.metadata);
        meta.prepared_position = result.prepared_position;
        Ok(meta)
    }

    /// 设置封面缓存目录（在 load 前调用一次即可）
    #[napi]
    pub fn set_cover_cache_dir(&self, dir: String) {
        self.core.set_cover_cache_dir(dir);
    }
}

impl AudioPlayer {
    /// 内部：将 AudioMetadata 转为 JS 结构
    pub(super) fn meta_to_js(meta: crate::metadata::AudioMetadata) -> JsMusicMetadata {
        JsMusicMetadata {
            prepared_position: None,
            title: meta.title,
            artist: meta.artist,
            album: meta.album,
            comment: meta.comment,
            duration: meta.duration_secs,
            sample_rate: meta.sample_rate,
            channels: meta.channels as u32,
            original_sample_rate: meta.original_sample_rate,
            bits_per_sample: meta.bits_per_sample,
            bit_rate: meta.bit_rate,
            codec: meta.codec,
            embedded_lyric: meta.embedded_lyric,
            external_lyrics: meta
                .external_lyrics
                .into_iter()
                .map(|l| JsExternalLyric {
                    format: l.format,
                    path: l.path,
                })
                .collect(),
            cover: meta.cover,
        }
    }
}
