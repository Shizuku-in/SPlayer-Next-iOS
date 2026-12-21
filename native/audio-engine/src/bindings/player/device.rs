use super::*;

#[napi]
impl AudioPlayer {
    /// 重新初始化音频输出设备（系统休眠唤醒、设备热插拔或输出流错误后调用）
    ///
    /// 恢复为全成全败：新输出创建失败时不启动解码、不提交状态，保留当前曲目与位置，
    /// 播放器进入暂停态并返回设备错误；在线音源不会因设备错误触发 URL 重取或 sourceError
    #[napi]
    pub async fn reinit_output(&self) -> Result<()> {
        self.core.reinit_output().await.into_napi()
    }

    /// 获取所有音频输出设备列表
    #[napi]
    pub fn get_output_devices(&self) -> Vec<JsAudioDevice> {
        output::list_output_devices()
            .into_iter()
            .map(|(id, name, is_default)| JsAudioDevice {
                id,
                name,
                is_default,
            })
            .collect()
    }

    /// 获取系统默认输出设备名称
    #[napi]
    pub fn get_default_device_name(&self) -> Option<String> {
        output::default_device_name()
    }

    /// 获取系统默认输出设备稳定 ID
    #[napi]
    pub fn get_default_device_id(&self) -> Option<String> {
        output::default_device_id()
    }

    /// 切换输出设备（传设备 ID，None/undefined 使用系统默认）
    #[napi]
    pub async fn set_output_device(&self, device_id: Option<String>) -> Result<()> {
        self.core.set_output_device(device_id).await.into_napi()
    }

    /// 获取当前选择的输出设备 ID（None = 跟随系统默认）
    ///
    /// 旧配置存的是显示名，此处原样返回，由 `open_device` 回退解析
    #[napi]
    pub fn get_selected_device_name(&self) -> Option<String> {
        self.core.inner.lock().selected_device().map(String::from)
    }

    /// 设置音频输出模式为 WASAPI 独占（仅 Windows 生效，立即重建设备）
    ///
    /// 设备被占用或格式不支持时自动回退共享模式，并通过 outputFallback 事件通知
    #[napi]
    pub async fn set_exclusive_mode(&self, enabled: bool) -> Result<()> {
        self.core.set_exclusive_mode(enabled).await.into_napi()
    }
}
