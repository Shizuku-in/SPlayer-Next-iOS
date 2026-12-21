use super::*;
use crate::playback::{PrepareNext, StemWindow};
use crate::player::preload::PreparedPlayback;
use std::sync::atomic::Ordering;

/// 在 Node 工作线程解码，回到主线程提交
pub struct PrepareNextTask(PrepareNext);

impl Task for PrepareNextTask {
    type Output = Option<PreparedPlayback>;
    type JsValue = bool;

    fn compute(&mut self) -> Result<Self::Output> {
        self.0.compute().into_napi()
    }

    fn resolve(&mut self, _env: Env, ready: Self::Output) -> Result<bool> {
        Ok(self.0.commit(ready))
    }
}

#[napi]
impl AudioPlayer {
    /// 在后台安装仍属于当前音源的分离窗口
    /// @param id - 当前备用槽位代次
    /// @param source - 当前音源身份
    /// @param window - 分析进程生成的有限窗口
    /// @returns 当前加载代次仍有效且成功安装时为 true
    #[napi]
    pub async fn install_auto_mix_stems(
        &self,
        id: String,
        source: String,
        window: JsAutoMixStemWindow,
    ) -> Result<bool> {
        let inner = Arc::clone(&self.core.inner);
        let token = inner.lock().load_token_handle().load(Ordering::Acquire);
        tokio::task::spawn_blocking(move || {
            let player = inner.lock();
            if !player.is_load_token_current(token) || player.preload.id.as_deref() != Some(&id) {
                return Ok(false);
            }
            player
                .install_stems(&window.path, window.start_seconds, window.frames, &source)
                .into_napi()
        })
        .await
        .map_err(|error| Error::from_reason(error.to_string()))?
    }
    /// 在独立槽位中打开本地文件并提前解码，不改变当前歌曲或占用第二条输出流
    /// @param id - 用于取消和消费预载资源的任务标识
    /// @param source - 本地音频文件或已完成下载的缓存文件路径
    /// @param startPosition - 预载起点，单位为秒，默认为 0
    /// @param stems - 下一曲首部的有限分离窗口
    /// @returns 当前任务仍有效且音频已准备就绪时返回 true，否则返回 false
    #[napi(ts_return_type = "Promise<boolean>")]
    pub fn prepare_next(
        &self,
        id: String,
        source: String,
        start_position: Option<f64>,
        stems: Option<JsAutoMixStemWindow>,
    ) -> Result<AsyncTask<PrepareNextTask>> {
        let stems = stems.map(|s| StemWindow {
            path: s.path,
            start_seconds: s.start_seconds,
            frames: s.frames,
        });
        let job = self
            .core
            .prepare_next(id, source, start_position, stems)
            .into_napi()?;
        Ok(AsyncTask::new(PrepareNextTask(job)))
    }

    /// 仅取消指定预载代次，避免迟到的取消操作清除新的下一曲
    /// @param id - 要取消的预载任务标识
    #[napi]
    pub fn cancel_prepared(&self, id: String) {
        self.core.cancel_prepared(&id);
    }
}
