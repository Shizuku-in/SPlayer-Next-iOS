use super::*;

#[napi]
impl AudioPlayer {
    /// 跳转到指定播放位置（秒）
    ///
    /// 解码与提交均在阻塞线程执行，避免过期网络解码器在异步上下文释放。
    /// seek 失败时回退到完整加载。
    #[napi]
    pub async fn seek(&self, position: f64) -> Result<()> {
        self.core.seek(position).await.into_napi()
    }
}
